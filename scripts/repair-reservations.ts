/**
 * Rebuild every reservations/{uid}.json from bookings/* and events/*.
 * Bookings are the truth (plan.md); reservations can drift if the server stops
 * between the two booking steps.
 *
 *   npm run repair:reservations             dry run: print what would change
 *   npm run repair:reservations -- --apply  write the changes
 *
 * Uses the storage the environment points to (STORAGE_EMULATOR / STORAGE_ACCOUNT_NAME).
 */
import { BookingsSchema, EventRecordSchema, ReservationsSchema, type ReservationItem } from '../src/lib/schemas';
import { listJson, updateJson } from '../src/lib/storage';

const key = (items: ReservationItem[]) =>
  JSON.stringify([...items].sort((a, b) => a.eventId.localeCompare(b.eventId)));

async function main() {
  const apply = process.argv.includes('--apply');
  const [events, bookings, reservations] = await Promise.all([
    listJson<unknown>('events/'), listJson<unknown>('bookings/'), listJson<unknown>('reservations/'),
  ]);
  const eventById = new Map(events.map((b) => {
    const e = EventRecordSchema.parse(b.data);
    return [e.id, e];
  }));

  const wanted = new Map<string, ReservationItem[]>();
  for (const b of bookings) {
    const eventId = b.path.slice('bookings/'.length, -'.json'.length);
    const e = eventById.get(eventId);
    if (!e) continue; // orphaned bookings: ignored, cleaned up by the app
    for (const a of BookingsSchema.parse(b.data).attendees) {
      (wanted.get(a.uid) ?? wanted.set(a.uid, []).get(a.uid)!).push({ eventId, date: e.date, start: e.start, end: e.end });
    }
  }
  const actual = new Map(reservations.map((r) => [
    r.path.slice('reservations/'.length, -'.json'.length),
    ReservationsSchema.parse(r.data).items,
  ]));

  let changes = 0;
  for (const uid of new Set([...wanted.keys(), ...actual.keys()])) {
    const want = wanted.get(uid) ?? [];
    const have = actual.get(uid) ?? [];
    if (key(want) === key(have)) continue;
    changes++;
    console.log(`${uid}: ${have.map((i) => i.eventId).join(',') || '(none)'} -> ${want.map((i) => i.eventId).join(',') || '(none)'}`);
    if (!apply) continue;
    // updateJson (CLAUDE.md rule 2): safe to run while the app is live.
    await updateJson(`reservations/${uid}.json`, () => ({ items: want }));
  }
  console.log(changes ? `${changes} reservation file(s) ${apply ? 'repaired' : 'differ (dry run; add --apply to write)'}.` : 'Reservations match bookings.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
