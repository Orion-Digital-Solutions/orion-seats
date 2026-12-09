import { log } from '@/lib/log';
import { pingStorage } from '@/lib/storage';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store' };

/**
 * Liveness/readiness probe for Container Apps and the deploy workflow.
 * Public (see isPublicPath); reveals nothing beyond up or down.
 */
export async function GET(): Promise<Response> {
  try {
    await pingStorage();
    return Response.json({ status: 'ok' }, { headers });
  } catch (err) {
    log.error('health.storage_unreachable', { error: err });
    return Response.json({ status: 'unavailable' }, { status: 503, headers });
  }
}
