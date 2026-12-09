'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findClash } from '@/lib/overlap';
import { teamOf } from '@/lib/teams';
import { isPast, sortKey, wallClock } from '@/lib/time';
import type { Attendee, HomeData, SeatEvent } from '@/lib/types';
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

/** POST or DELETE /api/events/{id}/book; throws with the server's message. */
async function book(eventId: string, method: 'POST' | 'DELETE'): Promise<Attendee[]> {
  const res = await fetch(`/api/events/${eventId}/book`, { method });
  if (res.status === 401) throw new SignedOutError();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'That didn’t save. Check your connection and try again.');
  return body.attendees;
}

export function HomeClient({ initialData }: { initialData: HomeData }) {
  const queryClient = useQueryClient();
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

  const [justBooked, setJustBooked] = useState<string | null>(null);
  useEffect(() => {
    if (!justBooked) return;
    const t = setTimeout(() => setJustBooked(null), 600);
    return () => clearTimeout(t);
  }, [justBooked]);

  const seat = useMutation({
    mutationFn: ({ e, method }: { e: SeatEvent; method: 'POST' | 'DELETE' }) => book(e.id, method),
    onSuccess: (list, { e, method }) => {
      // Show the server's answer at once, then refetch everything.
      queryClient.setQueryData<HomeData>(['events'], (d) => (d ? { ...d, attendees: { ...d.attendees, [e.id]: list } } : d));
      void queryClient.invalidateQueries({ queryKey: ['events'] });
      if (method === 'POST') {
        setJustBooked(e.id);
        showToast(`Seat reserved: ${e.title}`, 'ok');
      } else {
        showToast('Your seat is cancelled.');
      }
    },
    onError: (err) => {
      if (err instanceof SignedOutError) window.location.assign('/signin');
      else showToast(err.message);
      void queryClient.invalidateQueries({ queryKey: ['events'] });
    },
  });
  const busy = seat.isPending ? seat.variables?.e.id ?? null : null;

  // Upcoming events I hold, for the clash check (the server enforces the same rule).
  const held = events.filter((e) => mine.has(e.id) && !isPast(e, now));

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
      busy={busy}
      justBooked={justBooked === e.id}
      clash={mine.has(e.id) ? undefined : findClash(e, held)?.title}
      rosterOpen={openRosters.has(e.id)}
      onRosterToggle={(open) =>
        setOpenRosters((s) => {
          if (open === s.has(e.id)) return s;
          const n = new Set(s);
          if (open) n.add(e.id); else n.delete(e.id);
          return n;
        })
      }
      onReserve={() => seat.mutate({ e, method: 'POST' })}
      onCancel={() => seat.mutate({ e, method: 'DELETE' })}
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
