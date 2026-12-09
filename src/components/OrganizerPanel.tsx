import { manageableTeams } from '@/lib/permissions';
import { teamOf } from '@/lib/teams';
import { isPast } from '@/lib/time';
import type { AttendeesByEvent, Role, SeatEvent } from '@/lib/types';

/** Stats cover only the events this user may manage. */
export function OrganizerPanel({
  role, events, attendees, now, onAdd,
}: { role: Role; events: SeatEvent[]; attendees: AttendeesByEvent; now: string; onAdd: () => void }) {
  const teams = manageableTeams({ role });
  const managed = events.filter((e) => teams.includes(teamOf(e)));
  const ups = managed.filter((e) => !isPast(e, now));
  const cap = ups.reduce((s, e) => s + (Number(e.capacity) || 0), 0);
  const booked = ups.reduce((s, e) => s + (attendees[e.id]?.length ?? 0), 0);
  const anyAttendees = managed.some((e) => (attendees[e.id]?.length ?? 0) > 0);

  return (
    <section className="org" id="orgPanel" aria-labelledby="orgTitle">
      <h2 id="orgTitle">Organizer tools</h2>
      <p className="hint">Only organizers (L&amp;D, Impact Team and super admins) see this panel.</p>
      <div className="org-stats">
        <div><b>{ups.length}</b>upcoming events</div>
        <div><b>{booked}</b>seats booked</div>
        <div><b>{Math.max(0, cap - booked)}</b>seats still open</div>
      </div>
      <div className="org-actions">
        <button type="button" className="btn" onClick={onAdd}>Add an event</button>
        {anyAttendees && (
          <a className="btn quiet" href="/api/export/attendees" download="orion-seats-attendees.csv">
            Download attendee list (CSV)
          </a>
        )}
      </div>
    </section>
  );
}
