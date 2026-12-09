/**
 * Attendee CSV for the events a user may manage (plan.md: Organizer panel).
 * Columns follow the artifact's export.
 */
import 'server-only';
import { HttpError } from './errors';
import { getHomeData } from './events';
import { manageableTeams } from './permissions';
import { TEAMS, teamOf } from './teams';
import { sortKey } from './time';
import type { User } from './types';

const HEADER = ['Event', 'Organizer', 'Date', 'Start', 'End', 'Location', 'Host', 'Attendee', 'Booked at'];

/** Quote a cell; neutralise values Excel would run as a formula. */
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export async function buildAttendeesCsv(user: User): Promise<string> {
  const teams = manageableTeams(user);
  if (!teams.length) throw new HttpError(403, 'You can’t download attendee lists');
  const { events, attendees } = await getHomeData(user);
  const rows = [HEADER.map(csvCell).join(',')];
  for (const e of events.filter((x) => teams.includes(teamOf(x))).sort((a, b) => sortKey(a).localeCompare(sortKey(b)))) {
    for (const p of attendees[e.id] ?? []) {
      rows.push(
        [e.title, TEAMS[teamOf(e)], e.date, e.start, e.end, e.room, e.host, p.name || 'Unknown', p.at ? new Date(p.at).toISOString() : '']
          .map(csvCell)
          .join(','),
      );
    }
  }
  // BOM so Excel reads UTF-8 (Arabic names); CRLF as in the artifact.
  return '﻿' + rows.join('\r\n');
}
