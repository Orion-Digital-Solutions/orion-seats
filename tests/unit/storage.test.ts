import { randomUUID } from 'node:crypto';
import { BlobServiceClient } from '@azure/storage-blob';
import { beforeAll, describe, expect, inject, it, vi } from 'vitest';
import {
  ConcurrencyError,
  createStore,
  InvalidPathError,
  NO_CHANGE,
  PreconditionFailedError,
  resetStoreForTests,
  type Store,
} from '@/lib/storage';

let store: Store;
/** Unique blob path per test, inside an allowed folder. */
const p = (folder = 'events') => `${folder}/t-${randomUUID()}.json`;

beforeAll(() => {
  const service = BlobServiceClient.fromConnectionString(inject('azuriteConnectionString'));
  const container = service.getContainerClient(`test-${randomUUID().slice(0, 8)}`);
  store = createStore(container, () => container.createIfNotExists());
});

describe('getJson / putJson', () => {
  it('round-trips JSON and returns an etag', async () => {
    const path = p();
    const etag = await store.putJson(path, { title: 'Padel', capacity: 24 });
    const got = await store.getJson<{ title: string; capacity: number }>(path);
    expect(got).toEqual({ data: { title: 'Padel', capacity: 24 }, etag });
  });

  it('returns null for a missing blob', async () => {
    expect(await store.getJson(p())).toBeNull();
  });

  it('refuses ifNoneMatch "*" when the blob exists', async () => {
    const path = p('users');
    await store.putJson(path, { n: 1 }, { ifNoneMatch: '*' });
    await expect(store.putJson(path, { n: 2 }, { ifNoneMatch: '*' })).rejects.toBeInstanceOf(PreconditionFailedError);
    expect((await store.getJson(path))?.data).toEqual({ n: 1 });
  });

  it('refuses ifMatch with a stale etag', async () => {
    const path = p();
    const stale = await store.putJson(path, { v: 1 });
    await store.putJson(path, { v: 2 });
    await expect(store.putJson(path, { v: 3 }, { ifMatch: stale })).rejects.toBeInstanceOf(PreconditionFailedError);
  });
});

describe('updateJson', () => {
  it('creates a missing blob', async () => {
    const path = p('bookings');
    const res = await store.updateJson<{ attendees: string[] }>(path, (cur) => {
      expect(cur).toBeNull();
      return { attendees: ['a'] };
    });
    expect(res.changed).toBe(true);
    expect((await store.getJson(path))?.data).toEqual({ attendees: ['a'] });
  });

  it('skips the write when mutate returns NO_CHANGE', async () => {
    const path = p();
    const etag = await store.putJson(path, { v: 1 });
    const res = await store.updateJson(path, () => NO_CHANGE);
    expect(res).toEqual({ data: { v: 1 }, etag, changed: false });
    expect((await store.getJson(path))?.etag).toBe(etag);
  });

  it('propagates an error thrown by mutate without retrying', async () => {
    const path = p();
    await store.putJson(path, { v: 1 });
    class FullError extends Error {}
    const mutate = vi.fn(() => { throw new FullError('full'); });
    await expect(store.updateJson(path, mutate)).rejects.toBeInstanceOf(FullError);
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('retries after a real 412 from a competing writer, and keeps both changes', async () => {
    const path = p('bookings');
    await store.putJson(path, { items: [] as string[] });
    let calls = 0;
    const res = await store.updateJson<{ items: string[] }>(path, async (cur) => {
      calls++;
      if (calls === 1) {
        // Another request writes between our read and our conditional write.
        await store.putJson(path, { items: ['other'] });
      }
      return { items: [...cur!.items, 'mine'] };
    });
    expect(calls).toBe(2);
    expect(res.data).toEqual({ items: ['other', 'mine'] });
    expect((await store.getJson(path))?.data).toEqual({ items: ['other', 'mine'] });
  });

  it('also retries when two first writes race to create the blob', async () => {
    const path = p('reservations');
    let calls = 0;
    await store.updateJson<{ items: string[] }>(path, async (cur) => {
      calls++;
      if (calls === 1) await store.putJson(path, { items: ['other'] }, { ifNoneMatch: '*' });
      return { items: [...(cur?.items ?? []), 'mine'] };
    });
    expect(calls).toBe(2);
    expect((await store.getJson(path))?.data).toEqual({ items: ['other', 'mine'] });
  });

  it('gives up with ConcurrencyError after 5 attempts', async () => {
    const path = p();
    await store.putJson(path, { v: 0 });
    let calls = 0;
    const err = await store.updateJson<{ v: number }>(path, async (cur) => {
      calls++;
      await store.putJson(path, { v: -calls }); // always interfere
      return { v: cur!.v + 1 };
    }).catch((e) => e);
    expect(err).toBeInstanceOf(ConcurrencyError);
    expect(err.attempts).toBe(5);
    expect(calls).toBe(5);
    expect(ConcurrencyError.userMessage).toBe('Many people are booking right now, try again');
  });

  it('loses neither update when two calls run concurrently on one blob', async () => {
    const path = p('bookings');
    await store.putJson(path, { attendees: [] as string[] });
    const add = (uid: string) =>
      store.updateJson<{ attendees: string[] }>(path, (cur) => ({ attendees: [...cur!.attendees, uid] }));
    await Promise.all([add('alice'), add('bob')]);
    const final = (await store.getJson<{ attendees: string[] }>(path))!.data.attendees;
    expect([...final].sort()).toEqual(['alice', 'bob']);
  });

  it('counts exactly 20 after 20 parallel increments (enough retries)', async () => {
    const path = p();
    await Promise.all(
      Array.from({ length: 20 }, () =>
        store.updateJson<{ n: number }>(path, (cur) => ({ n: (cur?.n ?? 0) + 1 }), { retries: 40 })),
    );
    expect((await store.getJson<{ n: number }>(path))!.data.n).toBe(20);
  });

  it('never loses an update under contention with default retries', async () => {
    const path = p();
    await store.putJson(path, { n: 0 });
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => store.updateJson<{ n: number }>(path, (cur) => ({ n: cur!.n + 1 }))),
    );
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected');
    for (const f of failed) expect((f as PromiseRejectedResult).reason).toBeInstanceOf(ConcurrencyError);
    expect((await store.getJson<{ n: number }>(path))!.data.n).toBe(ok);
  });
});

describe('listJson / deleteBlob', () => {
  it('lists only blobs under the prefix', async () => {
    const tag = `t-${randomUUID().slice(0, 8)}`;
    await store.putJson(`events/${tag}-a.json`, { id: 'a' });
    await store.putJson(`events/${tag}-b.json`, { id: 'b' });
    await store.putJson(`users/${tag}-c.json`, { id: 'c' });
    const listed = await store.listJson<{ id: string }>(`events/${tag}-`);
    expect(listed.map((x) => x.data.id).sort()).toEqual(['a', 'b']);
    expect(listed[0]).toHaveProperty('etag');
    expect(listed[0].path).toMatch(new RegExp(`^events/${tag}-[ab]\\.json$`));
  });

  it('deletes a blob once', async () => {
    const path = p('invites');
    await store.putJson(path, { x: 1 });
    expect(await store.deleteBlob(path)).toBe(true);
    expect(await store.deleteBlob(path)).toBe(false);
    expect(await store.getJson(path)).toBeNull();
  });

  it('refuses a conditional delete with a stale etag', async () => {
    const path = p();
    const stale = await store.putJson(path, { v: 1 });
    await store.putJson(path, { v: 2 });
    await expect(store.deleteBlob(path, { ifMatch: stale })).rejects.toBeInstanceOf(PreconditionFailedError);
  });
});

describe('paths', () => {
  it.each([
    'events/../users/x.json',
    '/events/x.json',
    'secrets/x.json',
    'events/x.txt',
    'events/sub/x.json',
    'events/.json/../x.json',
    'events/a b.json',
  ])('rejects %s', async (bad) => {
    await expect(store.getJson(bad)).rejects.toBeInstanceOf(InvalidPathError);
    await expect(store.putJson(bad, {})).rejects.toBeInstanceOf(InvalidPathError);
  });

  it('rejects a bad list prefix', async () => {
    await expect(store.listJson('../')).rejects.toBeInstanceOf(InvalidPathError);
    await expect(store.listJson('')).rejects.toBeInstanceOf(InvalidPathError);
  });
});

describe('default store from environment', () => {
  it('uses Azurite when STORAGE_EMULATOR=true and creates the container', async () => {
    vi.stubEnv('STORAGE_EMULATOR', 'true');
    vi.stubEnv('AZURITE_CONNECTION_STRING', inject('azuriteConnectionString'));
    vi.stubEnv('STORAGE_CONTAINER', `env-${randomUUID().slice(0, 8)}`);
    resetStoreForTests();
    const { putJson, getJson } = await import('@/lib/storage');
    const path = p();
    await putJson(path, { ok: true });
    expect((await getJson(path))?.data).toEqual({ ok: true });
    vi.unstubAllEnvs();
    resetStoreForTests();
  });

  it('requires STORAGE_ACCOUNT_NAME outside the emulator', async () => {
    vi.stubEnv('STORAGE_EMULATOR', '');
    vi.stubEnv('STORAGE_ACCOUNT_NAME', '');
    resetStoreForTests();
    const { getJson } = await import('@/lib/storage');
    await expect(getJson(p())).rejects.toThrow(/STORAGE_ACCOUNT_NAME/);
    vi.unstubAllEnvs();
    resetStoreForTests();
  });
});
