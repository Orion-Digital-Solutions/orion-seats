/**
 * First login and user lookup (plan.md: Sign-in, first login and welcome page).
 *
 * A user record is created once, at first sign-in, with a role from (in order):
 * a pending invite, SUPER_ADMIN_EMAILS, or 'user'. After that the stored role is
 * the only source of truth: later sign-ins update name and lastLoginAt only.
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { InviteSchema, UserSchema } from './schemas';
import { HttpError } from './errors';
import { deleteBlob, getJson, NO_CHANGE, PreconditionFailedError, putJson, updateJson } from './storage';
import type { Role, User } from './types';

export interface Identity {
  oid: string;
  email: string;
  name: string;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Invite blobs are named by the SHA-256 hex of the normalised email. */
export const inviteKey = (email: string) => createHash('sha256').update(normalizeEmail(email)).digest('hex');

export const userPath = (oid: string) => `users/${oid}.json`;
export const invitePath = (email: string) => `invites/${inviteKey(email)}.json`;

/** Read at call time so a changed setting applies to the next new user. */
function superAdminEmails(): Set<string> {
  return new Set(
    (process.env.SUPER_ADMIN_EMAILS ?? '').split(',').map(normalizeEmail).filter(Boolean),
  );
}

/**
 * Create the user on first sign-in, or refresh name and lastLoginAt.
 * `forceRole` is for the dev login only: it sets the role of a newly created user.
 */
export async function provisionUser(id: Identity, opts: { forceRole?: Role } = {}): Promise<User> {
  const email = normalizeEmail(id.email);
  const path = userPath(id.oid);
  const now = new Date().toISOString();

  const existing = await getJson<unknown>(path);
  if (!existing) {
    const invite = opts.forceRole ? null : await getJson<unknown>(invitePath(email));
    const inviteRole = invite ? InviteSchema.parse(invite.data).role : undefined;
    const role: Role =
      opts.forceRole ?? inviteRole ?? (superAdminEmails().has(email) ? 'super_admin' : 'user');
    const user: User = {
      oid: id.oid, email, name: id.name, role, onboarded: false, createdAt: now, lastLoginAt: now,
    };
    try {
      await putJson(path, user, { ifNoneMatch: '*' });
      if (invite) await deleteBlob(invitePath(email)).catch(() => undefined);
      cache.set(id.oid, { user, until: Date.now() + CACHE_MS });
      return user;
    } catch (err) {
      // Another tab created the record first: fall through and update it.
      if (!(err instanceof PreconditionFailedError)) throw err;
    }
  }

  // updateJson, not putJson: the super admin may be changing the role right now.
  const res = await updateJson<User>(path, (cur) => {
    const user = UserSchema.parse(cur);
    return { ...user, name: id.name || user.name, lastLoginAt: now };
  });
  const user = res.data as User;
  cache.set(id.oid, { user, until: Date.now() + CACHE_MS });
  return user;
}

// ---------- lookup with a 30-second cache ----------

const CACHE_MS = 30_000;
const cache = new Map<string, { user: User | null; until: number }>();

/** The stored user, or null if there is none (never created, or removed). */
export async function getUser(oid: string): Promise<User | null> {
  const hit = cache.get(oid);
  if (hit && hit.until > Date.now()) return hit.user;
  const got = await getJson<unknown>(userPath(oid));
  const user = got ? UserSchema.parse(got.data) : null;
  cache.set(oid, { user, until: Date.now() + CACHE_MS });
  return user;
}

/** Drop a cached user, e.g. after a role change or removal on this instance. */
export function invalidateUser(oid: string): void {
  cache.delete(oid);
}

/** Tests only. */
export function clearUserCache(): void {
  cache.clear();
}

/** Welcome page dismissed. Idempotent; updateJson because the super admin may be editing this user. */
export async function markOnboarded(oid: string): Promise<User> {
  const res = await updateJson<User>(userPath(oid), (cur) => {
    if (!cur) throw new HttpError(401, 'Your account is not set up. Sign in again.');
    const user = UserSchema.parse(cur);
    return user.onboarded ? NO_CHANGE : { ...user, onboarded: true };
  });
  const user = res.data as User;
  cache.set(oid, { user, until: Date.now() + CACHE_MS });
  return user;
}
