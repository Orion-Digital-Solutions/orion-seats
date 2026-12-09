import type { ReactNode } from 'react';
import { signOut } from '@/auth';
import { Logo } from './Logo';

/** `actions` holds the Organizer tools button when the user may see it. */
export function Header({ userName, actions }: { userName?: string; actions?: ReactNode }) {
  return (
    <header className="top">
      <Logo />
      {userName && (
        <div className="user-menu">
          {actions}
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
