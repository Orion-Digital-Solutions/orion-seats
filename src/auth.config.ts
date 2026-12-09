/**
 * Edge-safe Auth.js config, shared by middleware and src/auth.ts.
 * No storage access here: middleware runs before route handlers and only
 * checks that a session cookie exists. Real checks are requireUser() + can().
 */
import type { NextAuthConfig } from 'next-auth';
import MicrosoftEntraID, { type MicrosoftEntraIDProfile } from 'next-auth/providers/microsoft-entra-id';

export const ENTRA_ID = 'microsoft-entra-id';
export const tenantId = () => process.env.AUTH_MICROSOFT_ENTRA_ID_TENANT_ID || '';

/** Entra is registered only with a tenant id: without one it would accept any tenant. */
const providers: NextAuthConfig['providers'] = tenantId()
  ? [
      MicrosoftEntraID({
        issuer: `https://login.microsoftonline.com/${tenantId()}/v2.0`,
        // Keep the session small: use the stable object id, skip the Graph photo the default fetches.
        profile: (p: MicrosoftEntraIDProfile) => ({
          id: p.oid,
          name: p.name,
          email: (p.email || p.preferred_username || '').toLowerCase(),
        }),
      }),
    ]
  : [];

const isPublicPath = (path: string) =>
  path === '/signin' || path.startsWith('/api/auth/') || path === '/api/health';

export const authConfig = {
  providers,
  pages: { signIn: '/signin', error: '/signin' },
  session: { strategy: 'jwt', maxAge: 12 * 60 * 60 },
  callbacks: {
    authorized({ auth, request }) {
      const path = request.nextUrl.pathname;
      if (auth?.user || isPublicPath(path)) return true;
      if (path.startsWith('/api/')) return Response.json({ error: 'Sign in required' }, { status: 401 });
      return false; // redirect to /signin with callbackUrl
    },
    jwt({ token, user }) {
      if (user?.id) {
        token.oid = user.id;
        token.email = user.email ?? token.email;
      }
      return token;
    },
    session({ session, token }) {
      session.user = { ...session.user, oid: String(token.oid ?? ''), email: String(token.email ?? '') };
      return session;
    },
  },
} satisfies NextAuthConfig;
