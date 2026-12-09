import { bookSeat, cancelSeat } from '@/lib/bookings';
import { requireUser, route } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

type Ctx = { params: Promise<{ id: string }> };

/** Reserve my seat. 409 when ended, closed, full, already booked or clashing. */
export const POST = route(async (_req: Request, { params }: Ctx) => {
  const user = await requireUser();
  rateLimit(user.oid, 'booking');
  return { attendees: await bookSeat(user, (await params).id) };
});

/** Cancel my seat. */
export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await requireUser();
  rateLimit(user.oid, 'booking');
  return { attendees: await cancelSeat(user, (await params).id) };
});
