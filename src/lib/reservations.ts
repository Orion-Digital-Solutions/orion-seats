/**
 * reservations/{uid}.json keeps one person's seats for the overlap check and
 * "My seats". Bookings are the truth; these helpers keep reservations in step.
 */
import 'server-only';
import { bookingsPath, reservationsPath } from './paths';
import { BookingsSchema, ReservationsSchema, type ReservationItem } from './schemas';
import { log } from './log';
import { getJson, NO_CHANGE, updateJson } from './storage';
import type { SeatEvent } from './types';

type Reservations = { items: ReservationItem[] };
const parse = (cur: unknown): Reservations => (cur ? ReservationsSchema.parse(cur) : { items: [] });

/** Remove one event from one person's reservations. */
export async function removeReservation(uid: string, eventId: string): Promise<void> {
  await updateJson<Reservations>(reservationsPath(uid), (cur) => {
    if (!cur) return NO_CHANGE;
    const r = parse(cur);
    const items = r.items.filter((i) => i.eventId !== eventId);
    return items.length === r.items.length ? NO_CHANGE : { items };
  });
}

/** Best effort for many people; failures are logged, the repair script can fix them. */
async function forEachUid(uids: string[], fn: (uid: string) => Promise<void>, what: string) {
  const results = await Promise.allSettled(uids.map(fn));
  results.forEach((r, i) => {
    if (r.status === 'rejected') log.error('reservations.sync_failed', { what, oid: uids[i], error: r.reason });
  });
}

export const removeEventFromReservations = (uids: string[], eventId: string) =>
  forEachUid(uids, (uid) => removeReservation(uid, eventId), `remove ${eventId}`);

/** After an event's date or time changed: rewrite its items. Clashes this creates are not auto-cancelled. */
export const syncReservationTimes = (uids: string[], e: Pick<SeatEvent, 'id' | 'date' | 'start' | 'end'>) =>
  forEachUid(
    uids,
    async (uid) => {
      await updateJson<Reservations>(reservationsPath(uid), (cur) => {
        const r = parse(cur);
        let changed = false;
        const items = r.items.map((i) => {
          if (i.eventId !== e.id || (i.date === e.date && i.start === e.start && i.end === e.end)) return i;
          changed = true;
          return { eventId: e.id, date: e.date, start: e.start, end: e.end };
        });
        return changed ? { items } : NO_CHANGE;
      });
    },
    `sync ${e.id}`,
  );

/** Attendee uids of an event, from its bookings blob. */
export async function attendeeUids(eventId: string): Promise<string[]> {
  const got = await getJson<unknown>(bookingsPath(eventId));
  return got ? BookingsSchema.parse(got.data).attendees.map((a) => a.uid) : [];
}
