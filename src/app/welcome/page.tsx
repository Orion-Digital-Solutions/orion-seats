import { redirect } from 'next/navigation';
import { Header } from '@/components/Header';
import { WelcomeClient } from '@/components/WelcomeClient';
import { requirePageUser } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** First-use page: shown while onboarded is false, then never again. */
export default async function WelcomePage() {
  const user = await requirePageUser({ allowUnonboarded: true });
  if (user.onboarded) redirect('/');
  const firstName = (user.name || '').trim().split(/\s+/)[0] || 'there';
  return (
    <div className="wrap">
      <Header userName={user.name} />
      <WelcomeClient firstName={firstName} />
    </div>
  );
}
