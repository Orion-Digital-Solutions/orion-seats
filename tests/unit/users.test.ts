import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { getJson, putJson, resetStoreForTests } from '@/lib/storage';
import type { Invite, User } from '@/lib/types';
import {
  clearUserCache, getUser, invalidateUser, invitePath, inviteKey, normalizeEmail, provisionUser, userPath,
} from '@/lib/users';

/** Addresses on the reserved .test domain, built at runtime. */
const addr = (local: string) => `${local}@${'orion-seats.test'}`;
const ident = () => {
  const id = randomUUID();
  return { oid: id, email: addr(`p-${id.slice(0, 8)}`), name: 'Test Person' };
};

beforeAll(() => {
  process.env.STORAGE_EMULATOR = 'true';
  process.env.AZURITE_CONNECTION_STRING = inject('azuriteConnectionString');
  process.env.STORAGE_CONTAINER = `users-${randomUUID().slice(0, 8)}`;
  resetStoreForTests();
});
beforeEach(() => {
  clearUserCache();
  delete process.env.SUPER_ADMIN_EMAILS;
});
afterEach(() => vi.useRealTimers());

describe('provisionUser: first login', () => {
  it('creates a regular user that has not been onboarded', async () => {
    const id = ident();
    const user = await provisionUser(id);
    expect(user).toMatchObject({ oid: id.oid, email: id.email, name: id.name, role: 'user', onboarded: false });
    expect(user.createdAt).toBe(user.lastLoginAt);
    expect((await getJson<User>(userPath(id.oid)))?.data).toEqual(user);
  });

  it('makes a SUPER_ADMIN_EMAILS address super_admin (case and spaces ignored)', async () => {
    const id = ident();
    process.env.SUPER_ADMIN_EMAILS = ` ${addr('someone-else')} ,  ${id.email.toUpperCase()} `;
    expect((await provisionUser(id)).role).toBe('super_admin');
    expect((await provisionUser(ident())).role).toBe('user');
  });

  it('applies an invite role and deletes the invite', async () => {
    const id = ident();
    const invite: Invite = { email: id.email, role: 'impact', createdBy: 'admin-oid', createdAt: new Date().toISOString() };
    await putJson(invitePath(id.email), invite);
    expect((await provisionUser({ ...id, email: id.email.toUpperCase() })).role).toBe('impact');
    expect(await getJson(invitePath(id.email))).toBeNull();
  });

  it('prefers the invite over SUPER_ADMIN_EMAILS', async () => {
    const id = ident();
    process.env.SUPER_ADMIN_EMAILS = id.email;
    await putJson(invitePath(id.email), { email: id.email, role: 'ld', createdBy: 'x', createdAt: 'now' });
    expect((await provisionUser(id)).role).toBe('ld');
  });

  it('creates exactly one record when two first logins race', async () => {
    const id = ident();
    const [a, b] = await Promise.all([provisionUser(id), provisionUser(id)]);
    expect(a.oid).toBe(id.oid);
    expect(b.oid).toBe(id.oid);
    const stored = (await getJson<User>(userPath(id.oid)))!.data;
    expect(a.createdAt).toBe(stored.createdAt);
    expect(b.createdAt).toBe(stored.createdAt);
    expect(stored.role).toBe('user');
  });

  it('uses forceRole for dev login users', async () => {
    expect((await provisionUser(ident(), { forceRole: 'ld' })).role).toBe('ld');
  });
});

describe('provisionUser: returning user', () => {
  it('updates name and lastLoginAt but never the role', async () => {
    const id = ident();
    const first = await provisionUser(id);
    // Promoted in the app meanwhile, and now also listed in SUPER_ADMIN_EMAILS.
    await putJson(userPath(id.oid), { ...first, role: 'impact' });
    process.env.SUPER_ADMIN_EMAILS = id.email;
    await new Promise((r) => setTimeout(r, 5));
    const again = await provisionUser({ ...id, name: 'New Name' });
    expect(again.role).toBe('impact');
    expect(again.name).toBe('New Name');
    expect(again.createdAt).toBe(first.createdAt);
    expect(again.lastLoginAt > first.lastLoginAt).toBe(true);
  });

  it('keeps a demoted user demoted even if listed in SUPER_ADMIN_EMAILS', async () => {
    const id = ident();
    process.env.SUPER_ADMIN_EMAILS = id.email;
    const first = await provisionUser(id);
    expect(first.role).toBe('super_admin');
    await putJson(userPath(id.oid), { ...first, role: 'user' });
    expect((await provisionUser(id)).role).toBe('user');
  });
});

describe('getUser cache', () => {
  it('serves from cache for 30 seconds, then re-reads', async () => {
    const id = ident();
    const user = await provisionUser(id);
    clearUserCache();
    vi.useFakeTimers({ toFake: ['Date'] });
    expect((await getUser(id.oid))?.role).toBe('user');
    await putJson(userPath(id.oid), { ...user, role: 'ld' });
    expect((await getUser(id.oid))?.role).toBe('user'); // cached
    vi.advanceTimersByTime(29_000);
    expect((await getUser(id.oid))?.role).toBe('user');
    vi.advanceTimersByTime(2_000);
    expect((await getUser(id.oid))?.role).toBe('ld');
  });

  it('re-reads after invalidateUser', async () => {
    const id = ident();
    const user = await provisionUser(id);
    expect((await getUser(id.oid))?.role).toBe('user');
    await putJson(userPath(id.oid), { ...user, role: 'impact' });
    invalidateUser(id.oid);
    expect((await getUser(id.oid))?.role).toBe('impact');
  });

  it('returns null for an unknown user', async () => {
    expect(await getUser(randomUUID())).toBeNull();
  });
});

describe('helpers', () => {
  it('normalises emails and hashes invite keys case-insensitively', () => {
    expect(normalizeEmail('  A.B@X.Test ')).toBe('a.b@x.test');
    expect(inviteKey(addr('Mixed.Case'))).toBe(inviteKey(addr('mixed.case')));
    expect(inviteKey(addr('a'))).toMatch(/^[0-9a-f]{64}$/);
  });
});
