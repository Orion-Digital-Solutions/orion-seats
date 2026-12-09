/**
 * Sample events for local development: written to Azurite by scripts/seed-dev.ts
 * and served to the artifact by scripts/screenshots.ts. The app never imports this.
 * Dates are relative to "today" so the relative labels stay meaningful.
 */
import { addDays } from './time';
import type { Attendee, AttendeesByEvent, SeatEvent } from './types';

/** Same identity as the dev login's "Regular user" button (src/lib/dev-login.ts). */
export const SAMPLE_ME = { uid: 'dev-user', name: 'Dev Regular user' };

const NAMES = [
  'Layla Hassan', 'Omar Farouk', 'Nour El-Din', 'Mariam Adel', 'Youssef Kamal', 'Hana Saleh',
  'Karim Mansour', 'Salma Fathy', 'Ahmed Zaki', 'Dina Ragab', 'Tarek Nabil', 'Rana Khalil',
  'Mona Ali', 'Yara Samir', 'Ali Hamdy', 'Farah Galal', 'Hassan Ezz', 'Laila Nasser',
];

function people(eventId: string, count: number, includeMeAt = -1): Attendee[] {
  const base = Date.UTC(2026, 11, 1);
  return Array.from({ length: count }, (_, i) =>
    i === includeMeAt
      ? { ...SAMPLE_ME, at: base + i * 60_000 }
      : { uid: `${eventId}-u${i}`, name: NAMES[(i * 7 + eventId.length) % NAMES.length], at: base + i * 60_000 },
  );
}

const hhmm = (mins: number) => {
  const m = Math.max(0, Math.min(23 * 60 + 59, mins));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** `now` is a wall-clock string ("YYYY-MM-DDTHH:mm") in APP_TIMEZONE. */
export function getSampleData(now: string): { events: SeatEvent[]; attendees: AttendeesByEvent } {
  const today = now.slice(0, 10);
  const nowMins = Number(now.slice(11, 13)) * 60 + Number(now.slice(14, 16));

  const events: SeatEvent[] = [
    {
      id: 'epowerbi', title: 'Power BI for everyday reporting', team: 'ld',
      date: today, start: hhmm(nowMins - 60), end: hhmm(nowMins + 90),
      host: 'Data Platforms team', room: 'Cairo office, Training room 2', capacity: 16, open: true,
      description: 'Hands-on session: build a clean report from an Excel extract, then share it with your team.',
    },
    {
      id: 'epadelcup', title: 'Padel doubles tournament', team: 'impact',
      date: addDays(today, 1), start: '17:00', end: '19:00',
      host: 'Impact Team', room: 'Padel Club, New Cairo', capacity: 24, open: true,
      description: 'All levels welcome. Pairs are drawn on the day; rackets available to borrow.',
    },
    {
      id: 'eprompts', title: 'Writing prompts that actually work', team: 'ld',
      date: addDays(today, 3), start: '10:00', end: '12:00',
      host: 'AI & Automation practice', room: 'Dubai office, Board room', capacity: 12, open: true,
      description: 'Practical patterns for getting reliable answers from AI assistants in client work.',
    },
    {
      id: 'edeserthike', title: 'Sunrise desert hike', team: 'impact',
      date: addDays(today, 5), start: '05:30', end: '09:00',
      host: 'Impact Team', room: 'Wadi Degla', capacity: 10, open: true,
      description: 'An easy 8 km trail with breakfast at the end. Bring water and good shoes.',
    },
    {
      id: 'etownhall', title: 'Town hall: our 2027 priorities', team: 'ld',
      date: addDays(today, 9), start: '14:00', end: '15:30',
      host: 'Leadership team', room: 'Online and Cairo auditorium', capacity: 100, open: true,
      description: 'Where we are heading next year, followed by open questions.',
    },
    {
      id: 'efootball', title: 'Five-a-side football night', team: 'impact',
      date: addDays(today, -6), start: '19:00', end: '21:00',
      host: 'Impact Team', room: 'Sports City pitch 3', capacity: 14, open: true,
      description: 'Friendly mixed teams, followed by dinner nearby.',
    },
  ];

  const attendees: AttendeesByEvent = {
    'epowerbi': people('epowerbi', 9),
    'epadelcup': people('epadelcup', 3),
    'eprompts': people('eprompts', 10, 4),
    'edeserthike': people('edeserthike', 10),
    'etownhall': people('etownhall', 37),
    'efootball': people('efootball', 12),
  };
  return { events, attendees };
}
