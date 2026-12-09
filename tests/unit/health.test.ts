import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';

const { resetStoreForTests } = await import('@/lib/storage');
const health = await import('@/app/api/health/route');

const saved = { ...process.env };
beforeAll(() => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.STORAGE_CONTAINER = `health-${randomUUID().slice(0, 8)}`;
});
afterAll(() => {
  process.env = saved;
  resetStoreForTests();
});

describe('GET /api/health', () => {
  it('200 when storage answers', async () => {
    process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
    resetStoreForTests();
    const res = await health.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('503 without details when storage is unreachable', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    // A port nothing listens on.
    process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString').replace(/127\.0\.0\.1:\d+/, '127.0.0.1:1');
    resetStoreForTests();
    const res = await health.GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'unavailable' });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
