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
  /** Set on stored events (absent only in old sample data). */
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** One entry of bookings/{eventId}.json, in booking order. */
export interface Attendee {
  uid: string;
  name: string;
  /** booking time, epoch ms */
  at: number;
}

export type AttendeesByEvent = Record<string, Attendee[]>;

export type Role = 'super_admin' | 'ld' | 'impact' | 'user';
export const ROLES: readonly Role[] = ['super_admin', 'ld', 'impact', 'user'];

/** Mirrors users/{oid}.json. */
export interface User {
  oid: string;
  email: string;
  name: string;
  role: Role;
  onboarded: boolean;
  /** ISO timestamps */
  createdAt: string;
  lastLoginAt: string;
}

/** Mirrors invites/{sha256(email)}.json. */
export interface Invite {
  email: string;
  role: Role;
  createdBy: string;
  createdAt: string;
}

/** GET /api/events and the home page's first render. */
export interface HomeData {
  events: SeatEvent[];
  attendees: AttendeesByEvent;
  me: { oid: string; name: string; role: Role };
  /** Wall-clock "YYYY-MM-DDTHH:mm" in timeZone */
  now: string;
  timeZone: string;
}
