import type { Team } from '@/lib/types';

/** The artifact's two cover icons (graduation cap, lightning bolt). */
export function TeamIcon({ team }: { team: Team }) {
  return team === 'impact' ? (
    <svg viewBox="0 0 24 24"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></svg>
  ) : (
    <svg viewBox="0 0 24 24">
      <path d="M2 10l10-5 10 5-10 5z" />
      <path d="M6 12v5c3 3 9 3 12 0v-5" />
      <path d="M22 10v6" />
    </svg>
  );
}
