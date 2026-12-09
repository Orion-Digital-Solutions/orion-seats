import { requireUser, route } from '@/lib/http';
import { markOnboarded } from '@/lib/users';

export const dynamic = 'force-dynamic';

/** Welcome page dismissed. */
export const POST = route(async () => {
  const user = await requireUser();
  await markOnboarded(user.oid);
  return { onboarded: true };
});
