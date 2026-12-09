import { execFileSync, execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const provisionUser = vi.fn();
vi.mock('@/lib/users', () => ({ provisionUser: (...a: unknown[]) => provisionUser(...a) }));

const { entraSignIn } = await import('@/lib/entra-signin');
const { devIdentity } = await import('@/lib/dev-login');

describe('entraSignIn: Orion tenant only', () => {
  const T = '11111111-2222-3333-4444-555555555555';
  beforeEach(() => {
    provisionUser.mockReset().mockResolvedValue({});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('accepts the configured tenant and provisions the user', async () => {
    expect(await entraSignIn({ oid: 'o1', tid: T, email: 'A@x.test', name: 'A' }, T)).toBe(true);
    expect(provisionUser).toHaveBeenCalledWith({ oid: 'o1', email: 'a@x.test', name: 'A' });
  });

  it('refuses another tenant, a missing tid or oid, and an unconfigured tenant', async () => {
    expect(await entraSignIn({ oid: 'o1', tid: 'other-tenant', email: 'a@x.test' }, T)).toBe(false);
    expect(await entraSignIn({ oid: 'o1', email: 'a@x.test' }, T)).toBe(false);
    expect(await entraSignIn({ tid: T, email: 'a@x.test' }, T)).toBe(false);
    expect(await entraSignIn({ oid: 'o1', tid: '', email: 'a@x.test' }, '')).toBe(false);
    expect(provisionUser).not.toHaveBeenCalled();
  });

  it('uses preferred_username when there is no email claim; refuses when neither exists', async () => {
    expect(await entraSignIn({ oid: 'o1', tid: T, preferred_username: 'B@x.test' }, T)).toBe(true);
    expect(provisionUser).toHaveBeenCalledWith(expect.objectContaining({ email: 'b@x.test' }));
    expect(await entraSignIn({ oid: 'o2', tid: T }, T)).toBe(false);
  });

  it('refuses when provisioning fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    provisionUser.mockRejectedValue(new Error('storage down'));
    expect(await entraSignIn({ oid: 'o1', tid: T, email: 'a@x.test' }, T)).toBe(false);
  });
});

describe('dev login identities', () => {
  it('new:<email> creates a first login with that address; bad input is refused', () => {
    expect(devIdentity('new:Someone@Example.test')).toMatchObject({ email: 'someone@example.test', oid: expect.stringMatching(/^dev-new-/) });
    expect(devIdentity('new:not-an-email')).toBeNull();
    expect(devIdentity('owner')).toBeNull();
  });
});

describe('repo hygiene', () => {
  // Reserved, never-real domains used in tests and dev identities (RFC 2606 / 6761).
  const ALLOWED = /@([a-z0-9-]+\.)*(test|invalid|example)$/i;
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

  it('no real email address appears in any tracked file', () => {
    const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)
      .filter((f) => !/\.(png|jpe?g|ico|webp|woff2?)$/i.test(f) && f !== 'package-lock.json');
    const found: string[] = [];
    for (const f of files) {
      let text: string;
      try { text = readFileSync(f, 'utf8'); } catch { continue; }
      for (const m of text.match(EMAIL) ?? []) if (!ALLOWED.test(m) && !m.includes('noreply@')) found.push(`${f}: ${m}`);
    }
    expect(found).toEqual([]);
  });
});

describe('infra: managed identity only, no storage keys', () => {
  // Fixed command strings (no user input), run through the shell so `az.cmd` resolves on Windows.
  const az = (() => { try { execSync('az version', { stdio: 'ignore' }); return true; } catch { return false; } })();

  it.skipIf(!az)('the compiled template disables shared keys and passes no key or connection string to the app', () => {
    const out = execSync('az bicep build --file infra/main.bicep --stdout', { encoding: 'utf8', maxBuffer: 20e6 });
    const json = JSON.parse(out);
    const text = JSON.stringify(json);
    expect(text).toContain('"allowSharedKeyAccess":false');
    expect(text).toContain('"allowBlobPublicAccess":false');
    expect(text).toContain("'SystemAssigned'".replace(/'/g, '"'));
    expect(text).toContain('ba92f5b4-2d11-453d-a403-e96b0029c9fe'); // Storage Blob Data Contributor
    expect(text).not.toMatch(/AccountKey|connectionString|AZURITE_CONNECTION_STRING|STORAGE_EMULATOR|DEV_LOGIN|listKeys\(\[resourceId\('Microsoft\.Storage/);
  }, 120_000);
});
