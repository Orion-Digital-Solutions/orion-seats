import { redirect } from 'next/navigation';
import { AuthError } from 'next-auth';
import { auth, DEV_PROVIDER, signIn } from '@/auth';
import { ENTRA_ID, tenantId } from '@/auth.config';
import { Logo } from '@/components/Logo';
import { DEV_ROLES, devLoginEnabled } from '@/lib/dev-login';
import { getUser } from '@/lib/users';

export const dynamic = 'force-dynamic';

/** Only same-site paths, so the sign-in page can't be used as an open redirect. */
const safePath = (v: unknown) => (typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') ? v : '/');

const ERRORS: Record<string, string> = {
  AccessDenied: 'This app is for Orion accounts only. Sign in with your Orion Microsoft account.',
  Configuration: 'Sign-in isn’t set up correctly. Contact the app owner.',
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  const { callbackUrl, error } = await searchParams;
  const redirectTo = safePath(callbackUrl);
  // Only skip sign-in when the account still exists: a removed user keeps a
  // valid session cookie, and redirecting them would loop with requirePageUser.
  const oid = (await auth())?.user?.oid;
  if (oid && (await getUser(oid))) redirect(redirectTo);

  const entra = !!tenantId();
  const dev = devLoginEnabled();

  async function signInWith(provider: string, choice?: string) {
    'use server';
    try {
      await signIn(provider, choice ? { choice, redirectTo } : { redirectTo });
    } catch (err) {
      if (err instanceof AuthError) redirect(`/signin?error=${encodeURIComponent(err.type)}`);
      throw err; // includes Next's redirect
    }
  }

  async function signInNewWithEmail(form: FormData) {
    'use server';
    await signInWith(DEV_PROVIDER, `new:${String(form.get('email') ?? '')}`);
  }

  return (
    <div className="wrap">
      <header className="top"><Logo /></header>
      <section className="intro signin">
        <h1>Orion Seats<span className="when">What’s happening at Orion</span></h1>
        <p className="meta">Sign in with your Orion Microsoft account to see what’s on and reserve a seat.</p>

        {error && <div className="status closed" role="alert"><div><strong>Couldn’t sign you in</strong><span>{ERRORS[error] ?? 'Something went wrong. Try again.'}</span></div></div>}

        <div className="signin-actions">
          {entra ? (
            <form action={signInWith.bind(null, ENTRA_ID, undefined)}>
              <button type="submit" className="btn">Sign in with Microsoft</button>
            </form>
          ) : (
            <p className="note">Microsoft sign-in isn’t configured on this server yet.</p>
          )}
        </div>

        {dev && (
          <div className="note dev-login">
            <strong>Dev login</strong> (DEV_LOGIN=true, local only)
            <div className="signin-actions">
              {DEV_ROLES.map(({ role, label }) => (
                <form key={role} action={signInWith.bind(null, DEV_PROVIDER, role)}>
                  <button type="submit" className="btn quiet small">{label}</button>
                </form>
              ))}
              <form action={signInWith.bind(null, DEV_PROVIDER, 'new')}>
                <button type="submit" className="btn quiet small">New user (first login)</button>
              </form>
            </div>
            <form action={signInNewWithEmail} className="dev-email">
              <label className="f">
                New user with email (to claim an invite)
                <input name="email" type="email" required autoComplete="off" />
              </label>
              <button type="submit" className="btn quiet small">Sign in as new user</button>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
