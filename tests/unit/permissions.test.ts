import { describe, expect, it } from 'vitest';
import { can, manageableTeams, type Action } from '@/lib/permissions';
import type { Role, Team } from '@/lib/types';

/**
 * The CLAUDE.md permission table, cell by cell.
 * 'all' = allowed for any event; 'own' = only for events of the role's own team; false = never.
 */
type Cell = 'all' | 'own' | false;
const TABLE: Record<string, { action: Action; scoped: boolean; cells: Record<Role, Cell> }> = {
  'View events and rosters':       { action: 'view',            scoped: false, cells: { user: 'all', ld: 'all', impact: 'all', super_admin: 'all' } },
  'Reserve and cancel own seat':   { action: 'book',            scoped: false, cells: { user: 'all', ld: 'all', impact: 'all', super_admin: 'all' } },
  'Create event':                  { action: 'event.create',    scoped: true,  cells: { user: false, ld: 'own', impact: 'own', super_admin: 'all' } },
  'Edit event':                    { action: 'event.edit',      scoped: true,  cells: { user: false, ld: 'own', impact: 'own', super_admin: 'all' } },
  'Delete event':                  { action: 'event.delete',    scoped: true,  cells: { user: false, ld: 'own', impact: 'own', super_admin: 'all' } },
  'Remove an attendee':            { action: 'attendee.remove', scoped: true,  cells: { user: false, ld: 'own', impact: 'own', super_admin: 'all' } },
  'Download attendee CSV':         { action: 'export',          scoped: true,  cells: { user: false, ld: 'own', impact: 'own', super_admin: 'all' } },
  'See Organizer tools panel':     { action: 'organizer.panel', scoped: false, cells: { user: false, ld: 'all', impact: 'all', super_admin: 'all' } },
  'Create accounts, assign roles': { action: 'users.manage',    scoped: false, cells: { user: false, ld: false, impact: false, super_admin: 'all' } },
  'Change an event’s team':        { action: 'event.changeTeam', scoped: false, cells: { user: false, ld: false, impact: false, super_admin: 'all' } },
};

const ROLES: Role[] = ['user', 'ld', 'impact', 'super_admin'];
const TEAMS: Team[] = ['ld', 'impact'];

const cases = Object.entries(TABLE).flatMap(([row, { action, scoped, cells }]) =>
  ROLES.flatMap((role) =>
    (scoped ? TEAMS : [undefined]).map((team) => {
      const cell = cells[role];
      const expected = cell === 'all' || (cell === 'own' && team === role);
      return { row, action, role, team, expected };
    }),
  ),
);

describe('can(): every cell of the permission table', () => {
  it.each(cases)('$row · $role · team=$team → $expected', ({ action, role, team, expected }) => {
    expect(can({ role }, action, team ? { team } : undefined)).toBe(expected);
  });
});

describe('can(): edge cases', () => {
  it('denies team-scoped actions without an event, even for super admin', () => {
    for (const role of ROLES) {
      for (const action of ['event.create', 'event.edit', 'event.delete', 'attendee.remove', 'export'] as Action[]) {
        expect(can({ role }, action)).toBe(false);
      }
    }
  });

  it('denies everything without a user', () => {
    expect(can(null, 'view')).toBe(false);
    expect(can(undefined, 'book')).toBe(false);
  });

  it('denies an unknown role', () => {
    expect(can({ role: 'guest' as Role }, 'organizer.panel')).toBe(false);
    expect(can({ role: 'guest' as Role }, 'event.edit', { team: 'ld' })).toBe(false);
  });
});

describe('manageableTeams', () => {
  it.each([
    ['user', []],
    ['ld', ['ld']],
    ['impact', ['impact']],
    ['super_admin', ['ld', 'impact']],
  ] as [Role, Team[]][])('%s → %o', (role, teams) => {
    expect(manageableTeams({ role })).toEqual(teams);
  });
});
