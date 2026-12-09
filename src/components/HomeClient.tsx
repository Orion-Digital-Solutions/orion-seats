'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { teamOf } from '@/lib/teams';
import { isPast, sortKey, wallClock } from '@/lib/time';
import type { HomeData, SeatEvent } from '@/lib/types';
import { Chips, type Filter } from './Chips';
import { EventCard } from './EventCard';
import { Intro, Legend } from './Intro';
import { StatusBanner } from './StatusBanner';
import { Toast, type ToastState } from './Toast';

class SignedOutError extends Error {}

async function fetchHome(): Promise<HomeData> {
  const res = await fetch('/api/events', { cache: 'no-store' });
  if (res.status === 401) throw new SignedOutError();
  if (!res.ok) throw new Error(`GET /api/events: ${res.status}`);
  return res.json();
}

export function HomeClient({ initialData }: { initialData: HomeData }) {
  // Live updates: poll every 15 s; TanStack pauses the interval while the tab is hidden.
  const { data, error } = useQuery({
    queryKey: ['events'],
    queryFn: fetchHome,
    initialData,
    refetchInterval: 15_000,
    retry: (count, err) => !(err instanceof SignedOutError) && count < 1,
  });
  const { events, attendees, me, timeZone } = data;

  const [now, setNow] = useState(initialData.now);
  const [filter, setFilter] = useState<Filter>('all');
  const [showPast, setShowPast] = useState(false);
  const [openRosters, setOpenRosters] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<ToastState>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (error instanceof SignedOutError) window.location.assign('/signin');
  }, [error]);

  // Re-evaluate "past" and relative labels every minute, as the artifact does.
  useEffect(() => {
    const t = setInterval(() => setNow(wallClock(new Date(), timeZone)), 60_000);
    return () => clearInterval(t);
  }, [timeZone]);

  const showToast = (msg: string, kind?: 'ok') => {
    setToast({ msg, kind, id: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };

  const mine = useMemo(
    () => new Set(Object.entries(attendees).filter(([, ps]) => ps.some((p) => p.uid === me.oid)).map(([id]) => id)),
    [attendees, me.oid],
  );

  // Phase 5 replaces these with the booking API.
  const notYet = () => showToast('Booking opens in the next update.');

  const match = (e: SeatEvent) => filter === 'all' || (filter === 'mine' ? mine.has(e.id) : teamOf(e) === filter);
  const sorted = [...events].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const upcoming = sorted.filter((e) => !isPast(e, now) && match(e));
  const past = sorted.filter((e) => isPast(e, now) && match(e)).reverse();

  const renderCard = (e: SeatEvent) => (
    <EventCard
      key={e.id}
      event={e}
      people={attendees[e.id] ?? []}
      meId={me.oid}
      now={now}
      busy={null}
      justBooked={false}
      rosterOpen={openRosters.has(e.id)}
      onRosterToggle={(open) =>
        setOpenRosters((s) => {
          if (open === s.has(e.id)) return s;
          const n = new Set(s);
          if (open) n.add(e.id); else n.delete(e.id);
          return n;
        })
      }
      onReserve={notYet}
      onCancel={notYet}
    />
  );

  return (
    <>
      <Intro>
        <StatusBanner events={events} mine={mine} now={now} />
        <Legend />
        <Chips value={filter} onChange={setFilter} />
      </Intro>

      {error && !(error instanceof SignedOutError) && (
        <div className="note" role="status">
          Events can’t be reached yet. They’ll appear as soon as the connection returns; what you see may be out of date.
        </div>
      )}

      <section className="sessions" id="list" aria-live="polite">
        {!events.length ? (
          <div className="empty">Nothing posted yet. Check back soon.</div>
        ) : (
          <>
            {!upcoming.length && (
              <div className="empty">
                {filter === 'mine' ? 'You haven’t reserved any upcoming events yet.' : 'No upcoming events here right now.'}
              </div>
            )}
            {upcoming.map(renderCard)}
            {past.length > 0 && (
              <button type="button" className="btn quiet small past-toggle" onClick={() => setShowPast((v) => !v)}>
                {showPast ? 'Hide past events' : `Show past events (${past.length})`}
              </button>
            )}
            {showPast && past.map(renderCard)}
          </>
        )}
      </section>

      <Toast toast={toast} />
    </>
  );
}
