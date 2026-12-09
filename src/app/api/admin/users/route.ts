import { inviteAccount, listAccounts } from '@/lib/admin';
import { requireUser, route } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export const GET = route(async () => listAccounts(await requireUser()));

export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(user.oid, 'write');
  const body = await req.json().catch(() => null);
  return Response.json(await inviteAccount(user, body), { status: 201 });
});
