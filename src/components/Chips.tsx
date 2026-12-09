import type { CSSProperties } from 'react';

export type Filter = 'all' | 'ld' | 'impact' | 'mine';

const CHIPS: { f: Filter; label: string; dot?: string }[] = [
  { f: 'all', label: 'All events' },
  { f: 'ld', label: 'L&D', dot: 'var(--team-ld)' },
  { f: 'impact', label: 'Impact Team', dot: 'var(--team-impact)' },
  { f: 'mine', label: 'My seats' },
];

export function Chips({ value, onChange }: { value: Filter; onChange: (f: Filter) => void }) {
  return (
    <div className="chips" role="group" aria-label="Filter events">
      {CHIPS.map(({ f, label, dot }) => (
        <button
          key={f}
          type="button"
          className="chip"
          aria-pressed={value === f}
          style={dot ? ({ '--dot': dot } as CSSProperties) : undefined}
          onClick={() => onChange(f)}
        >
          {dot && <i />}
          {label}
        </button>
      ))}
    </div>
  );
}
