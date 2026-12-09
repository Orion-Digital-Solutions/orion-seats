import { changeRole, removeUser } from '@/lib/admin';
import { requireUser, route } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ oid: string }> };

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  rateLimit(user.oid, 'write');
  const { oid } = await params;
  const body = await req.json().catch(() => null);
  return changeRole(user, oid, body);
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await requireUser();
  rateLimit(user.oid, 'write');
  const { oid } = await params;
  await removeUser(user, oid);
  return new Response(null, { status: 204 });
});
