/**
 * Overlap rule (plan.md: No overlapping bookings): same date, and each event
 * starts before the other ends. Back-to-back events do not overlap.
 * Times are "HH:mm", so string comparison is time comparison.
 */
export interface Slot {
  date: string;
  start: string;
  end: string;
}

export const overlaps = (a: Slot, b: Slot): boolean => a.date === b.date && a.start < b.end && b.start < a.end;

/** The first held slot that clashes with `event` (ignoring the event itself). */
export function findClash<T extends Slot & { id?: string; eventId?: string }>(
  event: Slot & { id: string },
  held: T[],
): T | undefined {
  return held.find((h) => (h.id ?? h.eventId) !== event.id && overlaps(event, h));
}
