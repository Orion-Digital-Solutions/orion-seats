/** Zod schemas shared by server and client (CLAUDE.md: Stack). */
import { z } from 'zod';
import { ROLES, type Invite, type User } from './types';

export const RoleSchema = z.enum(ROLES as [string, ...string[]]) as z.ZodType<User['role']>;

export const UserSchema: z.ZodType<User> = z.object({
  oid: z.string().min(1),
  email: z.string(),
  name: z.string(),
  role: RoleSchema,
  onboarded: z.boolean(),
  createdAt: z.string(),
  lastLoginAt: z.string(),
});

export const InviteSchema: z.ZodType<Invite> = z.object({
  email: z.string(),
  role: RoleSchema,
  createdBy: z.string(),
  createdAt: z.string(),
});

// ---------- events ----------

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isRealDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

export const TeamSchema = z.enum(['ld', 'impact']);

/** What the event form sends (create and edit). Limits match the artifact's form. */
export const EventInputSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(100),
    team: TeamSchema,
    date: z.string().refine(isRealDate, 'Use a real date (YYYY-MM-DD)'),
    start: z.string().regex(TIME, 'Use HH:mm'),
    end: z.string({ error: 'End time is required' }).regex(TIME, 'End time is required (HH:mm)'),
    host: z.string().trim().max(80).default(''),
    room: z.string().trim().max(80).default(''),
    capacity: z.number().int().min(1).max(500),
    description: z.string().trim().max(400).default(''),
    open: z.boolean().default(true),
  })
  .refine((e) => e.end > e.start, { path: ['end'], message: 'End time must be after the start' });

export type EventInput = z.infer<typeof EventInputSchema>;

export const EventRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  team: TeamSchema,
  date: z.string(),
  start: z.string(),
  end: z.string(),
  host: z.string().optional(),
  room: z.string().optional(),
  capacity: z.number(),
  description: z.string().optional(),
  open: z.boolean(),
  createdBy: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export const AttendeeSchema = z.object({ uid: z.string(), name: z.string(), at: z.number() });
export const BookingsSchema = z.object({ attendees: z.array(AttendeeSchema) });

export const ReservationItemSchema = z.object({ eventId: z.string(), date: z.string(), start: z.string(), end: z.string() });
export const ReservationsSchema = z.object({ items: z.array(ReservationItemSchema) });
export type ReservationItem = z.infer<typeof ReservationItemSchema>;
