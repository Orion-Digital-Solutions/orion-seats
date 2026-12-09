/**
 * Time helpers ported from the artifact script (startOf, endOf, isPast, isNow,
 * fmtDate, relLabel, sortKey).
 *
 * Event dates and times are wall-clock values in APP_TIMEZONE (Africa/Cairo).
 * Instead of converting events to instants, "now" is converted to the same
 * wall-clock form ("YYYY-MM-DDTHH:mm") and compared as strings, so results
 * are identical on server and client and daylight saving is handled by Intl.
 */
import type { SeatEvent } from './types';

export const DEFAULT_TIMEZONE = 'Africa/Cairo';

/** Wall-clock "YYYY-MM-DDTHH:mm" for an instant in a time zone. */
export function wallClock(instant: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

type Timed = Pick<SeatEvent, 'date' | 'start' | 'end'>;

export const startOf = (e: Timed): string => `${e.date}T${e.start || '00:00'}`;
export const endOf = (e: Timed): string => `${e.date}T${e.end || e.start || '23:59'}`;

/** `now` is a wall-clock string from wallClock(). */
export const isPast = (e: Timed, now: string): boolean => endOf(e) < now;
export const isNow = (e: Timed, now: string): boolean => startOf(e) <= now && now <= endOf(e);

export const sortKey = (e: Timed): string => (e.date ? startOf(e) : '9999');

const dayNumber = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

const DATE_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
});

/** "Wed 9 Dec 2026 · 10:00–12:00", as in the artifact. */
export function fmtDate(e: Timed): string {
  if (!e.date) return 'Date to be announced';
  const [y, m, d] = e.date.split('-').map(Number);
  const day = DATE_FMT.format(new Date(Date.UTC(y, m - 1, d)));
  return e.start ? `${day} · ${e.start}${e.end ? '–' + e.end : ''}` : day;
}

/** [label, extra class] or null, matching the artifact's relLabel. */
export function relLabel(e: Timed, now: string): [string, string] | null {
  if (!e.date) return null;
  if (isNow(e, now)) return ['Happening now', 'now'];
  if (isPast(e, now)) return ['Ended', ''];
  const days = dayNumber(e.date) - dayNumber(now.slice(0, 10));
  if (days === 0) return ['Today', ''];
  if (days === 1) return ['Tomorrow', ''];
  if (days < 7) return [`In ${days} days`, ''];
  if (days < 14) return ['Next week', ''];
  return null;
}

/** Add days to a YYYY-MM-DD date. */
export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
