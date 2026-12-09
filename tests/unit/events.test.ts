import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { bookingsPath, createEvent, deleteEvent, eventPath, getHomeData, updateEvent } from '@/lib/events';
import { getJson, putJson, resetStoreForTests } from '@/lib/storage';
import type { Role, SeatEvent, Team, User } from '@/lib/types';

const user = (role: Role): User => ({
  oid: `${role}-${randomUUID().slice(0, 6)}`, email: `${role}@x.test`, name: `A ${role}`, role,
  onboarded: true, createdAt: '', lastLoginAt: '',
});
const U = { user: user('user'), ld: user('ld'), impact: user('impact'), admin: user('super_admin') };

const input = (over: Partial<Record<string, unknown>> = {}) => ({
  title: 'Power BI basics', team: 'ld' as Team, date: '2027-01-15', start: '10:00', end: '12:00',
  host: 'Data team', room: 'Room 2', capacity: 12, description: 'Hands-on.', open: true, ...over,
});

const status = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.status ?? e.name);

beforeAll(() => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
  process.env.STORAGE_CONTAINER = `events-${randomUUID().slice(0, 8)}`;
  resetStoreForTests();
});

describe('createEvent', () => {
  it('lets an L&D member create an L&D event with server-set fields', async () => {
    const e = await createEvent(U.ld, input());
    expect(e).toMatchObject({ team: 'ld', title: 'Power BI basics', createdBy: U.ld.oid, capacity: 12 });
    expect(e.id).toMatch(/^e[a-z0-9]{12}$/);
    expect(e.createdAt).toBe(e.updatedAt);
    expect((await getJson<SeatEvent>(eventPath(e.id)))?.data).toEqual(e);
  });

  it('forces a member’s own team even if the request asks for the other one', async () => {
    expect((await createEvent(U.ld, input({ team: 'impact' }))).team).toBe('ld');
    expect((await createEvent(U.impact, input({ team: 'ld' }))).team).toBe('impact');
  });

  it('lets the super admin create for either team', async () => {
    expect((await createEvent(U.admin, input({ team: 'impact' }))).team).toBe('impact');
    expect((await createEvent(U.admin, input({ team: 'ld' }))).team).toBe('ld');
  });

  it('refuses a regular user with 403, before validating the body', async () => {
    expect(await status(createEvent(U.user, input()))).toBe(403);
    expect(await status(createEvent(U.user, { nonsense: true }))).toBe(403);
  });

  it('trims text and ignores unknown fields', async () => {
    const e = await createEvent(U.ld, { ...input({ title: '  Spaced  ' }), id: 'ehacked0001', createdBy: 'someone' });
    expect(e.title).toBe('Spaced');
    expect(e.id).not.toBe('ehacked0001');
    expect(e.createdBy).toBe(U.ld.oid);
  });
});

describe('updateEvent', () => {
  it('lets a member edit their own team’s event and keeps the server fields', async () => {
    const e = await createEvent(U.ld, input());
    await new Promise((r) => setTimeout(r, 5));
    const u = await updateEvent(U.ld, e.id, input({ title: 'Renamed', capacity: 3 }));
    expect(u).toMatchObject({ id: e.id, title: 'Renamed', capacity: 3, createdBy: e.createdBy, createdAt: e.createdAt });
    expect(u.updatedAt! > e.updatedAt!).toBe(true);
  });

  it('gives 403 across teams, both ways', async () => {
    const ld = await createEvent(U.ld, input());
    const imp = await createEvent(U.impact, input({ team: 'impact' }));
    expect(await status(updateEvent(U.impact, ld.id, input()))).toBe(403);
    expect(await status(updateEvent(U.ld, imp.id, input({ team: 'impact' })))).toBe(403);
    expect(await status(updateEvent(U.user, ld.id, input()))).toBe(403);
  });

  it('refuses a team change by a member, even on their own event', async () => {
    const e = await createEvent(U.ld, input());
    expect(await status(updateEvent(U.ld, e.id, input({ team: 'impact' })))).toBe(403);
    expect((await getJson<SeatEvent>(eventPath(e.id)))!.data.team).toBe('ld');
  });

  it('lets the super admin move an event to the other team', async () => {
    const e = await createEvent(U.ld, input());
    expect((await updateEvent(U.admin, e.id, input({ team: 'impact' }))).team).toBe('impact');
  });

  it('gives 404 for an unknown or malformed id', async () => {
    expect(await status(updateEvent(U.admin, 'enotthere000', input()))).toBe(404);
    expect(await status(updateEvent(U.admin, '../users/x', input()))).toBe(404);
  });

  it('validates the body only after the permission check', async () => {
    const e = await createEvent(U.ld, input());
    expect(await status(updateEvent(U.impact, e.id, { bad: 1 }))).toBe(403);
    expect(await status(updateEvent(U.ld, e.id, { ...input(), end: undefined }))).toBe('ZodError');
  });
});

describe('deleteEvent', () => {
  it('deletes the event and its bookings blob', async () => {
    const e = await createEvent(U.impact, input({ team: 'impact' }));
    await putJson(bookingsPath(e.id), { attendees: [{ uid: 'u1', name: 'X', at: 1 }] });
    await deleteEvent(U.impact, e.id);
    expect(await getJson(eventPath(e.id))).toBeNull();
    expect(await getJson(bookingsPath(e.id))).toBeNull();
  });

  it('gives 403 across teams and to regular users, 404 when missing', async () => {
    const e = await createEvent(U.ld, input());
    expect(await status(deleteEvent(U.impact, e.id))).toBe(403);
    expect(await status(deleteEvent(U.user, e.id))).toBe(403);
    expect(await getJson(eventPath(e.id))).not.toBeNull();
    expect(await status(deleteEvent(U.admin, 'enotthere000'))).toBe(404);
  });
});

describe('getHomeData', () => {
  it('returns events with attendees, the user and the time, and drops orphaned bookings', async () => {
    const e = await createEvent(U.ld, input());
    await putJson(bookingsPath(e.id), { attendees: [{ uid: U.user.oid, name: U.user.name, at: 1 }] });
    const orphan = bookingsPath('eorphan00001');
    await putJson(orphan, { attendees: [] });

    const data = await getHomeData(U.user);
    expect(data.events.some((x) => x.id === e.id)).toBe(true);
    expect(data.attendees[e.id]).toEqual([{ uid: U.user.oid, name: U.user.name, at: 1 }]);
    expect(data.attendees).not.toHaveProperty('eorphan00001');
    expect(data.me).toEqual({ oid: U.user.oid, name: U.user.name, role: 'user' });
    expect(data.now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(data.timeZone).toBe('Africa/Cairo');

    await new Promise((r) => setTimeout(r, 200)); // background clean-up
    expect(await getJson(orphan)).toBeNull();
  });
});
