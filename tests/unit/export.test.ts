import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Role, User } from '@/lib/types';

let session: { user: { oid: string; email: string } } | null = null;
const users = new Map<string, User>();
vi.mock('@/auth', () => ({ auth: async () => session }));
vi.mock('@/lib/users', () => ({ getUser: async (oid: string) => users.get(oid) ?? null }));

const { resetStoreForTests, putJson } = await import('@/lib/storage');
const { createEvent } = await import('@/lib/events');
const { buildAttendeesCsv, csvCell } = await import('@/lib/export');
const exportRoute = await import('@/app/api/export/attendees/route');

const mk = (role: Role): User => {
  const u: User = { oid: `x-${role}`, email: `${role}@x.test`, name: role, role, onboarded: true, createdAt: '', lastLoginAt: '' };
  users.set(u.oid, u);
  return u;
};
const U = { user: mk('user'), ld: mk('ld'), impact: mk('impact'), admin: mk('super_admin') };
const as = (u: User | null) => { session = u ? { user: { oid: u.oid, email: u.email } } : null; };

const rows = (csv: string) => csv.replace(/^﻿/, '').split('\r\n');
const status = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.status);

beforeAll(async () => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
  process.env.STORAGE_CONTAINER = `csv-${randomUUID().slice(0, 8)}`;
  resetStoreForTests();
  const base = { date: '2027-04-01', start: '10:00', end: '11:00', host: 'Host "H"', room: 'Room 1', capacity: 10, description: '', open: true };
  const ld = await createEvent(U.admin, { ...base, title: 'LD session', team: 'ld' });
  const imp = await createEvent(U.admin, { ...base, title: 'Impact match', team: 'impact', date: '2027-03-01' });
  await putJson(`bookings/${ld.id}.json`, { attendees: [
    { uid: 'a', name: 'Layla "LJ" Hassan', at: Date.UTC(2027, 0, 2, 9) },
    { uid: 'b', name: '=HYPERLINK("x")', at: Date.UTC(2027, 0, 2, 10) },
  ] });
  await putJson(`bookings/${imp.id}.json`, { attendees: [{ uid: 'c', name: 'Omar Farouk', at: Date.UTC(2027, 0, 3) }] });
});
beforeEach(() => as(null));

describe('buildAttendeesCsv', () => {
  it('starts with a BOM and the artifact’s header row', async () => {
    const csv = await buildAttendeesCsv(U.admin);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(rows(csv)[0]).toBe('"Event","Organizer","Date","Start","End","Location","Host","Attendee","Booked at"');
  });

  it('gives each team only its own events; the super admin gets all, sorted by date', async () => {
    const ld = rows(await buildAttendeesCsv(U.ld)).slice(1);
    expect(ld).toHaveLength(2);
    expect(ld.every((r) => r.startsWith('"LD session","L&D"'))).toBe(true);

    const imp = rows(await buildAttendeesCsv(U.impact)).slice(1);
    expect(imp).toEqual(['"Impact match","Impact Team","2027-03-01","10:00","11:00","Room 1","Host ""H""","Omar Farouk","2027-01-03T00:00:00.000Z"']);

    const all = rows(await buildAttendeesCsv(U.admin)).slice(1);
    expect(all.map((r) => r.split(',')[0])).toEqual(['"Impact match"', '"LD session"', '"LD session"']);
  });

  it('escapes quotes and neutralises formulas', async () => {
    const csv = await buildAttendeesCsv(U.ld);
    expect(csv).toContain('"Layla ""LJ"" Hassan"');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('-2')).toBe(`"'-2"`);
    expect(csvCell('@cmd')).toBe(`"'@cmd"`);
    expect(csvCell('plain')).toBe('"plain"');
    expect(csvCell(undefined)).toBe('""');
  });

  it('403 for a regular user', async () => {
    expect(await status(buildAttendeesCsv(U.user))).toBe(403);
  });
});

describe('GET /api/export/attendees', () => {
  it('401 signed out, 403 for a regular user', async () => {
    expect((await exportRoute.GET()).status).toBe(401);
    as(U.user);
    expect((await exportRoute.GET()).status).toBe(403);
  });

  it('returns a CSV attachment for organizers', async () => {
    as(U.impact);
    const res = await exportRoute.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="orion-seats-attendees.csv"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(rows(await res.text())).toHaveLength(2);
  });
});
