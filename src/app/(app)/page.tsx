import { Header } from '@/components/Header';
import { HomeClient } from '@/components/HomeClient';
import { requirePageUser } from '@/lib/http';
import { getSampleData, SAMPLE_ME } from '@/lib/sample-data';
import { DEFAULT_TIMEZONE, wallClock } from '@/lib/time';

// Depends on the current time and the signed-in user, so render per request.
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const user = await requirePageUser();
  const timeZone = process.env.APP_TIMEZONE || DEFAULT_TIMEZONE;
  const now = wallClock(new Date(), timeZone);
  // Cards still use sample data (and the sample "me") until Phase 4.
  const { events, attendees } = getSampleData(now);
  return (
    <div className="wrap">
      <Header userName={user.name} />
      <HomeClient events={events} initialAttendees={attendees} me={SAMPLE_ME} initialNow={now} timeZone={timeZone} />
    </div>
  );
}
