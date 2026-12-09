import { createEvent, getHomeData } from '@/lib/events';
import { requireUser, route } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export const GET = route(async () => getHomeData(await requireUser()));

export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(user.oid, 'write');
  const body = await req.json().catch(() => ({}));
  return Response.json(await createEvent(user, body), { status: 201 });
});
