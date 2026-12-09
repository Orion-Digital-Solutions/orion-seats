/**
 * Request guards (CLAUDE.md rule 1). Every route handler:
 *   route(async () => { const user = await requireUser(); can(...) ...; zod.parse(...) })
 * 401 signed out · 403 not allowed (Phase 4) · 400 invalid input · 503 busy.
 */
import 'server-only';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import { auth } from '@/auth';
import { randomUUID } from 'node:crypto';
import { HttpError } from './errors';
import { log } from './log';
import { ConcurrencyError } from './storage';
import type { User } from './types';
import { getUser } from './users';

export { HttpError };

/** The signed-in user with their current role, or HttpError 401. */
export async function requireUser(): Promise<User> {
  const session = await auth();
  const oid = session?.user?.oid;
  if (!oid) throw new HttpError(401, 'Sign in required');
  const user = await getUser(oid);
  if (!user) throw new HttpError(401, 'Your account is not set up. Sign in again.');
  return user;
}

/**
 * For server components: the user, or a redirect to /signin.
 * Until the welcome page is dismissed, every page except /welcome redirects there.
 */
export async function requirePageUser(opts: { allowUnonboarded?: boolean } = {}): Promise<User> {
  let user: User;
  try {
    user = await requireUser();
  } catch (err) {
    if (err instanceof HttpError && err.status === 401) redirect('/signin');
    throw err;
  }
  if (!user.onboarded && !opts.allowUnonboarded) redirect('/welcome');
  return user;
}

/** Wraps a route handler: maps known errors to JSON responses, hides the rest. */
export function route<A extends unknown[]>(handler: (...args: A) => Promise<unknown>) {
  return async (...args: A): Promise<Response> => {
    try {
      const out = await handler(...args);
      return out instanceof Response ? out : Response.json(out);
    } catch (err) {
      if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status, headers: err.headers });
      if (err instanceof ZodError) {
        return Response.json(
          { error: 'Invalid input', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
          { status: 400 },
        );
      }
      if (err instanceof ConcurrencyError) {
        log.warn('concurrency.exhausted', { path: err.message });
        return Response.json({ error: ConcurrencyError.userMessage }, { status: 503 });
      }
      // A short id ties the user-visible error to the log line, without exposing details.
      const requestId = randomUUID().slice(0, 8);
      log.error('route.unhandled', { requestId, error: err instanceof Error ? err.message : String(err) });
      return Response.json({ error: 'Something went wrong', requestId }, { status: 500 });
    }
  };
}
