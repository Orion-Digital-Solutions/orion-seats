import type { ReactNode } from 'react';
import Link from 'next/link';
import { signOut } from '@/auth';
import { Logo } from './Logo';

/** `actions` holds page buttons (Organizer tools, Back to events); `adminLink` for the super admin. */
export function Header({
  userName, actions, adminLink,
}: { userName?: string; actions?: ReactNode; adminLink?: boolean }) {
  return (
    <header className="top">
      <Logo />
      {userName && (
        <div className="user-menu">
          {actions}
          {adminLink && <Link className="btn quiet small" href="/admin/users">Admin</Link>}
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
