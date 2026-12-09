import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import type { MicrosoftEntraIDProfile } from 'next-auth/providers/microsoft-entra-id';
import { authConfig, ENTRA_ID } from './auth.config';
import { devIdentity, devLoginEnabled } from './lib/dev-login';
import { log } from './lib/log';
import { entraSignIn } from './lib/entra-signin';
import { provisionUser } from './lib/users';

export const DEV_PROVIDER = 'dev-login';
const devLogin = devLoginEnabled();
if (devLogin) log.warn('auth.dev_login_enabled', { note: 'Anyone can sign in as any role. Never enable it in Azure.' });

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
      return entraSignIn(profile as unknown as MicrosoftEntraIDProfile | undefined);
    },
  },
});
