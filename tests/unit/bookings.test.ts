import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { bookSeat, cancelSeat, removeAttendee } from '@/lib/bookings';
import { createEvent, deleteEvent, updateEvent } from '@/lib/events';
import { bookingsPath, reservationsPath } from '@/lib/paths';
import { getJson, resetStoreForTests } from '@/lib/storage';
import { addDays, DEFAULT_TIMEZONE, wallClock } from '@/lib/time';
import type { Attendee, Role, SeatEvent, Team, User } from '@/lib/types';

const person = (role: Role = 'user'): User => {
  const id = randomUUID().slice(0, 8);
  return { oid: `u-${id}`, email: `${id}@x.test`, name: `Person ${id}`, role, onboarded: true, createdAt: '', lastLoginAt: '' };
};
const admin = person('super_admin');
const ld = person('ld');
const impact = person('impact');

const today = () => wallClock(new Date(), DEFAULT_TIMEZONE).slice(0, 10);
/** A future date unique per call, so events in different tests never overlap by accident. */
let dayOffset = 10;
const freshDay = () => addDays(today(), dayOffset++);

const make = (over: Partial<SeatEvent> = {}) =>
  createEvent(admin, {
    title: 'Event', team: 'ld' as Team, date: freshDay(), start: '10:00', end: '11:00',
    host: '', room: '', capacity: 5, description: '', open: true, ...over,
  });

const status = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.status ?? e.name);
const attendees = async (eventId: string) =>
  ((await getJson<{ attendees: Attendee[] }>(bookingsPath(eventId)))?.data.attendees ?? []).map((a) => a.uid);
const reservedIds = async (uid: string) =>
  ((await getJson<{ items: { eventId: string }[] }>(reservationsPath(uid)))?.data.items ?? []).map((i) => i.eventId);

beforeAll(() => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
  process.env.STORAGE_CONTAINER = `book-${randomUUID().slice(0, 8)}`;
  resetStoreForTests();
});

describe('bookSeat', () => {
  it('writes the booking and the reservation', async () => {
    const e = await make();
    const u = person();
    const list = await bookSeat(u, e.id);
    expect(list.map((a) => a.uid)).toEqual([u.oid]);
    expect(list[0].name).toBe(u.name);
    expect(await attendees(e.id)).toEqual([u.oid]);
    expect(await reservedIds(u.oid)).toEqual([e.id]);
  });

  it('refuses a second seat in the same event', async () => {
    const e = await make();
    const u = person();
    await bookSeat(u, e.id);
    await expect(bookSeat(u, e.id)).rejects.toMatchObject({ status: 409, message: 'You already have a seat' });
    expect(await attendees(e.id)).toEqual([u.oid]);
    expect(await reservedIds(u.oid)).toEqual([e.id]); // not rolled back
  });

  it('refuses past, closed and full events with the right messages', async () => {
    const past = await make({ date: addDays(today(), -2) });
    await expect(bookSeat(person(), past.id)).rejects.toMatchObject({ status: 409, message: 'This event has ended' });

    const closed = await make({ open: false });
    await expect(bookSeat(person(), closed.id)).rejects.toMatchObject({ status: 409, message: 'Registration is closed' });

    const full = await make({ capacity: 1, title: 'Tiny workshop' });
    await bookSeat(person(), full.id);
    const late = person();
    await expect(bookSeat(late, full.id)).rejects.toMatchObject({ status: 409, message: 'Tiny workshop just filled up.' });
    expect(await reservedIds(late.oid)).toEqual([]); // rolled back
  });

  it('404 for an unknown event', async () => {
    expect(await status(bookSeat(person(), 'enotthere000'))).toBe(404);
  });

  it('gives exactly 5 seats when 20 people book a 5-seat event at once', async () => {
    const e = await make({ capacity: 5 });
    const people = Array.from({ length: 20 }, () => person());
    const results = await Promise.allSettled(people.map((u) => bookSeat(u, e.id)));

    const won = people.filter((_, i) => results[i].status === 'fulfilled');
    const reasons = results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason);
    expect(won).toHaveLength(5);
    for (const r of reasons) expect([409, 'ConcurrencyError']).toContain(r.status ?? r.name);

    const booked = await attendees(e.id);
    expect(booked).toHaveLength(5);
    expect(new Set(booked)).toEqual(new Set(won.map((u) => u.oid)));
    // Only winners keep a reservation: every loser was rolled back.
    for (const u of people) expect(await reservedIds(u.oid)).toEqual(booked.includes(u.oid) ? [e.id] : []);
  });

  it('lets one person win only one of two overlapping events booked at once', async () => {
    const day = freshDay();
    const a = await make({ date: day, start: '10:00', end: '12:00' });
    const b = await make({ date: day, start: '11:00', end: '13:00' });
    const u = person();
    const results = await Promise.allSettled([bookSeat(u, a.id), bookSeat(u, b.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const ids = await reservedIds(u.oid);
    expect(ids).toHaveLength(1);
    expect([...(await attendees(a.id)), ...(await attendees(b.id))]).toEqual([u.oid]);
    expect(ids[0]).toBe((await attendees(a.id)).length ? a.id : b.id);
  });

  it('refuses an overlap naming the clashing event; allows back-to-back and other days', async () => {
    const day = freshDay();
    const held = await make({ date: day, start: '10:00', end: '12:00', title: 'Morning workshop' });
    const u = person();
    await bookSeat(u, held.id);

    const clash = await make({ date: day, start: '11:30', end: '13:00' });
    await expect(bookSeat(u, clash.id)).rejects.toMatchObject({ status: 409, message: 'Clashes with Morning workshop' });
    expect(await attendees(clash.id)).toEqual([]);

    const inside = await make({ date: day, start: '10:15', end: '10:45' });
    expect(await status(bookSeat(u, inside.id))).toBe(409);

    const backToBack = await make({ date: day, start: '12:00', end: '13:00' });
    expect(await status(bookSeat(u, backToBack.id))).toBe('ok');

    const before = await make({ date: day, start: '09:00', end: '10:00' });
    expect(await status(bookSeat(u, before.id))).toBe('ok');

    const otherDay = await make({ date: freshDay(), start: '10:00', end: '12:00' });
    expect(await status(bookSeat(u, otherDay.id))).toBe('ok');
    expect((await reservedIds(u.oid)).sort()).toEqual([held.id, backToBack.id, before.id, otherDay.id].sort());
  });

  it('is not blocked by a stale reservation whose event was deleted', async () => {
    const day = freshDay();
    const gone = await make({ date: day });
    const u = person();
    await bookSeat(u, gone.id);
    // Simulate a delete whose reservation clean-up never ran.
    const { deleteBlob } = await import('@/lib/storage');
    await deleteBlob(`events/${gone.id}.json`);
    const same = await make({ date: day });
    expect(await status(bookSeat(u, same.id))).toBe('ok');
    expect(await reservedIds(u.oid)).toEqual([same.id]); // stale item dropped
  });
});

describe('cancelSeat', () => {
  it('frees the seat in both blobs and is harmless twice', async () => {
    const e = await make();
    const u = person();
    await bookSeat(u, e.id);
    expect(await cancelSeat(u, e.id)).toEqual([]);
    expect(await attendees(e.id)).toEqual([]);
    expect(await reservedIds(u.oid)).toEqual([]);
    expect(await status(cancelSeat(u, e.id))).toBe('ok');
  });

  it('refuses past and closed events, like the artifact', async () => {
    const e = await make();
    const u = person();
    await bookSeat(u, e.id);
    await updateEvent(admin, e.id, { ...e, open: false });
    await expect(cancelSeat(u, e.id)).rejects.toMatchObject({ status: 409, message: 'Registration is closed' });
    await updateEvent(admin, e.id, { ...e, date: addDays(today(), -1) });
    await expect(cancelSeat(u, e.id)).rejects.toMatchObject({ status: 409, message: 'This event has ended' });
    expect(await attendees(e.id)).toEqual([u.oid]);
  });
});

describe('removeAttendee', () => {
  it('allows the owning team and the super admin; 403 for others; 404 when not booked', async () => {
    const e = await make({ team: 'ld' });
    const [a, b] = [person(), person()];
    await bookSeat(a, e.id);
    await bookSeat(b, e.id);

    expect(await status(removeAttendee(person(), e.id, a.oid))).toBe(403);
    expect(await status(removeAttendee(impact, e.id, a.oid))).toBe(403);

    expect((await removeAttendee(ld, e.id, a.oid)).map((x) => x.uid)).toEqual([b.oid]);
    expect(await reservedIds(a.oid)).toEqual([]);
    expect(await status(removeAttendee(ld, e.id, a.oid))).toBe(404);

    expect((await removeAttendee(admin, e.id, b.oid))).toEqual([]);
    expect(await status(removeAttendee(admin, e.id, '../bad'))).toBe(404);
  });
});

describe('keeping reservations in step with events', () => {
  it('clears attendees’ reservations when an event is deleted', async () => {
    const e = await make();
    const [a, b] = [person(), person()];
    await bookSeat(a, e.id);
    await bookSeat(b, e.id);
    await deleteEvent(admin, e.id);
    expect(await reservedIds(a.oid)).toEqual([]);
    expect(await reservedIds(b.oid)).toEqual([]);
  });

  it('rewrites reservation times when an event moves, without cancelling clashes', async () => {
    const day = freshDay();
    const first = await make({ date: day, start: '09:00', end: '10:00' });
    const second = await make({ date: day, start: '10:00', end: '11:00' });
    const u = person();
    await bookSeat(u, first.id);
    await bookSeat(u, second.id);

    await updateEvent(admin, first.id, { ...first, start: '09:30', end: '10:30' }); // now overlaps `second`
    const items = (await getJson<{ items: { eventId: string; start: string; end: string }[] }>(reservationsPath(u.oid)))!.data.items;
    expect(items.find((i) => i.eventId === first.id)).toMatchObject({ start: '09:30', end: '10:30' });
    expect(items).toHaveLength(2);
    expect(await attendees(second.id)).toEqual([u.oid]);
  });
});
