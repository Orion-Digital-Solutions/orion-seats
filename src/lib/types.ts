export type Team = 'ld' | 'impact';

/** Mirrors events/{id}.json (see CLAUDE.md, Blob data model). */
export interface SeatEvent {
  id: string;
  title: string;
  team: Team;
  /** YYYY-MM-DD, wall-clock date in APP_TIMEZONE */
  date: string;
  /** HH:mm, wall-clock time in APP_TIMEZONE */
  start: string;
  /** HH:mm, required (plan.md: needed for the overlap check) */
  end: string;
  host?: string;
  room?: string;
  capacity: number;
  description?: string;
  open: boolean;
}

/** One entry of bookings/{eventId}.json, in booking order. */
export interface Attendee {
  uid: string;
  name: string;
  /** booking time, epoch ms */
  at: number;
}

export type AttendeesByEvent = Record<string, Attendee[]>;
