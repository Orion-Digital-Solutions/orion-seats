/**
 * Account management for the super admin (plan.md: Phase 7, /admin/users).
 * Every function checks can(user, 'users.manage') first (403), then validates (400).
 */
import 'server-only';
import { z } from 'zod';
import { HttpError } from './errors';
import { bookingsPath, eventPath, reservationsPath, UID_RE } from './paths';
import { can } from './permissions';
import { BookingsSchema, EventRecordSchema, InviteSchema, RoleSchema, UserSchema } from './schemas';
import { deleteBlob, getJson, listJson, NO_CHANGE, updateJson } from './storage';
import { DEFAULT_TIMEZONE, isPast, wallClock } from './time';
import type { Invite, Role, User } from './types';
import { log } from './log';
import { invalidateUser, inviteKey, normalizeEmail, userPath } from './users';

export interface PendingInvite extends Invite { key: string }
export interface Accounts { users: User[]; invites: PendingInvite[] }

const INVITE_KEY_RE = /^[a-f0-9]{64}$/;

export const InviteInputSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address').max(254)),
  role: RoleSchema,
});
export const RoleInputSchema = z.object({ role: RoleSchema });

function assertAdmin(user: User) {
  if (!can(user, 'users.manage')) throw new HttpError(403, 'Only the super admin can manage accounts');
}

async function allUsers(): Promise<User[]> {
  return (await listJson<unknown>('users/')).map((b) => UserSchema.parse(b.data));
}

/**
 * The last super admin cannot be demoted or removed.
 * Known limit: two super admins demoting each other at the same instant could
 * both pass this check; with one or two admins that is not a practical risk.
 */
async function assertNotLastSuperAdmin(target: User) {
  if (target.role !== 'super_admin') return;
  const admins = (await allUsers()).filter((u) => u.role === 'super_admin');
  if (admins.length <= 1) throw new HttpError(409, 'There must be at least one super admin.');
}

async function loadUser(oid: string): Promise<User> {
  if (!UID_RE.test(oid)) throw new HttpError(404, 'User not found');
  const got = await getJson<unknown>(userPath(oid));
  if (!got) throw new HttpError(404, 'User not found');
  return UserSchema.parse(got.data);
}

export async function listAccounts(user: User): Promise<Accounts> {
  assertAdmin(user);
  const [users, inviteBlobs] = await Promise.all([allUsers(), listJson<unknown>('invites/')]);
  const invites = inviteBlobs
    .map((b) => ({ ...InviteSchema.parse(b.data), key: b.path.slice('invites/'.length, -'.json'.length) }))
    .sort((a, b) => a.email.localeCompare(b.email));
  users.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
  return { users, invites };
}

/** Pre-provision an account: the person gets this role at first sign-in. */
export async function inviteAccount(user: User, body: unknown): Promise<PendingInvite> {
  assertAdmin(user);
  const { email, role } = InviteInputSchema.parse(body);
  if ((await allUsers()).some((u) => normalizeEmail(u.email) === email)) {
    throw new HttpError(409, `${email} already has an account. Change their role in the list.`);
  }
  const key = inviteKey(email);
  const res = await updateJson<Invite>(`invites/${key}.json`, (cur) => {
    const prev = cur ? InviteSchema.parse(cur) : null;
    if (prev?.role === role) return NO_CHANGE;
    return { email, role, createdBy: user.oid, createdAt: prev?.createdAt ?? new Date().toISOString() };
  });
  log.info('invite.saved', { by: user.oid, role });
  return { ...(res.data as Invite), key };
}

export async function cancelInvite(user: User, key: string): Promise<void> {
  assertAdmin(user);
  if (!INVITE_KEY_RE.test(key)) throw new HttpError(404, 'Invite not found');
  await deleteBlob(`invites/${key}.json`);
  log.info('invite.cancelled', { by: user.oid });
}

export async function changeRole(user: User, oid: string, body: unknown): Promise<User> {
  assertAdmin(user);
  const { role } = RoleInputSchema.parse(body);
  const target = await loadUser(oid);
  if (target.role === role) return target;
  if (role !== 'super_admin') await assertNotLastSuperAdmin(target);
  const res = await updateJson<User>(userPath(oid), (cur) => {
    if (!cur) throw new HttpError(404, 'User not found');
    const u = UserSchema.parse(cur);
    return u.role === role ? NO_CHANGE : { ...u, role: role as Role };
  });
  invalidateUser(oid);
  log.info('user.role_changed', { by: user.oid, oid, from: target.role, to: role });
  return res.data as User;
}

/**
 * Remove an account. Seats in upcoming events are freed so others can book them;
 * past attendance stays for history and the CSV. Signing in again creates a fresh
 * 'user' account.
 */
export async function removeUser(user: User, oid: string): Promise<void> {
  assertAdmin(user);
  const target = await loadUser(oid);
  await assertNotLastSuperAdmin(target);

  const now = wallClock(new Date(), process.env.APP_TIMEZONE || DEFAULT_TIMEZONE);
  // Bookings are the truth, so scan them rather than trusting reservations.
  const bookingBlobs = await listJson<unknown>('bookings/');
  for (const b of bookingBlobs) {
    if (!BookingsSchema.parse(b.data).attendees.some((a) => a.uid === oid)) continue;
    const eventId = b.path.slice('bookings/'.length, -'.json'.length);
    const ev = await getJson<unknown>(eventPath(eventId));
    if (ev && isPast(EventRecordSchema.parse(ev.data), now)) continue;
    await updateJson(bookingsPath(eventId), (cur) => {
      if (!cur) return NO_CHANGE;
      const { attendees } = BookingsSchema.parse(cur);
      const left = attendees.filter((a) => a.uid !== oid);
      return left.length === attendees.length ? NO_CHANGE : { attendees: left };
    });
  }
  await deleteBlob(reservationsPath(oid)).catch(() => undefined);
  await deleteBlob(userPath(oid));
  invalidateUser(oid);
  log.info('user.removed', { by: user.oid, oid });
}
