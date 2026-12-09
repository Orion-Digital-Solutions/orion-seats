import { Header } from '@/components/Header';
import { HomeClient } from '@/components/HomeClient';
import { getSampleData, SAMPLE_ME } from '@/lib/sample-data';
import { DEFAULT_TIMEZONE, wallClock } from '@/lib/time';

// Depends on the current time, so render per request.
export const dynamic = 'force-dynamic';

export default function HomePage() {
  const timeZone = process.env.APP_TIMEZONE || DEFAULT_TIMEZONE;
  const now = wallClock(new Date(), timeZone);
  const { events, attendees } = getSampleData(now);
  return (
    <div className="wrap">
      <Header />
      <HomeClient events={events} initialAttendees={attendees} me={SAMPLE_ME} initialNow={now} timeZone={timeZone} />
    </div>
  );
}
