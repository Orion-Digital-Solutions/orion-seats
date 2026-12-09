'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { isPast, sortKey, wallClock } from '@/lib/time';
import { teamOf } from '@/lib/teams';
import type { AttendeesByEvent, SeatEvent } from '@/lib/types';
import { Chips, type Filter } from './Chips';
import { EventCard } from './EventCard';
import { Intro, Legend } from './Intro';
import { StatusBanner } from './StatusBanner';
import { Toast, type ToastState } from './Toast';

interface Props {
  events: SeatEvent[];
  initialAttendees: AttendeesByEvent;
  me: { uid: string; name: string } | null;
  /** Wall-clock "now" computed on the server, so the first render matches. */
  initialNow: string;
  timeZone: string;
}

export function HomeClient({ events, initialAttendees, me, initialNow, timeZone }: Props) {
  const [attendees, setAttendees] = useState(initialAttendees);
  const [now, setNow] = useState(initialNow);
  const [filter, setFilter] = useState<Filter>('all');
  const [showPast, setShowPast] = useState(false);
  const [openRosters, setOpenRosters] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [justBooked, setJustBooked] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Re-evaluate "past" and relative labels every minute, as the artifact does.
  useEffect(() => {
    const t = setInterval(() => setNow(wallClock(new Date(), timeZone)), 60_000);
    return () => clearInterval(t);
  }, [timeZone]);

  useEffect(() => {
    if (!justBooked) return;
    const t = setTimeout(() => setJustBooked(null), 600);
    return () => clearTimeout(t);
  }, [justBooked]);

  const showToast = (msg: string, kind?: 'ok') => {
    setToast({ msg, kind, id: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };

  const mine = useMemo(
    () => new Set(Object.entries(attendees).filter(([, ps]) => me && ps.some((p) => p.uid === me.uid)).map(([id]) => id)),
    [attendees, me],
  );

  // Phase 1: local state only. Phase 5 replaces these with the booking API.
  const reserve = (e: SeatEvent) => {
    if (!me || busy) return;
    setBusy(e.id);
    setAttendees((a) => ({ ...a, [e.id]: [...(a[e.id] ?? []), { uid: me.uid, name: me.name, at: Date.now() }] }));
    setJustBooked(e.id);
    setBusy(null);
    showToast(`Seat reserved: ${e.title}`, 'ok');
  };
  const cancel = (e: SeatEvent) => {
    if (!me || busy) return;
    setBusy(e.id);
    setAttendees((a) => ({ ...a, [e.id]: (a[e.id] ?? []).filter((p) => p.uid !== me.uid) }));
    setBusy(null);
    showToast('Your seat is cancelled.');
  };

  const match = (e: SeatEvent) => filter === 'all' || (filter === 'mine' ? mine.has(e.id) : teamOf(e) === filter);
  const sorted = [...events].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const upcoming = sorted.filter((e) => !isPast(e, now) && match(e));
  const past = sorted.filter((e) => isPast(e, now) && match(e)).reverse();

  const renderCard = (e: SeatEvent) => (
    <EventCard
      key={e.id}
      event={e}
      people={attendees[e.id] ?? []}
      meId={me?.uid ?? null}
      now={now}
      busy={busy}
      justBooked={justBooked === e.id}
      rosterOpen={openRosters.has(e.id)}
      onRosterToggle={(open) =>
        setOpenRosters((s) => {
          if (open === s.has(e.id)) return s;
          const n = new Set(s);
          if (open) n.add(e.id); else n.delete(e.id);
          return n;
        })
      }
      onReserve={() => reserve(e)}
      onCancel={() => cancel(e)}
    />
  );

  return (
    <>
      <Intro>
        <StatusBanner events={events} mine={mine} now={now} />
        <Legend />
        <Chips value={filter} onChange={setFilter} />
      </Intro>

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
