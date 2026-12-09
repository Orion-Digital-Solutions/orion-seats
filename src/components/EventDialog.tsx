'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { can } from '@/lib/permissions';
import type { Role, SeatEvent, Team } from '@/lib/types';

export interface EventFormValues {
  title: string;
  team: Team;
  date: string;
  start: string;
  end: string;
  host: string;
  room: string;
  capacity: number;
  description: string;
  open: boolean;
}

/**
 * The artifact's event dialog (native <dialog>). Members' Organizer is locked to
 * their own team; only the super admin can choose (and move an event).
 */
export function EventDialog({
  role, editing, booked, onSave, onClose,
}: {
  role: Role;
  /** null = add, an event = edit, undefined = closed */
  editing: SeatEvent | null | undefined;
  booked: number;
  onSave: (values: EventFormValues, editing: SeatEvent | null) => Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isOpen = editing !== undefined;
  const lockedTeam: Team | null = role === 'ld' || role === 'impact' ? role : null;
  const canChooseTeam = can({ role }, 'event.changeTeam');

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (isOpen && !d.open) {
      setError(null);
      d.showModal();
    } else if (!isOpen && d.open) d.close();
  }, [isOpen]);

  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const values: EventFormValues = {
      title: String(f.get('title') ?? '').trim(),
      team: (lockedTeam && !canChooseTeam ? (editing?.team ?? lockedTeam) : f.get('team') === 'impact' ? 'impact' : 'ld') as Team,
      date: String(f.get('date') ?? ''),
      start: String(f.get('start') ?? ''),
      end: String(f.get('end') ?? ''),
      host: String(f.get('host') ?? '').trim(),
      room: String(f.get('room') ?? '').trim(),
      capacity: Math.max(1, Math.min(500, parseInt(String(f.get('capacity') ?? ''), 10) || 1)),
      description: String(f.get('description') ?? '').trim(),
      open: f.get('open') === 'on',
    };
    setSaving(true);
    setError(null);
    try {
      await onSave(values, editing ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? (err.issues[0]?.message ?? err.message) : 'That didn’t save. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  const e = editing ?? undefined;
  const teamValue = e?.team ?? lockedTeam ?? 'ld';
  return (
    <dialog ref={ref} id="dlg" aria-labelledby="dlgTitle" onClose={onClose}>
      {isOpen && (
        <form key={e?.id ?? 'new'} onSubmit={submit}>
          <h2 id="dlgTitle">{e ? 'Edit event' : 'Add an event'}</h2>
          <label className="f">Event title<input name="title" required maxLength={100} defaultValue={e?.title ?? ''} /></label>
          <label className="f">
            Organizer
            <select name="team" defaultValue={teamValue} disabled={!canChooseTeam}>
              <option value="ld">L&amp;D (trainings and work events)</option>
              <option value="impact">Impact Team (fun and sport)</option>
            </select>
          </label>
          <div className="grid2">
            <label className="f">Date<input name="date" type="date" required defaultValue={e?.date ?? ''} /></label>
            <label className="f">Starts<input name="start" type="time" required defaultValue={e?.start ?? ''} /></label>
            <label className="f">Ends<input name="end" type="time" required defaultValue={e?.end ?? ''} /></label>
          </div>
          <div className="grid2">
            <label className="f">Host or trainer<input name="host" maxLength={80} defaultValue={e?.host ?? ''} /></label>
            <label className="f">Location<input name="room" maxLength={80} defaultValue={e?.room ?? ''} /></label>
          </div>
          <label className="f">Seats<input name="capacity" type="number" min={1} max={500} required defaultValue={e?.capacity ?? 20} /></label>
          <label className="f">Short description<textarea name="description" maxLength={400} defaultValue={e?.description ?? ''} /></label>
          <label className="check"><input type="checkbox" name="open" defaultChecked={e ? e.open !== false : true} /> Registration open</label>
          {e && booked > 0 && (
            <p className="desc" id="dlgHint">
              {`${booked} people are already booked. Lowering seats below that won’t remove anyone; it only stops new bookings.`}
            </p>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="org-actions">
            <button className="btn" type="submit" disabled={saving}>Save event</button>
            <button className="btn quiet" type="button" onClick={onClose}>Cancel</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
