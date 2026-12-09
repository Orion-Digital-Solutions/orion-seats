'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, SignedOutError } from '@/lib/api-client';
import { findClash } from '@/lib/overlap';
import { can } from '@/lib/permissions';
import { teamOf } from '@/lib/teams';
import { isPast, sortKey, wallClock } from '@/lib/time';
import type { Attendee, HomeData, SeatEvent } from '@/lib/types';
import { Chips, type Filter } from './Chips';
import { EventCard } from './EventCard';
import { EventDialog, type EventFormValues } from './EventDialog';
import { Intro, Legend } from './Intro';
import { useOrganizer } from './Organizer';
import { OrganizerPanel } from './OrganizerPanel';
import { StatusBanner } from './StatusBanner';
import { Toast, type ToastState } from './Toast';

const CONFIRM_MS = 4000; // the artifact's two-step confirm window

export function HomeClient({ initialData }: { initialData: HomeData }) {
  const queryClient = useQueryClient();
  // Live updates: poll every 15 s; TanStack pauses the interval while the tab is hidden.
  const { data, error } = useQuery({
    queryKey: ['events'],
    queryFn: () => api<HomeData>('/api/events'),
    initialData,
    refetchInterval: 15_000,
    retry: (count, err) => !(err instanceof SignedOutError) && count < 1,
  });
  const { events, attendees, me, timeZone } = data;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['events'] });

  const [now, setNow] = useState(initialData.now);
  const [filter, setFilter] = useState<Filter>('all');
  const [showPast, setShowPast] = useState(false);
  const [openRosters, setOpenRosters] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<ToastState>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [justBooked, setJustBooked] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<SeatEvent | null | undefined>(undefined);
  const { open: orgOpen } = useOrganizer();

  useEffect(() => {
    if (error instanceof SignedOutError) window.location.assign('/signin');
  }, [error]);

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

  useEffect(() => {
    if (!confirmKey) return;
    const t = setTimeout(() => setConfirmKey(null), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [confirmKey]);

  const showToast = (msg: string, kind?: 'ok') => {
    setToast({ msg, kind, id: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  };
  const onError = (err: Error) => {
    if (err instanceof SignedOutError) window.location.assign('/signin');
    else showToast(err.message);
    void refresh();
  };
  /** First click arms the confirm; a second click within 4 s returns true. */
  const confirmed = (key: string) => {
    if (confirmKey === key) {
      setConfirmKey(null);
      return true;
    }
    setConfirmKey(key);
    return false;
  };
  const setAttendees = (eventId: string, list: Attendee[]) =>
    queryClient.setQueryData<HomeData>(['events'], (d) => (d ? { ...d, attendees: { ...d.attendees, [eventId]: list } } : d));

  const mine = useMemo(
    () => new Set(Object.entries(attendees).filter(([, ps]) => ps.some((p) => p.uid === me.oid)).map(([id]) => id)),
    [attendees, me.oid],
  );

  // ---------- mutations ----------

  const seat = useMutation({
    mutationFn: ({ e, method }: { e: SeatEvent; method: 'POST' | 'DELETE' }) =>
      api<{ attendees: Attendee[] }>(`/api/events/${e.id}/book`, { method }),
    onSuccess: ({ attendees: list }, { e, method }) => {
      setAttendees(e.id, list); // show the server's answer at once, then refetch
      void refresh();
      if (method === 'POST') {
        setJustBooked(e.id);
        showToast(`Seat reserved: ${e.title}`, 'ok');
      } else {
        showToast('Your seat is cancelled.');
      }
    },
    onError,
  });
  const busy = seat.isPending ? seat.variables?.e.id ?? null : null;

  const removeEvent = useMutation({
    mutationFn: (e: SeatEvent) => api<void>(`/api/events/${e.id}`, { method: 'DELETE' }),
    onSuccess: (_void, e) => {
      queryClient.setQueryData<HomeData>(['events'], (d) => (d ? { ...d, events: d.events.filter((x) => x.id !== e.id) } : d));
      showToast('Event deleted.');
      void refresh();
    },
    onError,
  });

  const removeAttendee = useMutation({
    mutationFn: ({ e, uid }: { e: SeatEvent; uid: string }) =>
      api<{ attendees: Attendee[] }>(`/api/events/${e.id}/attendees/${encodeURIComponent(uid)}`, { method: 'DELETE' }),
    onSuccess: ({ attendees: list }, { e }) => {
      setAttendees(e.id, list);
      showToast('Attendee removed.');
      void refresh();
    },
    onError,
  });

  /** Dialog save: errors are thrown back to the dialog, which shows them inline. */
  async function saveEvent(values: EventFormValues, current: SeatEvent | null) {
    const saved = current
      ? await api<SeatEvent>(`/api/events/${current.id}`, { method: 'PUT', body: values })
      : await api<SeatEvent>('/api/events', { method: 'POST', body: values });
    // Show the saved event at once; the refetch below confirms it.
    queryClient.setQueryData<HomeData>(['events'], (d) =>
      d ? { ...d, events: [...d.events.filter((x) => x.id !== saved.id), saved] } : d,
    );
    setEditing(undefined);
    showToast(current ? 'Event updated.' : 'Event posted.', 'ok');
    void refresh();
  }

  // ---------- list ----------

  // Upcoming events I hold, for the clash check (the server enforces the same rule).
  const held = events.filter((e) => mine.has(e.id) && !isPast(e, now));
  const isOrganizer = can(me, 'organizer.panel');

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
      admin={{
        canEdit: can(me, 'event.edit', e),
        canDelete: can(me, 'event.delete', e),
        canRemove: can(me, 'attendee.remove', e),
        confirmKey,
        onEdit: () => setEditing(e),
        onDelete: () => confirmed(`del:${e.id}`) && removeEvent.mutate(e),
        onRemove: (uid) => confirmed(`rm:${e.id}:${uid}`) && removeAttendee.mutate({ e, uid }),
      }}
    />
  );

  return (
    <>
      <Intro>
        <StatusBanner events={events} mine={mine} now={now} />
        <Legend />
        <Chips value={filter} onChange={setFilter} />
      </Intro>

      {isOrganizer && orgOpen && (
        <OrganizerPanel role={me.role} events={events} attendees={attendees} now={now} onAdd={() => setEditing(null)} />
      )}

      {error && !(error instanceof SignedOutError) && (
        <div className="note" role="status">
          Events can’t be reached yet. They’ll appear as soon as the connection returns; what you see may be out of date.
        </div>
      )}

      <section className="sessions" id="list" aria-live="polite">
        {!events.length ? (
          <div className="empty">
            {isOrganizer
              ? 'No events yet. Use “Add an event” in Organizer tools to post the first one.'
              : 'Nothing posted yet. Check back soon.'}
          </div>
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

      {isOrganizer && (
        <EventDialog
          role={me.role}
          editing={editing}
          booked={editing ? (attendees[editing.id]?.length ?? 0) : 0}
          onSave={saveEvent}
          onClose={() => setEditing(undefined)}
        />
      )}

      <p className="sr-only" aria-live="polite">{confirmKey ? 'Press again within 4 seconds to confirm.' : ''}</p>
      <Toast toast={toast} />
    </>
  );
}
