/**
 * Second guard for Microsoft sign-in (the issuer already pins the tenant):
 * only accounts from the configured tenant get in, and they are provisioned
 * on first login. Kept out of auth.ts so it can be unit tested.
 */
import 'server-only';
import { log } from './log';
import { provisionUser } from './users';

export interface EntraProfileLike {
  oid?: string;
  tid?: string;
  email?: string | null;
  preferred_username?: string | null;
  name?: string | null;
}

export async function entraSignIn(
  p: EntraProfileLike | undefined,
  tenant: string = process.env.AUTH_MICROSOFT_ENTRA_ID_TENANT_ID || '',
): Promise<boolean> {
  if (!tenant || !p?.oid || !p.tid || p.tid !== tenant) {
    log.warn('auth.tenant_refused', { oid: p?.oid, tid: p?.tid });
    return false;
  }
  const email = (p.email || p.preferred_username || '').toLowerCase();
  if (!email) return false;
  try {
    await provisionUser({ oid: p.oid, email, name: p.name || email });
    return true;
  } catch (err) {
    log.error('auth.provision_failed', { oid: p.oid, error: err });
    return false;
  }
}
