/**
 * Event rules (plan.md: Roles and permissions, API routes and server rules).
 * Every function takes the signed-in user and checks can() itself, so the
 * rules hold whatever the client sends.
 */
import 'server-only';
import { log } from './log';
import { randomUUID } from 'node:crypto';
import { HttpError } from './errors';
import { bookingsPath, EVENT_ID_RE, eventPath } from './paths';
import { can, manageableTeams } from './permissions';
import { attendeeUids, removeEventFromReservations, syncReservationTimes } from './reservations';
import { BookingsSchema, EventInputSchema, EventRecordSchema } from './schemas';
import { deleteBlob, getJson, listJson, putJson, updateJson } from './storage';
import { DEFAULT_TIMEZONE, wallClock } from './time';
import type { AttendeesByEvent, HomeData, SeatEvent, User } from './types';

export type { HomeData };

export { bookingsPath, EVENT_ID_RE, eventPath };

const newEventId = () => 'e' + randomUUID().replace(/-/g, '').slice(0, 12);

/** Everything the home page needs, for the server render and GET /api/events. */
export async function getHomeData(user: User): Promise<HomeData> {
  const [eventBlobs, bookingBlobs] = await Promise.all([listJson<unknown>('events/'), listJson<unknown>('bookings/')]);
  const events = eventBlobs.map((b) => EventRecordSchema.parse(b.data) as SeatEvent);
  const ids = new Set(events.map((e) => e.id));

  const attendees: AttendeesByEvent = {};
  for (const b of bookingBlobs) {
    const eventId = b.path.slice('bookings/'.length, -'.json'.length);
    if (!ids.has(eventId)) {
      // Orphan left by an interrupted delete: hide it and clean it up.
      void deleteBlob(b.path, { ifMatch: b.etag }).catch(() => undefined);
      continue;
    }
    attendees[eventId] = BookingsSchema.parse(b.data).attendees;
  }

  const timeZone = process.env.APP_TIMEZONE || DEFAULT_TIMEZONE;
  return {
    events,
    attendees,
    me: { oid: user.oid, name: user.name, role: user.role },
    now: wallClock(new Date(), timeZone),
    timeZone,
  };
}

export async function loadEvent(id: string): Promise<SeatEvent> {
  if (!EVENT_ID_RE.test(id)) throw new HttpError(404, 'Event not found');
  const got = await getJson<unknown>(eventPath(id));
  if (!got) throw new HttpError(404, 'Event not found');
  return EventRecordSchema.parse(got.data) as SeatEvent;
}

/** Order of checks: 403 before 400, so a body never reveals more than the role allows. */
export async function createEvent(user: User, body: unknown): Promise<SeatEvent> {
  if (!manageableTeams(user).length) throw new HttpError(403, 'You can’t create events');
  const input = EventInputSchema.parse(body);
  // Members always create for their own team; only the super admin chooses.
  const team = user.role === 'ld' || user.role === 'impact' ? user.role : input.team;
  if (!can(user, 'event.create', { team })) throw new HttpError(403, 'You can’t create events');
  const now = new Date().toISOString();
  const event: SeatEvent = { ...input, team, id: newEventId(), createdBy: user.oid, createdAt: now, updatedAt: now };
  await putJson(eventPath(event.id), event, { ifNoneMatch: '*' });
  log.info('event.created', { by: user.oid, eventId: event.id, team });
  return event;
}

export async function updateEvent(user: User, id: string, body: unknown): Promise<SeatEvent> {
  const before = await loadEvent(id);
  if (!can(user, 'event.edit', before)) throw new HttpError(403, 'You can’t edit this event');
  const input = EventInputSchema.parse(body);
  const check = (current: SeatEvent) => {
    if (!can(user, 'event.edit', current)) throw new HttpError(403, 'You can’t edit this event');
    if (input.team !== current.team && !can(user, 'event.changeTeam')) {
      throw new HttpError(403, 'Only a super admin can move an event to another team');
    }
  };
  check(before); // fail fast before writing

  // updateJson: two organizers may save at once. Checks run again on the blob just read.
  const res = await updateJson<SeatEvent>(eventPath(id), (cur) => {
    if (!cur) throw new HttpError(404, 'Event not found');
    const current = EventRecordSchema.parse(cur) as SeatEvent;
    check(current);
    return {
      ...input,
      id: current.id,
      createdBy: current.createdBy,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
  });
  const updated = res.data as SeatEvent;
  if (updated.date !== before.date || updated.start !== before.start || updated.end !== before.end) {
    await syncReservationTimes(await attendeeUids(id), updated);
  }
  log.info('event.updated', { by: user.oid, eventId: id });
  return updated;
}

export async function deleteEvent(user: User, id: string): Promise<void> {
  const current = await loadEvent(id);
  if (!can(user, 'event.delete', current)) throw new HttpError(403, 'You can’t delete this event');
  const uids = await attendeeUids(id);
  await deleteBlob(eventPath(id));
  await removeEventFromReservations(uids, id);
  // If this second delete fails, getHomeData treats the bookings blob as an orphan.
  await deleteBlob(bookingsPath(id)).catch(() => undefined);
  log.info('event.deleted', { by: user.oid, eventId: id, attendees: uids.length });
}
