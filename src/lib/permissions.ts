/**
 * The one permission function (CLAUDE.md rule 1). Pure and browser-safe:
 * the server enforces with it; the UI calls it only to decide what to show.
 */
import type { Role, Team } from './types';

export type Action =
  | 'view'
  | 'book'
  | 'event.create'
  | 'event.edit'
  | 'event.delete'
  | 'attendee.remove'
  | 'export'
  | 'organizer.panel'
  | 'event.changeTeam'
  | 'users.manage';

/** Actions scoped to one event's team: need `event` (for create, the requested team). */
const TEAM_SCOPED: ReadonlySet<Action> = new Set(['event.create', 'event.edit', 'event.delete', 'attendee.remove', 'export']);

export function can(user: { role: Role } | null | undefined, action: Action, event?: { team: Team }): boolean {
  if (!user) return false;
  const { role } = user;
  switch (action) {
    case 'view':
    case 'book':
      return true;
    case 'organizer.panel':
      return role === 'super_admin' || role === 'ld' || role === 'impact';
    case 'event.changeTeam':
    case 'users.manage':
      return role === 'super_admin';
    default:
      if (!TEAM_SCOPED.has(action) || !event) return false;
      return role === 'super_admin' || role === event.team;
  }
}

/** Teams whose events the user may manage (Organizer stats, CSV export). */
export function manageableTeams(user: { role: Role } | null | undefined): Team[] {
  if (!user) return [];
  if (user.role === 'super_admin') return ['ld', 'impact'];
  if (user.role === 'ld' || user.role === 'impact') return [user.role];
  return [];
}
