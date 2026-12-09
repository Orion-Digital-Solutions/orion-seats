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
