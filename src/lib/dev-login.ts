/**
 * Dev-only sign-in, so all four roles can be tried without Entra.
 * Enabled only when DEV_LOGIN=true AND (not a production build OR using the
 * Azurite emulator). Azure runs a production build with real storage, so it
 * cannot be switched on there by setting one variable by mistake.
 */
import type { Role } from './types';

export function devLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.DEV_LOGIN !== 'true') return false;
  return env.NODE_ENV !== 'production' || env.STORAGE_EMULATOR === 'true';
}

/** Reserved domain (RFC 2606): never a real mailbox. */
const DEV_DOMAIN = 'dev.invalid';

export const DEV_ROLES: { role: Role; label: string }[] = [
  { role: 'super_admin', label: 'Super admin' },
  { role: 'ld', label: 'L&D member' },
  { role: 'impact', label: 'Impact member' },
  { role: 'user', label: 'Regular user' },
];

export function devIdentity(choice: string): { oid: string; email: string; name: string; forceRole?: Role } | null {
  const fixed = DEV_ROLES.find((r) => r.role === choice);
  if (fixed) {
    const slug = fixed.role.replace('_', '-');
    return { oid: `dev-${slug}`, email: `${slug}@${DEV_DOMAIN}`, name: `Dev ${fixed.label}`, forceRole: fixed.role };
  }
  // 'new:<email>': a first login with a chosen address, e.g. to claim an invite in tests.
  if (choice.startsWith('new:')) {
    const email = choice.slice(4).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return null;
    const id = crypto.randomUUID().slice(0, 8);
    return { oid: `dev-new-${id}`, email, name: `New Person ${id}` };
  }
  if (choice === 'new') {
    const id = crypto.randomUUID().slice(0, 8);
    return { oid: `dev-new-${id}`, email: `new-${id}@${DEV_DOMAIN}`, name: `New Person ${id}` };
  }
  return null;
}
