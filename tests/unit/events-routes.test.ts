import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Role, User } from '@/lib/types';

let session: { user: { oid: string; email: string } } | null = null;
const users = new Map<string, User>();
vi.mock('@/auth', () => ({ auth: async () => session }));
vi.mock('@/lib/users', () => ({ getUser: async (oid: string) => users.get(oid) ?? null }));

const { resetStoreForTests } = await import('@/lib/storage');
const eventsRoute = await import('@/app/api/events/route');
const eventRoute = await import('@/app/api/events/[id]/route');

const as = (role: Role | null) => {
  if (!role) { session = null; return; }
  const oid = `r-${role}`;
  users.set(oid, { oid, email: `${role}@x.test`, name: role, role, onboarded: true, createdAt: '', lastLoginAt: '' });
  session = { user: { oid, email: `${role}@x.test` } };
};

const body = (over: Record<string, unknown> = {}) => ({
  title: 'Padel night', team: 'impact', date: '2027-02-01', start: '18:00', end: '20:00',
  host: '', room: 'Club', capacity: 16, description: '', open: true, ...over,
});
const json = (data: unknown, method = 'POST') =>
  new Request('http://localhost/api/events', { method, body: JSON.stringify(data), headers: { 'content-type': 'application/json' } });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(() => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
  process.env.STORAGE_CONTAINER = `routes-${randomUUID().slice(0, 8)}`;
  resetStoreForTests();
});
beforeEach(() => as(null));

describe('/api/events', () => {
  it('401 when signed out', async () => {
    expect((await eventsRoute.GET()).status).toBe(401);
    expect((await eventsRoute.POST(json(body()))).status).toBe(401);
  });

  it('GET returns home data for any signed-in user', async () => {
    as('user');
    const res = await eventsRoute.GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty('events');
    expect(data.me.role).toBe('user');
  });

  it('POST: 403 for a regular user, 201 for a member', async () => {
    as('user');
    expect((await eventsRoute.POST(json(body()))).status).toBe(403);
    as('impact');
    const res = await eventsRoute.POST(json(body()));
    expect(res.status).toBe(201);
    expect((await res.json()).team).toBe('impact');
  });

  it.each([
    ['no end time', { end: undefined }],
    ['end not after start', { end: '18:00' }],
    ['end before start', { start: '19:00', end: '18:30' }],
    ['capacity 0', { capacity: 0 }],
    ['capacity 501', { capacity: 501 }],
    ['capacity not an integer', { capacity: 2.5 }],
    ['101-character title', { title: 'x'.repeat(101) }],
    ['empty title', { title: '   ' }],
    ['impossible date', { date: '2027-02-30' }],
    ['bad time', { start: '25:00' }],
    ['description over 400', { description: 'x'.repeat(401) }],
    ['host over 80', { host: 'x'.repeat(81) }],
    ['unknown team', { team: 'sales' }],
  ])('POST 400: %s', async (_name, over) => {
    as('super_admin');
    const res = await eventsRoute.POST(json(body(over)));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Invalid input');
  });

  it('POST 400 for a body that is not JSON', async () => {
    as('ld');
    const res = await eventsRoute.POST(new Request('http://localhost/api/events', { method: 'POST', body: 'not json' }));
    expect(res.status).toBe(400);
  });
});

describe('/api/events/[id]', () => {
  it('PUT and DELETE: 403 for a regular user and the other team, 200/204 for the owner team', async () => {
    as('impact');
    const created = await (await eventsRoute.POST(json(body()))).json();

    for (const role of ['user', 'ld'] as Role[]) {
      as(role);
      expect((await eventRoute.PUT(json(body({ title: 'X' }), 'PUT'), ctx(created.id))).status).toBe(403);
      expect((await eventRoute.DELETE(new Request('http://localhost'), ctx(created.id))).status).toBe(403);
    }

    as('impact');
    const put = await eventRoute.PUT(json(body({ title: 'Renamed' }), 'PUT'), ctx(created.id));
    expect(put.status).toBe(200);
    expect((await put.json()).title).toBe('Renamed');

    expect((await eventRoute.PUT(json(body({ team: 'ld' }), 'PUT'), ctx(created.id))).status).toBe(403);

    const del = await eventRoute.DELETE(new Request('http://localhost'), ctx(created.id));
    expect(del.status).toBe(204);
    expect((await eventRoute.DELETE(new Request('http://localhost'), ctx(created.id))).status).toBe(404);
  });

  it('401 when signed out', async () => {
    expect((await eventRoute.PUT(json(body(), 'PUT'), ctx('eabcdefabcdef'))).status).toBe(401);
    expect((await eventRoute.DELETE(new Request('http://localhost'), ctx('eabcdefabcdef'))).status).toBe(401);
  });
});
