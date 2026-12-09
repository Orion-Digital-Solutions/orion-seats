import { afterEach, describe, expect, it, vi } from 'vitest';
import { format, log } from '@/lib/log';
import { LIMITS, rateLimit, RATE_LIMIT_MESSAGE, resetRateLimits } from '@/lib/rate-limit';

describe('log', () => {
  it('writes one JSON object with time, level, msg and fields', () => {
    const o = JSON.parse(format('info', 'booking.reserved', { oid: 'u1', eventId: 'e1' }));
    expect(o).toMatchObject({ level: 'info', msg: 'booking.reserved', oid: 'u1', eventId: 'e1' });
    expect(new Date(o.time).toString()).not.toBe('Invalid Date');
  });

  it('redacts anything that looks like an email, also inside errors and nested values', () => {
    const line = format('error', 'x', { a: 'contact someone@x.test now', err: new Error('bad user b.c@y.test'), deep: { list: ['z@q.test'] } });
    expect(line).not.toMatch(/@/);
    expect(JSON.parse(line)).toMatchObject({ a: 'contact [email] now', err: 'bad user [email]', deep: { list: ['[email]'] } });
  });

  it('sends errors to stderr and info to stdout', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    log.info('a');
    log.error('b');
    expect(out).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalledTimes(1);
    out.mockRestore();
    err.mockRestore();
  });
});

describe('rateLimit', () => {
  afterEach(() => resetRateLimits());

  it('allows up to the limit in the window, then 429 with Retry-After', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = 1_000_000;
    for (let i = 0; i < LIMITS.booking.max; i++) rateLimit('u1', 'booking', t + i);
    let err: unknown;
    try { rateLimit('u1', 'booking', t + 50); } catch (e) { err = e; }
    expect(err).toMatchObject({ status: 429, message: RATE_LIMIT_MESSAGE });
    expect(Number((err as { headers: Record<string, string> }).headers['Retry-After'])).toBeGreaterThanOrEqual(1);
    warn.mockRestore();
  });

  it('is per user and per bucket, and frees up after the window', () => {
    const t = 2_000_000;
    for (let i = 0; i < LIMITS.booking.max; i++) rateLimit('u1', 'booking', t);
    expect(() => rateLimit('u2', 'booking', t)).not.toThrow();
    expect(() => rateLimit('u1', 'write', t)).not.toThrow();
    expect(() => rateLimit('u1', 'booking', t + LIMITS.booking.windowMs + 1)).not.toThrow();
  });
});
