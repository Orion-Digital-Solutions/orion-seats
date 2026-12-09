import { removeAttendee } from '@/lib/bookings';
import { requireUser, route } from '@/lib/http';

type Ctx = { params: Promise<{ id: string; uid: string }> };

/** Organizer removes an attendee (team owner or super admin). */
export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id, uid } = await params;
  return { attendees: await removeAttendee(user, id, uid) };
});
