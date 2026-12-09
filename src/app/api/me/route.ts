import { requireUser, route } from '@/lib/http';

export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  const { oid, email, name, role, onboarded } = await requireUser();
  return { oid, email, name, role, onboarded };
});
