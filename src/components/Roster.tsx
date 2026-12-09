import type { Attendee } from '@/lib/types';

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

export function Roster({
  people, meId, past, open, onToggle, canRemove, confirmKeyFor, confirmKey, onRemove,
}: {
  people: Attendee[];
  meId: string | null;
  past: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  /** Shown only when can(me, 'attendee.remove', event). */
  canRemove?: boolean;
  confirmKeyFor?: (uid: string) => string;
  confirmKey?: string | null;
  onRemove?: (uid: string) => void;
}) {
  return (
    <details className="roster" open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{`${past ? 'Who went' : 'See who’s going'} (${people.length})`}</summary>
      <ul>
        {people.map((p) => (
          <li key={p.uid}>
            <span className="av" aria-hidden="true">{initials(p.name || 'Someone')}</span>
            <span className="nm">{p.uid === meId ? `${p.name} (you)` : p.name || 'Someone'}</span>
            {canRemove && onRemove && (
              <button type="button" className="linkish" onClick={() => onRemove(p.uid)}>
                {confirmKey && confirmKeyFor?.(p.uid) === confirmKey ? 'Confirm remove' : 'Remove'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
