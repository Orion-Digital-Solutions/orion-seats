import NextAuth from 'next-auth';
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { authConfig } from './auth.config';

// First gate: signed-out page visits go to /signin, signed-out API calls get 401.
const authGate = NextAuth(authConfig).auth as unknown as (req: NextRequest, ev: NextFetchEvent) => Promise<Response>;

/**
 * Content Security Policy with a per-request nonce. Next.js reads the nonce
 * from the request's CSP header and adds it to its own inline scripts.
 * Styles need 'unsafe-inline' for React style attributes and next/font.
 */
export function buildCsp(nonce: string, dev = process.env.NODE_ENV === 'development'): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "frame-ancestors 'none'",
    "form-action 'self' https://login.microsoftonline.com",
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');
}

export default async function middleware(req: NextRequest, ev: NextFetchEvent): Promise<Response> {
  const res = await authGate(req, ev);
  // A redirect to /signin or a 401: no page renders, return it as is.
  if (res.headers.get('x-middleware-next') !== '1') return res;

  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce);
  const headers = new Headers(req.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', csp);
  const next = NextResponse.next({ request: { headers } });
  next.headers.set('content-security-policy', csp);
  for (const cookie of res.headers.getSetCookie()) next.headers.append('set-cookie', cookie);
  return next;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|ico|jpg|webp)$).*)'],
};
