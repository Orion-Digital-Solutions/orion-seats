import { buildAttendeesCsv } from '@/lib/export';
import { requireUser, route } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** CSV of attendees for the events the user may manage. 403 for regular users. */
export const GET = route(async () => {
  const csv = await buildAttendeesCsv(await requireUser());
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="orion-seats-attendees.csv"',
      'Cache-Control': 'no-store',
    },
  });
});
