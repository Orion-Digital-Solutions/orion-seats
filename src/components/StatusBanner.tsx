import { fmtDate, isPast, sortKey } from '@/lib/time';
import type { SeatEvent } from '@/lib/types';

export function StatusBanner({ events, mine, now }: { events: SeatEvent[]; mine: Set<string>; now: string }) {
  const ups = events.filter((e) => mine.has(e.id) && !isPast(e, now)).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  if (ups.length) {
    const n = ups[0];
    return (
      <div className="status booked">
        <div>
          <strong>{`You have ${ups.length} upcoming seat${ups.length === 1 ? '' : 's'}`}</strong>
          <span>{`Next: ${n.title}, ${fmtDate(n)}${n.room ? ' · ' + n.room : ''}`}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="status">
      <div>
        <strong>Find something to join</strong>
        <span>Reserve a seat in any training or activity. You can join as many events as you like.</span>
      </div>
    </div>
  );
}
