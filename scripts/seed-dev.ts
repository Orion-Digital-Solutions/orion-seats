/**
 * Writes the sample events and bookings into the local Azurite emulator.
 *
 *   npm run seed:dev               add or overwrite the sample events
 *   npm run seed:dev -- --reset    first delete every event and bookings blob
 *
 * Refuses to run unless STORAGE_EMULATOR=true, so it can never touch Azure.
 */
import { getSampleData } from '../src/lib/sample-data';
import { deleteBlob, listJson, putJson, updateJson } from '../src/lib/storage';
import { DEFAULT_TIMEZONE, wallClock } from '../src/lib/time';

async function main() {
  if (process.env.STORAGE_EMULATOR !== 'true') {
    console.error('seed:dev only runs against Azurite. Set STORAGE_EMULATOR=true.');
    process.exit(1);
  }
  if (process.argv.includes('--reset')) {
    for (const prefix of ['events/', 'bookings/', 'reservations/']) {
      for (const blob of await listJson(prefix)) await deleteBlob(blob.path);
    }
    console.log('Removed existing events, bookings and reservations.');
  }
  const { events, attendees } = getSampleData(wallClock(new Date(), process.env.APP_TIMEZONE || DEFAULT_TIMEZONE));
  const stamp = new Date().toISOString();
  for (const e of events) {
    await putJson(`events/${e.id}.json`, { ...e, createdBy: 'seed', createdAt: stamp, updatedAt: stamp });
    await putJson(`bookings/${e.id}.json`, { attendees: attendees[e.id] ?? [] });
    // Matching reservations, so the overlap check sees seeded seats.
    for (const a of attendees[e.id] ?? []) {
      await updateJson<{ items: { eventId: string }[] }>(`reservations/${a.uid}.json`, (cur) => ({
        items: [...(cur?.items ?? []).filter((i) => i.eventId !== e.id), { eventId: e.id, date: e.date, start: e.start, end: e.end }],
      }));
    }
  }
  console.log(`Seeded ${events.length} events. Sign in with the dev "Regular user" to see a booked seat.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
