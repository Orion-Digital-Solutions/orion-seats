import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

// Checklist 1: home page matches the artifact (structure and tokens; screenshots are reviewed by eye).
for (const scheme of ['light', 'dark'] as const) {
  test(`home page renders the artifact's pieces and tokens (${scheme})`, async ({ browser }) => {
    const { page } = await signIn(browser, 'Regular user', { colorScheme: scheme });
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Orion Seats');
    await expect(page.locator('.intro .when')).toHaveText('What’s happening at Orion');
    await expect(page.locator('.status')).toContainText('You have 1 upcoming seat');
    await expect(page.locator('.legend')).toContainText('Plenty of seats');
    await expect(page.locator('.chip')).toHaveText(['All events', 'L&D', 'Impact Team', 'My seats']);
    expect(await page.locator('.session').count()).toBeGreaterThanOrEqual(5);
    expect(await page.locator('.session .cover').count()).toBeGreaterThanOrEqual(5);
    await expect(page.locator('.session .seats').first()).toBeVisible(); // dots
    await expect(page.locator('.session .bar').first()).toBeVisible(); // over 80 seats: bar
    const tokens = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return ['--accent', '--jade', '--orange', '--team-ld', '--team-impact'].map((v) => cs.getPropertyValue(v).trim());
    });
    expect(tokens).toEqual(
      scheme === 'light'
        ? ['#184C7E', '#0D9488', '#F4A261', '8 145 178', '124 58 237']
        : ['#70E9FF', '#0D9488', '#F4A261', '112 233 255', '176 140 255'],
    );
  });
}

// Checklist 2 (first half): signed-out visitors go to sign-in. The other-tenant
// rule is a unit test (entraSignIn) and a post-deployment check.
test('signed out: pages go to /signin, APIs answer 401, health is public', async ({ request, page }) => {
  for (const path of ['/', '/welcome', '/admin/users']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/signin/);
  }
  for (const [method, path] of [['get', '/api/events'], ['post', '/api/events'], ['post', '/api/events/eanything1/book'], ['get', '/api/admin/users'], ['get', '/api/export/attendees']] as const) {
    expect((await request[method](path)).status(), `${method} ${path}`).toBe(401);
  }
  expect((await request.get('/api/health')).status()).toBe(200);
});

test('security headers are set and pages load without CSP violations', async ({ browser }) => {
  const { page } = await signIn(browser, 'Super admin');
  const violations: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
  const res = await page.goto('/');
  await page.waitForLoadState('networkidle'); // let the page hydrate before clicking
  const h = res!.headers();
  expect(h['content-security-policy']).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['strict-transport-security']).toContain('max-age=31536000');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(h['x-powered-by']).toBeUndefined();
  await page.getByRole('button', { name: 'Organizer tools' }).click();
  await page.getByRole('button', { name: 'Add an event' }).click();
  await page.keyboard.press('Escape');
  for (const path of ['/admin/users', '/signin']) await page.goto(path);
  await page.waitForLoadState('networkidle');
  expect(violations).toEqual([]);
});
