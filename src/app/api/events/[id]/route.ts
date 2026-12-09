import { deleteEvent, updateEvent } from '@/lib/events';
import { requireUser, route } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

type Ctx = { params: Promise<{ id: string }> };

export const PUT = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  rateLimit(user.oid, 'write');
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  return updateEvent(user, id, body);
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await requireUser();
  rateLimit(user.oid, 'write');
  const { id } = await params;
  await deleteEvent(user, id);
  return new Response(null, { status: 204 });
});
