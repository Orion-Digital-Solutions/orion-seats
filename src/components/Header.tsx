import { signOut } from '@/auth';
import { Logo } from './Logo';

/** Organizer tools button arrives with permissions (Phase 6). */
export function Header({ userName }: { userName?: string }) {
  return (
    <header className="top">
      <Logo />
      {userName && (
        <div className="user-menu">
          <span className="user-name">{userName}</span>
          <form
            action={async () => {
              'use server';
              await signOut({ redirectTo: '/signin' });
            }}
          >
            <button type="submit" className="btn quiet small">Sign out</button>
          </form>
        </div>
      )}
    </header>
  );
}
