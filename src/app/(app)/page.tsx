import { Header } from '@/components/Header';
import { HomeClient } from '@/components/HomeClient';
import { getHomeData } from '@/lib/events';
import { requirePageUser } from '@/lib/http';

// Depends on the signed-in user and the current time, so render per request.
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const user = await requirePageUser();
  const initialData = await getHomeData(user);
  return (
    <div className="wrap">
      <Header userName={user.name} />
      <HomeClient initialData={initialData} />
    </div>
  );
}
