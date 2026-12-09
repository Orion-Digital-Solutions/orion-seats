import { spectrum } from '@/lib/spectrum';

/** One dot per seat up to 80 seats, a progress bar above that. Your seat is the jade dot. */
export function SeatDots({ taken, cap, youIdx }: { taken: number; cap: number; youIdx: number }) {
  const col = spectrum(cap ? taken / cap : 0);
  const label = `${taken} of ${cap} seats taken`;
  if (cap > 80) {
    return (
      <div className="bar" role="img" aria-label={label}>
        <i style={{ background: col, width: `${Math.min(100, cap ? (taken / cap) * 100 : 0)}%` }} />
      </div>
    );
  }
  return (
    <div className="seats" role="img" aria-label={label}>
      {Array.from({ length: Math.max(cap, taken) }, (_, i) => {
        const isTaken = i < taken;
        const isYou = i === youIdx;
        return (
          <span
            key={i}
            className={'seat' + (isTaken ? ' taken' : '') + (isYou ? ' you' : '')}
            style={isTaken && !isYou ? { backgroundColor: col, borderColor: col } : undefined}
          />
        );
      })}
    </div>
  );
}
