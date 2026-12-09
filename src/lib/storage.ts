/**
 * JSON blob storage with ETag-guarded updates (CLAUDE.md rule 2).
 *
 * Every write to a blob that more than one person can change goes through
 * updateJson(): read, mutate, conditional write, retry on 412.
 *
 * Configuration (environment, read at runtime):
 *   STORAGE_EMULATOR=true        use Azurite: AZURITE_CONNECTION_STRING, or the
 *                                SDK's UseDevelopmentStorage=true default
 *   STORAGE_ACCOUNT_NAME         Azure account, signed in with DefaultAzureCredential
 *                                (managed identity in Azure, `az login` locally)
 *   STORAGE_CONTAINER            container name, default "seats"
 */
import 'server-only';
import { DefaultAzureCredential } from '@azure/identity';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';

// ---------- errors ----------

/** A conditional write lost: the blob changed (412) or already exists (409 on ifNoneMatch '*'). */
export class PreconditionFailedError extends Error {
  constructor(public readonly path: string) {
    super(`Precondition failed for ${path}`);
    this.name = 'PreconditionFailedError';
  }
}

/** updateJson ran out of retries. Routes map this to 503. */
export class ConcurrencyError extends Error {
  static readonly userMessage = 'Many people are booking right now, try again';
  constructor(public readonly path: string, public readonly attempts: number) {
    super(`Gave up updating ${path} after ${attempts} attempts`);
    this.name = 'ConcurrencyError';
  }
}

export class InvalidPathError extends Error {
  constructor(path: string) {
    super(`Invalid blob path: ${JSON.stringify(path)}`);
    this.name = 'InvalidPathError';
  }
}

// ---------- paths ----------

const FOLDERS = '(?:users|invites|events|bookings|reservations)';
const PATH_RE = new RegExp(`^${FOLDERS}/[A-Za-z0-9._-]+\\.json$`);
const PREFIX_RE = new RegExp(`^${FOLDERS}/[A-Za-z0-9._-]*$`);

function checkPath(path: string): void {
  if (!PATH_RE.test(path) || path.includes('..')) throw new InvalidPathError(path);
}
function checkPrefix(prefix: string): void {
  if (!PREFIX_RE.test(prefix) || prefix.includes('..')) throw new InvalidPathError(prefix);
}

// ---------- types ----------

export const NO_CHANGE: unique symbol = Symbol('NO_CHANGE');
export type Mutate<T> = (current: T | null) => T | typeof NO_CHANGE | Promise<T | typeof NO_CHANGE>;

export interface Stored<T> { data: T; etag: string }
export interface Listed<T> extends Stored<T> { path: string }
export interface UpdateResult<T> { data: T | null; etag: string | null; changed: boolean }
export interface WriteConditions { ifMatch?: string; ifNoneMatch?: string }
export interface UpdateOptions { retries?: number }

const DEFAULT_RETRIES = 5;

// ---------- helpers ----------

function statusOf(err: unknown): { status?: number; code?: string } {
  const e = err as { statusCode?: number; code?: string; details?: { errorCode?: string } };
  return { status: e?.statusCode, code: e?.details?.errorCode ?? e?.code };
}

const isNotFound = (err: unknown) => statusOf(err).status === 404;
const isConditionFailure = (err: unknown) => {
  const { status, code } = statusOf(err);
  return status === 412 || (status === 409 && code === 'BlobAlreadyExists');
};

async function readStream(stream: NodeJS.ReadableStream | undefined): Promise<string> {
  if (!stream) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}

/** Jittered pause before retry `attempt` (1-based): ~25–75 ms, growing each attempt. */
const backoff = (attempt: number) =>
  new Promise((r) => setTimeout(r, 25 + Math.random() * 50 * attempt));

// ---------- store ----------

export interface Store {
  getJson<T>(path: string): Promise<Stored<T> | null>;
  putJson<T>(path: string, data: T, conditions?: WriteConditions): Promise<string>;
  updateJson<T>(path: string, mutate: Mutate<T>, options?: UpdateOptions): Promise<UpdateResult<T>>;
  listJson<T>(prefix: string): Promise<Listed<T>[]>;
  deleteBlob(path: string, conditions?: { ifMatch?: string }): Promise<boolean>;
  /** Cheap reachability check for /api/health. Throws if storage can't be reached. */
  ping(timeoutMs?: number): Promise<void>;
}

/**
 * Build a store over a container. `ready` runs once before the first operation
 * (used to create the container in the emulator).
 */
export function createStore(container: ContainerClient, ready?: () => Promise<unknown>): Store {
  let readyOnce: Promise<unknown> | undefined;
  const init = () => (readyOnce ??= (ready ? ready() : Promise.resolve()).catch((err) => {
    readyOnce = undefined;
    throw err;
  }));

  async function getJson<T>(path: string): Promise<Stored<T> | null> {
    checkPath(path);
    await init();
    try {
      const res = await container.getBlockBlobClient(path).download();
      const text = await readStream(res.readableStreamBody);
      return { data: JSON.parse(text) as T, etag: res.etag! };
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async function putJson<T>(path: string, data: T, conditions: WriteConditions = {}): Promise<string> {
    checkPath(path);
    await init();
    const body = JSON.stringify(data);
    try {
      const res = await container.getBlockBlobClient(path).upload(body, Buffer.byteLength(body), {
        blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' },
        conditions,
      });
      return res.etag!;
    } catch (err) {
      if (isConditionFailure(err)) throw new PreconditionFailedError(path);
      throw err;
    }
  }

  async function updateJson<T>(path: string, mutate: Mutate<T>, options: UpdateOptions = {}): Promise<UpdateResult<T>> {
    const attempts = Math.max(1, options.retries ?? DEFAULT_RETRIES);
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const current = await getJson<T>(path);
      const next = await mutate(current ? structuredClone(current.data) : null);
      if (next === NO_CHANGE) {
        return { data: current?.data ?? null, etag: current?.etag ?? null, changed: false };
      }
      try {
        const etag = await putJson(path, next, current ? { ifMatch: current.etag } : { ifNoneMatch: '*' });
        return { data: next, etag, changed: true };
      } catch (err) {
        if (!(err instanceof PreconditionFailedError)) throw err;
        if (attempt < attempts) await backoff(attempt);
      }
    }
    throw new ConcurrencyError(path, attempts);
  }

  async function listJson<T>(prefix: string): Promise<Listed<T>[]> {
    checkPrefix(prefix);
    await init();
    const paths: string[] = [];
    for await (const blob of container.listBlobsFlat({ prefix })) {
      if (blob.name.endsWith('.json')) paths.push(blob.name);
    }
    const items = await Promise.all(paths.map(async (path) => {
      const got = await getJson<T>(path);
      return got ? { path, ...got } : null; // deleted between list and read
    }));
    return items.filter((x): x is Listed<T> => x !== null);
  }

  async function deleteBlob(path: string, conditions: { ifMatch?: string } = {}): Promise<boolean> {
    checkPath(path);
    await init();
    try {
      const res = await container.getBlockBlobClient(path).deleteIfExists({ conditions });
      return res.succeeded;
    } catch (err) {
      if (isConditionFailure(err)) throw new PreconditionFailedError(path);
      throw err;
    }
  }

  async function ping(timeoutMs = 3000): Promise<void> {
    await init();
    await container.getProperties({ abortSignal: AbortSignal.timeout(timeoutMs) });
  }

  return { getJson, putJson, updateJson, listJson, deleteBlob, ping };
}

// ---------- default store from environment ----------

function storeFromEnv(): Store {
  const containerName = process.env.STORAGE_CONTAINER || 'seats';
  if (process.env.STORAGE_EMULATOR === 'true') {
    const service = BlobServiceClient.fromConnectionString(
      process.env.AZURITE_CONNECTION_STRING || 'UseDevelopmentStorage=true',
    );
    const container = service.getContainerClient(containerName);
    return createStore(container, () => container.createIfNotExists());
  }
  const account = process.env.STORAGE_ACCOUNT_NAME;
  if (!account) throw new Error('STORAGE_ACCOUNT_NAME is not set (or set STORAGE_EMULATOR=true for Azurite)');
  const service = new BlobServiceClient(`https://${account}.blob.core.windows.net`, new DefaultAzureCredential());
  return createStore(service.getContainerClient(containerName));
}

// Cached on globalThis so dev hot reload doesn't build a new client per change.
const globalStore = globalThis as unknown as { __orionSeatsStore?: Store };
const store = (): Store => (globalStore.__orionSeatsStore ??= storeFromEnv());

// async so a configuration error surfaces as a rejected promise, like every other failure.
export const getJson = async <T>(path: string) => store().getJson<T>(path);
export const putJson = async <T>(path: string, data: T, conditions?: WriteConditions) =>
  store().putJson(path, data, conditions);
export const updateJson = async <T>(path: string, mutate: Mutate<T>, options?: UpdateOptions) =>
  store().updateJson(path, mutate, options);
export const listJson = async <T>(prefix: string) => store().listJson<T>(prefix);
export const deleteBlob = async (path: string, conditions?: { ifMatch?: string }) =>
  store().deleteBlob(path, conditions);

export const pingStorage = async (timeoutMs?: number) => store().ping(timeoutMs);

/** Tests only: drop the cached default store so env changes take effect. */
export function resetStoreForTests(): void {
  globalStore.__orionSeatsStore = undefined;
}
