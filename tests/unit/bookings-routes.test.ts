import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Role, User } from '@/lib/types';

let session: { user: { oid: string; email: string } } | null = null;
const users = new Map<string, User>();
vi.mock('@/auth', () => ({ auth: async () => session }));
vi.mock('@/lib/users', () => ({ getUser: async (oid: string) => users.get(oid) ?? null }));

const { resetStoreForTests } = await import('@/lib/storage');
const { createEvent } = await import('@/lib/events');
const { addDays, wallClock } = await import('@/lib/time');
const bookRoute = await import('@/app/api/events/[id]/book/route');
const attendeeRoute = await import('@/app/api/events/[id]/attendees/[uid]/route');

const as = (role: Role | null, oid = `r-${role}`) => {
  if (!role) { session = null; return null; }
  const u: User = { oid, email: `${oid}@x.test`, name: oid, role, onboarded: true, createdAt: '', lastLoginAt: '' };
  users.set(oid, u);
  session = { user: { oid, email: u.email } };
  return u;
};
const req = new Request('http://localhost', { method: 'POST' });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const ctx2 = (id: string, uid: string) => ({ params: Promise.resolve({ id, uid }) });

let eventId = '';
beforeAll(async () => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
  process.env.STORAGE_CONTAINER = `bookr-${randomUUID().slice(0, 8)}`;
  resetStoreForTests();
  const admin = as('super_admin')!;
  const e = await createEvent(admin, {
    title: 'Route test', team: 'impact', date: addDays(wallClock(new Date()).slice(0, 10), 30), start: '10:00', end: '11:00',
    host: '', room: '', capacity: 1, description: '', open: true,
  });
  eventId = e.id;
});
beforeEach(() => as(null));

describe('/api/events/[id]/book', () => {
  it('401 when signed out', async () => {
    expect((await bookRoute.POST(req, ctx(eventId))).status).toBe(401);
    expect((await bookRoute.DELETE(req, ctx(eventId))).status).toBe(401);
  });

  it('200 to book, 409 when full or booked twice, 200 to cancel', async () => {
    const a = as('user', 'route-a')!;
    const res = await bookRoute.POST(req, ctx(eventId));
    expect(res.status).toBe(200);
    expect((await res.json()).attendees.map((x: { uid: string }) => x.uid)).toEqual([a.oid]);

    const again = await bookRoute.POST(req, ctx(eventId));
    expect([again.status, (await again.json()).error]).toEqual([409, 'You already have a seat']);

    as('user', 'route-b');
    const full = await bookRoute.POST(req, ctx(eventId));
    expect([full.status, (await full.json()).error]).toEqual([409, 'Route test just filled up.']);

    as('user', 'route-a');
    const cancel = await bookRoute.DELETE(req, ctx(eventId));
    expect(cancel.status).toBe(200);
    expect((await cancel.json()).attendees).toEqual([]);
  });

  it('404 for an unknown or malformed event id', async () => {
    as('user');
    expect((await bookRoute.POST(req, ctx('enotthere000'))).status).toBe(404);
    expect((await bookRoute.POST(req, ctx('../users/x'))).status).toBe(404);
  });
});

describe('/api/events/[id]/attendees/[uid]', () => {
  it('401 signed out, 403 for a regular user or the other team, 200 for the owner team, 404 after', async () => {
    as('user', 'victim');
    expect((await bookRoute.POST(req, ctx(eventId))).status).toBe(200);

    as(null);
    expect((await attendeeRoute.DELETE(req, ctx2(eventId, 'victim'))).status).toBe(401);
    as('user');
    expect((await attendeeRoute.DELETE(req, ctx2(eventId, 'victim'))).status).toBe(403);
    as('ld');
    expect((await attendeeRoute.DELETE(req, ctx2(eventId, 'victim'))).status).toBe(403);
    as('impact');
    const ok = await attendeeRoute.DELETE(req, ctx2(eventId, 'victim'));
    expect(ok.status).toBe(200);
    expect((await ok.json()).attendees).toEqual([]);
    expect((await attendeeRoute.DELETE(req, ctx2(eventId, 'victim'))).status).toBe(404);
  });
});

describe('rate limit', () => {
  it('the 11th booking action in 10 s gets 429 with Retry-After, before any storage work', async () => {
    const { resetRateLimits } = await import('@/lib/rate-limit');
    resetRateLimits();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    as('user', 'r-fast');
    // Cancel without a seat is harmless; it still counts as a booking action.
    for (let i = 0; i < 10; i++) expect((await bookRoute.DELETE(req, ctx(eventId))).status).not.toBe(429);
    const res = await bookRoute.POST(req, ctx('enotreal1'));
    expect(res.status).toBe(429); // not 404: the limit is checked before the event is loaded
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect((await res.json()).error).toMatch(/going a bit fast/);
    warn.mockRestore();
    resetRateLimits();
  });
});
