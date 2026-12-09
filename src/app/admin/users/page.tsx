import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminUsers } from '@/components/AdminUsers';
import { Header } from '@/components/Header';
import { QueryProvider } from '@/components/QueryProvider';
import { listAccounts } from '@/lib/admin';
import { requirePageUser } from '@/lib/http';
import { can } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

/** Super admin only; anyone else gets a 404 so the page isn't advertised. */
export default async function AdminUsersPage() {
  const user = await requirePageUser();
  if (!can(user, 'users.manage')) notFound();
  const initialData = await listAccounts(user);
  return (
    <QueryProvider>
      <div className="wrap">
        <Header userName={user.name} actions={<Link className="btn quiet small" href="/">Back to events</Link>} />
        <AdminUsers initialData={initialData} meId={user.oid} />
      </div>
    </QueryProvider>
  );
}
