import { Header } from '@/components/Header';
import { HomeClient } from '@/components/HomeClient';
import { OrganizerProvider, OrganizerToggle } from '@/components/Organizer';
import { getHomeData } from '@/lib/events';
import { requirePageUser } from '@/lib/http';
import { can } from '@/lib/permissions';

// Depends on the signed-in user and the current time, so render per request.
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const user = await requirePageUser();
  const initialData = await getHomeData(user);
  return (
    <OrganizerProvider>
      <div className="wrap">
        <Header
          userName={user.name}
          actions={can(user, 'organizer.panel') ? <OrganizerToggle /> : null}
          adminLink={can(user, 'users.manage')}
        />
        <HomeClient initialData={initialData} />
      </div>
    </OrganizerProvider>
  );
}
