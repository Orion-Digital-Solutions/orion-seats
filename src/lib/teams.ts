import type { Team } from './types';

export const TEAMS: Record<Team, string> = { ld: 'L&D', impact: 'Impact Team' };
export const TEAM_SUB: Record<Team, string> = { ld: 'Learning and development', impact: 'Fun and sport' };
export const teamOf = (e: { team?: string } | null | undefined): Team =>
  e && e.team === 'impact' ? 'impact' : 'ld';
