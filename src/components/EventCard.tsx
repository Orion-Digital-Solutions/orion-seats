import { btnInk, hueFor } from '@/lib/spectrum';
import { TEAMS, TEAM_SUB, teamOf } from '@/lib/teams';
import { fmtDate, isPast, relLabel } from '@/lib/time';
import type { Attendee, SeatEvent } from '@/lib/types';
import { Roster } from './Roster';
import { SeatDots } from './SeatDots';
import { TeamIcon } from './TeamIcon';

export interface EventCardProps {
  event: SeatEvent;
  people: Attendee[];
  meId: string | null;
  now: string;
  busy: string | null;
  justBooked: boolean;
  rosterOpen: boolean;
  /** Title of an event you hold that overlaps this one: Reserve is disabled. */
  clash?: string;
  onRosterToggle: (open: boolean) => void;
  onReserve: () => void;
  onCancel: () => void;
  /** Organizer actions, each shown only when can() allows it for this event. */
  admin?: {
    canEdit: boolean;
    canDelete: boolean;
    canRemove: boolean;
    confirmKey: string | null;
    onEdit: () => void;
    onDelete: () => void;
    onRemove: (uid: string) => void;
  };
}

/** Port of the artifact's card(): cover, when-line, title, facts, seats, foot, roster. */
export function EventCard({
  event: e, people, meId, now, busy, justBooked, rosterOpen, clash, onRosterToggle, onReserve, onCancel, admin,
}: EventCardProps) {
  const team = teamOf(e);
  const cap = Math.max(0, Number(e.capacity) || 0);
  const taken = people.length;
  const left = Math.max(0, cap - taken);
  const youIdx = meId ? people.findIndex((p) => p.uid === meId) : -1;
  const isMine = youIdx >= 0;
  const past = isPast(e, now);
  const regOpen = e.open !== false && !past;
  const rel = relLabel(e, now);
  const hue = hueFor(taken, cap);
  const isBusy = busy === e.id;

  const cls = ['session', `team-${team}`, isMine && 'mine', past && 'past', justBooked && 'just', cap && left === 0 && 'full']
    .filter(Boolean).join(' ');

  return (
    <article className={cls}>
      <div className="cover">
        <span className="cover-icon" aria-hidden="true"><TeamIcon team={team} /></span>
        <div className="cover-txt">
          <b>{TEAMS[team]}</b>
          <span>{TEAM_SUB[team]}</span>
        </div>
        {isMine && <span className="cover-mine">Your seat</span>}
      </div>

      <div className="when-line">
        <span>{fmtDate(e)}</span>
        {rel && <span className={'rel ' + rel[1]}>{rel[0]}</span>}
      </div>
      <h2>{e.title || 'Untitled event'}</h2>
      <div className="facts">
        {e.host && <span>{`Hosted by ${e.host}`}</span>}
        {e.room && <span>{e.room}</span>}
        <span>{`${cap} seats`}</span>
      </div>
      {e.description && <p className="desc">{e.description}</p>}

      <SeatDots taken={taken} cap={cap} youIdx={youIdx} />

      <div className="foot">
        <span className="left" style={{ color: past ? 'var(--muted)' : `hsl(${hue} 72% var(--spec-l))` }}>
          {past ? `${taken} attended` : left === 0 ? 'Full' : `${left} of ${cap} seats left`}
        </span>
        {past ? null : isMine ? (
          <button type="button" className="btn quiet" disabled={!!busy || !regOpen} onClick={onCancel}>
            {isBusy ? 'Cancelling…' : 'Cancel my seat'}
          </button>
        ) : !regOpen ? (
          <span className="closed-note">Registration closed</span>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={left === 0 || !!busy || !!clash}
            onClick={onReserve}
            style={{ background: `hsl(${hue} 72% 44%)`, color: btnInk(hue) }}
          >
            {isBusy ? 'Reserving…' : left === 0 ? 'Full' : 'Reserve a seat'}
          </button>
        )}
      </div>
      {clash && !past && !isMine && regOpen && left > 0 && (
        <p className="closed-note clash">{`Clashes with ${clash}`}</p>
      )}

      {people.length > 0 && (
        <Roster
          people={people}
          meId={meId}
          past={past}
          open={rosterOpen}
          onToggle={onRosterToggle}
          canRemove={admin?.canRemove}
          confirmKey={admin?.confirmKey}
          confirmKeyFor={(uid) => `rm:${e.id}:${uid}`}
          onRemove={admin?.onRemove}
        />
      )}

      {admin && (admin.canEdit || admin.canDelete) && (
        <div className="admin-row">
          {admin.canEdit && <button type="button" className="btn quiet small" onClick={admin.onEdit}>Edit</button>}
          {admin.canDelete && (
            <button type="button" className="btn danger small" onClick={admin.onDelete}>
              {admin.confirmKey === `del:${e.id}` ? 'Confirm delete' : 'Delete'}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
