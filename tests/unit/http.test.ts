import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const authMock = vi.fn();
const getUserMock = vi.fn();
vi.mock('@/auth', () => ({ auth: () => authMock() }));
vi.mock('@/lib/users', () => ({ getUser: (oid: string) => getUserMock(oid) }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));

const { HttpError, requirePageUser, requireUser, route } = await import('@/lib/http');
const { ConcurrencyError } = await import('@/lib/storage');
const { devLoginEnabled } = await import('@/lib/dev-login');

const user = { oid: 'o1', email: 'x', name: 'X', role: 'ld', onboarded: true, createdAt: '', lastLoginAt: '' };

beforeEach(() => {
  authMock.mockReset();
  getUserMock.mockReset();
});

describe('requireUser', () => {
  it('401 without a session', async () => {
    authMock.mockResolvedValue(null);
    await expect(requireUser()).rejects.toMatchObject({ status: 401 });
  });

  it('401 when the user record is gone', async () => {
    authMock.mockResolvedValue({ user: { oid: 'o1', email: 'x' } });
    getUserMock.mockResolvedValue(null);
    await expect(requireUser()).rejects.toMatchObject({ status: 401 });
  });

  it('returns the stored user with its role', async () => {
    authMock.mockResolvedValue({ user: { oid: 'o1', email: 'x' } });
    getUserMock.mockResolvedValue(user);
    await expect(requireUser()).resolves.toEqual(user);
    expect(getUserMock).toHaveBeenCalledWith('o1');
  });

  it('requirePageUser redirects to /signin when signed out', async () => {
    authMock.mockResolvedValue(null);
    await expect(requirePageUser()).rejects.toThrow('REDIRECT /signin');
  });

  it('requirePageUser sends a user who has not onboarded to /welcome, except on /welcome', async () => {
    authMock.mockResolvedValue({ user: { oid: 'o1', email: 'x' } });
    getUserMock.mockResolvedValue({ ...user, onboarded: false });
    await expect(requirePageUser()).rejects.toThrow('REDIRECT /welcome');
    await expect(requirePageUser({ allowUnonboarded: true })).resolves.toMatchObject({ onboarded: false });
    getUserMock.mockResolvedValue(user);
    await expect(requirePageUser()).resolves.toEqual(user);
  });
});

describe('route()', () => {
  const run = (fn: () => Promise<unknown>) => route(fn)();

  it('returns JSON for a plain value', async () => {
    const res = await run(async () => ({ ok: 1 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: 1 });
  });

  it('maps HttpError, ZodError and ConcurrencyError', async () => {
    let res = await run(async () => { throw new HttpError(403, 'Not allowed'); });
    expect([res.status, (await res.json()).error]).toEqual([403, 'Not allowed']);

    res = await run(async () => z.object({ title: z.string() }).parse({}));
    expect(res.status).toBe(400);
    expect((await res.json()).issues[0].path).toBe('title');

    res = await run(async () => { throw new ConcurrencyError('events/x.json', 5); });
    expect([res.status, (await res.json()).error]).toEqual([503, 'Many people are booking right now, try again']);
  });

  it('hides unexpected errors', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await run(async () => { throw new Error('secret detail'); });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
    spy.mockRestore();
  });
});

describe('devLoginEnabled', () => {
  it.each([
    [{ DEV_LOGIN: 'true', NODE_ENV: 'development' }, true],
    [{ DEV_LOGIN: 'true', NODE_ENV: 'production', STORAGE_EMULATOR: 'true' }, true],
    [{ DEV_LOGIN: 'true', NODE_ENV: 'production' }, false],
    [{ DEV_LOGIN: 'false', NODE_ENV: 'development' }, false],
    [{ NODE_ENV: 'development' }, false],
  ])('%o -> %s', (env, expected) => {
    expect(devLoginEnabled(env as NodeJS.ProcessEnv)).toBe(expected);
  });
});
