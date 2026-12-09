/**
 * Per-user sliding-window rate limits for writes (plan.md Phase 9).
 *
 * In memory, per container instance: with up to 3 replicas the effective
 * limit can be up to 3x. That is enough to stop a script hammering storage;
 * correctness never depends on it (ETag checks do that).
 */
import { HttpError } from './errors';
import { log } from './log';

export const LIMITS = {
  /** reserve, cancel, remove attendee */
  booking: { max: 10, windowMs: 10_000 },
  /** create, edit, delete events; admin account changes */
  write: { max: 30, windowMs: 60_000 },
} as const;
export type Bucket = keyof typeof LIMITS;

const hits = new Map<string, number[]>();
let lastSweep = 0;

export const RATE_LIMIT_MESSAGE = 'You’re going a bit fast. Wait a few seconds and try again.';

/** Throws HttpError 429 (with Retry-After) when the user is over the limit. */
export function rateLimit(oid: string, bucket: Bucket, now = Date.now()): void {
  const { max, windowMs } = LIMITS[bucket];
  const key = `${bucket}:${oid}`;
  const recent = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    const retryAfter = Math.max(1, Math.ceil((recent[0]! + windowMs - now) / 1000));
    log.warn('rate_limited', { oid, bucket });
    throw new HttpError(429, RATE_LIMIT_MESSAGE, { 'Retry-After': String(retryAfter) });
  }
  recent.push(now);
  hits.set(key, recent);
  // Drop idle keys now and then so the map can't grow without bound.
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    for (const [k, ts] of hits) if (!ts.some((t) => t > now - 60_000)) hits.delete(k);
  }
}

/** Tests only. */
export function resetRateLimits(): void {
  hits.clear();
}
