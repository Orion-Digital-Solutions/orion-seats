/** Blob paths (CLAUDE.md: Blob data model). */
export const eventPath = (id: string) => `events/${id}.json`;
export const bookingsPath = (eventId: string) => `bookings/${eventId}.json`;
export const reservationsPath = (uid: string) => `reservations/${uid}.json`;

export const EVENT_ID_RE = /^e[a-z0-9]{6,32}$/;
export const UID_RE = /^[A-Za-z0-9._-]{1,64}$/;
