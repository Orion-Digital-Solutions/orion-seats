/**
 * Booking (plan.md: Booking concurrency with blob ETags, No overlapping bookings).
 *
 * Reserve = (1) reservations/{uid}: overlap check + add, guarded by its ETag
 * (a per-person lock), then (2) bookings/{eventId}: capacity check + add,
 * guarded by its ETag, rolling back (1) if (2) fails. Bookings are the truth.
 */
import 'server-only';
import { HttpError } from './errors';
import { loadEvent } from './events';
import { log } from './log';
import { findClash } from './overlap';
import { bookingsPath, eventPath, reservationsPath, UID_RE } from './paths';
import { can } from './permissions';
import { removeReservation } from './reservations';
import { BookingsSchema, EventRecordSchema, ReservationsSchema, type ReservationItem } from './schemas';
import { getJson, NO_CHANGE, updateJson } from './storage';
import { DEFAULT_TIMEZONE, isPast, wallClock } from './time';
import type { Attendee, SeatEvent, User } from './types';

type Bookings = { attendees: Attendee[] };
type Reservations = { items: ReservationItem[] };

const nowWallClock = () => wallClock(new Date(), process.env.APP_TIMEZONE || DEFAULT_TIMEZONE);
const parseBookings = (cur: unknown): Bookings => (cur ? BookingsSchema.parse(cur) : { attendees: [] });

/** 409 errors carry the message the client shows as a toast. */
const conflict = (message: string) => new HttpError(409, message);

/** A domain refusal inside the bookings step that must not undo the reservation. */
class AlreadyBooked extends HttpError {
  constructor() {
    super(409, 'You already have a seat');
  }
}

function assertOpen(e: SeatEvent) {
  if (isPast(e, nowWallClock())) throw conflict('This event has ended');
  if (e.open === false) throw conflict('Registration is closed');
}

/** The current version of an event, or null if it no longer exists. */
async function currentEvent(id: string): Promise<SeatEvent | null> {
  const got = await getJson<unknown>(eventPath(id));
  return got ? (EventRecordSchema.parse(got.data) as SeatEvent) : null;
}

export async function bookSeat(user: User, eventId: string): Promise<Attendee[]> {
  const event = await loadEvent(eventId);
  assertOpen(event);

  // Step 1: the person's reservations. Its ETag serialises one person's parallel bookings.
  let added = false;
  await updateJson<Reservations>(reservationsPath(user.oid), async (cur) => {
    added = false;
    const r: Reservations = cur ? ReservationsSchema.parse(cur) : { items: [] };
    if (r.items.some((i) => i.eventId === event.id)) return NO_CHANGE; // step 2 decides

    // Check same-day items against their current event: drop deleted ones, refresh moved ones.
    const items: ReservationItem[] = [];
    for (const item of r.items) {
      if (item.date !== event.date && item.eventId !== event.id) {
        items.push(item);
        continue;
      }
      const held = await currentEvent(item.eventId);
      if (!held) continue;
      items.push({ eventId: held.id, date: held.date, start: held.start, end: held.end });
      if (findClash(event, [held])) throw conflict(`Clashes with ${held.title}`);
    }
    items.push({ eventId: event.id, date: event.date, start: event.start, end: event.end });
    added = true;
    return { items };
  });

  // Step 2: the event's bookings. Capacity is checked against the blob just read.
  try {
    const res = await updateJson<Bookings>(bookingsPath(event.id), (cur) => {
      const b = parseBookings(cur);
      if (b.attendees.some((a) => a.uid === user.oid)) throw new AlreadyBooked();
      if (b.attendees.length >= event.capacity) throw conflict(`${event.title} just filled up.`);
      return { attendees: [...b.attendees, { uid: user.oid, name: user.name, at: Date.now() }] };
    });
    log.info('booking.reserved', { oid: user.oid, eventId: event.id });
    return (res.data as Bookings).attendees;
  } catch (err) {
    if (added && !(err instanceof AlreadyBooked)) {
      await removeReservation(user.oid, event.id).catch((rollbackErr) =>
        log.error('booking.rollback_failed', { oid: user.oid, eventId: event.id, error: rollbackErr, fix: 'npm run repair:reservations' }),
      );
    }
    throw err;
  }
}

/** Remove one person from an event: bookings first (the truth), then their reservations. */
async function removeFromEvent(eventId: string, uid: string): Promise<{ attendees: Attendee[]; removed: boolean }> {
  let removed = false;
  const res = await updateJson<Bookings>(bookingsPath(eventId), (cur) => {
    removed = false;
    const b = parseBookings(cur);
    const attendees = b.attendees.filter((a) => a.uid !== uid);
    if (attendees.length === b.attendees.length) return NO_CHANGE;
    removed = true;
    return { attendees };
  });
  await removeReservation(uid, eventId);
  return { attendees: parseBookings(res.data).attendees, removed };
}

export async function cancelSeat(user: User, eventId: string): Promise<Attendee[]> {
  const event = await loadEvent(eventId);
  assertOpen(event); // the artifact disables Cancel on past and closed events
  const { attendees, removed } = await removeFromEvent(event.id, user.oid);
  if (removed) log.info('booking.cancelled', { oid: user.oid, eventId: event.id });
  return attendees;
}

export async function removeAttendee(user: User, eventId: string, uid: string): Promise<Attendee[]> {
  const event = await loadEvent(eventId);
  if (!can(user, 'attendee.remove', event)) throw new HttpError(403, 'You can’t remove attendees from this event');
  if (!UID_RE.test(uid)) throw new HttpError(404, 'That person isn’t booked');
  const { attendees, removed } = await removeFromEvent(event.id, uid);
  if (!removed) throw new HttpError(404, 'That person isn’t booked');
  log.info('attendee.removed', { by: user.oid, oid: uid, eventId: event.id });
  return attendees;
}

