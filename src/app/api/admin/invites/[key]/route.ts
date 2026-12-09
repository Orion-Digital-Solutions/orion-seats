import { cancelInvite } from '@/lib/admin';
import { requireUser, route } from '@/lib/http';

export const dynamic = 'force-dynamic';

export const DELETE = route(async (_req: Request, { params }: { params: Promise<{ key: string }> }) => {
  const user = await requireUser();
  await cancelInvite(user, (await params).key);
  return new Response(null, { status: 204 });
});
