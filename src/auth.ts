import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import type { MicrosoftEntraIDProfile } from 'next-auth/providers/microsoft-entra-id';
import { authConfig, ENTRA_ID, tenantId } from './auth.config';
import { devIdentity, devLoginEnabled } from './lib/dev-login';
import { provisionUser } from './lib/users';

export const DEV_PROVIDER = 'dev-login';
const devLogin = devLoginEnabled();
if (devLogin) console.warn('[auth] DEV_LOGIN is enabled: anyone can sign in as any role. Never enable it in Azure.');

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    ...authConfig.providers,
    ...(devLogin
      ? [
          Credentials({
            id: DEV_PROVIDER,
            name: 'Dev login',
            credentials: { choice: {} },
            async authorize(credentials) {
              const id = devIdentity(String(credentials?.choice ?? ''));
              if (!id) throw new CredentialsSignin();
              const user = await provisionUser(id, { forceRole: id.forceRole });
              return { id: user.oid, email: user.email, name: user.name };
            },
          }),
        ]
      : []),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ account, profile }) {
      if (account?.provider !== ENTRA_ID) return true; // dev login provisions in authorize()
      const p = profile as unknown as MicrosoftEntraIDProfile | undefined;
      if (!p?.oid || p.tid !== tenantId()) return false; // second guard: Orion tenant only
      const email = (p.email || p.preferred_username || '').toLowerCase();
      if (!email) return false;
      try {
        await provisionUser({ oid: p.oid, email, name: p.name || email });
        return true;
      } catch (err) {
        console.error('[auth] could not provision user', err);
        return false;
      }
    },
  },
});
