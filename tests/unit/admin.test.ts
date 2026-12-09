import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Attendee, Role, SeatEvent, User } from '@/lib/types';

type Bookings = { attendees: Attendee[] };
const uids = (b: { data: Bookings } | null) => b!.data.attendees.map((a) => a.uid);

let session: { user: { oid: string; email: string } } | null = null;
vi.mock('@/auth', () => ({ auth: async () => session }));

const storage = await import('@/lib/storage');
const { resetStoreForTests, putJson, getJson, listJson } = storage;
const users = await import('@/lib/users');
const admin = await import('@/lib/admin');
const { bookSeat } = await import('@/lib/bookings');
const { createEvent } = await import('@/lib/events');
const usersRoute = await import('@/app/api/admin/users/route');
const userRoute = await import('@/app/api/admin/users/[oid]/route');
const inviteRoute = await import('@/app/api/admin/invites/[key]/route');
const onboardedRoute = await import('@/app/api/me/onboarded/route');

const now = new Date().toISOString();
async function mkUser(oid: string, role: Role, extra: Partial<User> = {}): Promise<User> {
  const u: User = { oid, email: `${oid}@x.test`, name: `Name ${oid}`, role, onboarded: true, createdAt: now, lastLoginAt: now, ...extra };
  await storage.updateJson(users.userPath(oid), () => u);
  users.invalidateUser(oid);
  return u;
}
/** HttpError status, or 400 for a ZodError (route() maps it the same way). */
const status = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.status ?? (e?.name === 'ZodError' ? 400 : String(e)));
const as = (u: User | null) => { session = u ? { user: { oid: u.oid, email: u.email } } : null; };
const req = (data: unknown, method = 'POST') =>
  new Request('http://localhost/api/admin/users', { method, body: JSON.stringify(data), headers: { 'content-type': 'application/json' } });
const oidCtx = (oid: string) => ({ params: Promise.resolve({ oid }) });

let boss: User, ld: User, impact: User, regular: User;

beforeAll(async () => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
  process.env.STORAGE_CONTAINER = `admin-${randomUUID().slice(0, 8)}`;
  resetStoreForTests();
});
beforeEach(async () => {
  as(null);
  users.clearUserCache();
  for (const p of ['users/', 'invites/', 'events/', 'bookings/', 'reservations/']) {
    for (const b of await listJson(p)) await storage.deleteBlob(b.path);
  }
  boss = await mkUser('boss', 'super_admin');
  ld = await mkUser('ld1', 'ld');
  impact = await mkUser('imp1', 'impact');
  regular = await mkUser('reg1', 'user');
});

describe('permissions', () => {
  it('every admin function is 403 for user, ld and impact', async () => {
    for (const u of [regular, ld, impact]) {
      expect(await status(admin.listAccounts(u))).toBe(403);
      expect(await status(admin.inviteAccount(u, { email: 'a@x.test', role: 'ld' }))).toBe(403);
      expect(await status(admin.cancelInvite(u, 'a'.repeat(64)))).toBe(403);
      expect(await status(admin.changeRole(u, 'reg1', { role: 'super_admin' }))).toBe(403);
      expect(await status(admin.removeUser(u, 'reg1'))).toBe(403);
    }
  });

  it('403 comes before validation', async () => {
    expect(await status(admin.inviteAccount(regular, { email: 'nope' }))).toBe(403);
    expect(await status(admin.changeRole(regular, 'reg1', { role: 'king' }))).toBe(403);
  });
});

describe('invites', () => {
  it('creates, updates and lists an invite; normalises the email', async () => {
    const inv = await admin.inviteAccount(boss, { email: '  New.Person@X.test ', role: 'ld' });
    expect(inv).toMatchObject({ email: 'new.person@x.test', role: 'ld', createdBy: 'boss', key: users.inviteKey('new.person@x.test') });
    await admin.inviteAccount(boss, { email: 'new.person@x.test', role: 'impact' });
    const { invites } = await admin.listAccounts(boss);
    expect(invites).toHaveLength(1);
    expect(invites[0]).toMatchObject({ role: 'impact', createdAt: inv.createdAt });
  });

  it('400 for a bad email or role, 409 when the person already has an account', async () => {
    expect(await status(admin.inviteAccount(boss, { email: 'not-an-email', role: 'ld' }))).toBe(400);
    expect(await status(admin.inviteAccount(boss, { email: 'a@x.test', role: 'owner' }))).toBe(400);
    expect(await status(admin.inviteAccount(boss, { email: 'LD1@x.test', role: 'impact' }))).toBe(409);
  });

  it('an invited Impact member gets that role at first login, and the invite is claimed', async () => {
    await admin.inviteAccount(boss, { email: 'omar@x.test', role: 'impact' });
    const u = await users.provisionUser({ oid: 'omar', email: 'Omar@x.test', name: 'Omar' });
    expect(u).toMatchObject({ role: 'impact', onboarded: false });
    expect((await admin.listAccounts(boss)).invites).toHaveLength(0);
  });

  it('cancels an invite; a malformed key is 404', async () => {
    const inv = await admin.inviteAccount(boss, { email: 'x@x.test', role: 'ld' });
    await admin.cancelInvite(boss, inv.key);
    expect((await admin.listAccounts(boss)).invites).toHaveLength(0);
    expect(await status(admin.cancelInvite(boss, '../users/boss'))).toBe(404);
  });
});

describe('roles', () => {
  it('changes a role and the next lookup sees it', async () => {
    expect(await users.getUser('reg1')).toMatchObject({ role: 'user' });
    await admin.changeRole(boss, 'reg1', { role: 'ld' });
    expect(await users.getUser('reg1')).toMatchObject({ role: 'ld' });
  });

  it('the last super admin cannot be demoted; with two, either can be', async () => {
    expect(await status(admin.changeRole(boss, 'boss', { role: 'user' }))).toBe(409);
    await admin.changeRole(boss, 'reg1', { role: 'super_admin' });
    await admin.changeRole(boss, 'boss', { role: 'user' });
    expect((await getJson<User>('users/boss.json'))!.data.role).toBe('user');
  });

  it('404 for an unknown user', async () => {
    expect(await status(admin.changeRole(boss, 'ghost', { role: 'ld' }))).toBe(404);
    expect(await status(admin.removeUser(boss, 'ghost'))).toBe(404);
  });
});

describe('removeUser', () => {
  it('the last super admin cannot be removed', async () => {
    expect(await status(admin.removeUser(boss, 'boss'))).toBe(409);
  });

  it('frees upcoming seats, keeps past attendance, deletes reservations and the account', async () => {
    const future = await createEvent(boss, { title: 'Future', team: 'ld', date: '2030-01-10', start: '10:00', end: '11:00', host: '', room: '', capacity: 5, description: '', open: true });
    await bookSeat(regular, future.id);
    await bookSeat(ld, future.id);
    const past = await createEvent(boss, { title: 'Past', team: 'ld', date: '2030-01-11', start: '10:00', end: '11:00', host: '', room: '', capacity: 5, description: '', open: true });
    // Put the second event in the past directly (the API refuses past dates for booking).
    await storage.updateJson(`events/${past.id}.json`, (e: SeatEvent | null) => ({ ...e!, date: '2020-01-01' }));
    await putJson(`bookings/${past.id}.json`, { attendees: [{ uid: 'reg1', name: 'Name reg1', at: 1 }] });

    await admin.removeUser(boss, 'reg1');
    expect(uids(await getJson<Bookings>(`bookings/${future.id}.json`))).toEqual(['ld1']);
    expect(uids(await getJson<Bookings>(`bookings/${past.id}.json`))).toEqual(['reg1']);
    expect(await getJson('reservations/reg1.json')).toBeNull();
    expect(await getJson('users/reg1.json')).toBeNull();
    expect(await users.getUser('reg1')).toBeNull();
  });
});

describe('markOnboarded', () => {
  it('sets the flag once and is idempotent', async () => {
    await mkUser('fresh', 'user', { onboarded: false });
    expect((await users.markOnboarded('fresh')).onboarded).toBe(true);
    expect((await users.markOnboarded('fresh')).onboarded).toBe(true);
    expect((await getJson<User>('users/fresh.json'))!.data.onboarded).toBe(true);
  });
});

describe('routes: 401 → 403 → 400', () => {
  it('signed out is 401 everywhere', async () => {
    expect((await usersRoute.GET()).status).toBe(401);
    expect((await usersRoute.POST(req({}))).status).toBe(401);
    expect((await userRoute.PATCH(req({}, 'PATCH'), oidCtx('reg1'))).status).toBe(401);
    expect((await userRoute.DELETE(req({}, 'DELETE'), oidCtx('reg1'))).status).toBe(401);
    expect((await inviteRoute.DELETE(req({}, 'DELETE'), { params: Promise.resolve({ key: 'a'.repeat(64) }) })).status).toBe(401);
    expect((await onboardedRoute.POST()).status).toBe(401);
  });

  it('non-admins get 403 even with invalid bodies', async () => {
    as(ld);
    expect((await usersRoute.GET()).status).toBe(403);
    expect((await usersRoute.POST(req({ email: 'bad' }))).status).toBe(403);
    expect((await userRoute.PATCH(req({ role: 'x' }, 'PATCH'), oidCtx('reg1'))).status).toBe(403);
    expect((await userRoute.DELETE(req({}, 'DELETE'), oidCtx('reg1'))).status).toBe(403);
  });

  it('super admin: 400 for bad input, then success codes', async () => {
    as(boss);
    expect((await usersRoute.POST(req({ email: 'bad', role: 'ld' }))).status).toBe(400);
    expect((await userRoute.PATCH(req({ role: 'x' }, 'PATCH'), oidCtx('reg1'))).status).toBe(400);
    const created = await usersRoute.POST(req({ email: 'z@x.test', role: 'ld' }));
    expect(created.status).toBe(201);
    const list = await (await usersRoute.GET()).json();
    expect(list.users).toHaveLength(4);
    expect(list.invites).toHaveLength(1);
    expect((await userRoute.PATCH(req({ role: 'impact' }, 'PATCH'), oidCtx('reg1'))).status).toBe(200);
    expect((await userRoute.DELETE(req({}, 'DELETE'), oidCtx('reg1'))).status).toBe(204);
    expect((await inviteRoute.DELETE(req({}, 'DELETE'), { params: Promise.resolve({ key: (await created.json()).key }) })).status).toBe(204);
  });

  it('POST /api/me/onboarded marks the signed-in user', async () => {
    const fresh = await mkUser('fresh2', 'user', { onboarded: false });
    as(fresh);
    const res = await onboardedRoute.POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ onboarded: true });
  });
});
