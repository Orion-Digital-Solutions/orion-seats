import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';

export type DevRole = 'Super admin' | 'L&D member' | 'Impact member' | 'Regular user' | 'New user (first login)';

/** Sign in through the dev login and dismiss the welcome page if it shows. */
export async function signIn(
  browser: Browser,
  role: DevRole,
  opts: { colorScheme?: 'light' | 'dark'; keepWelcome?: boolean; reducedMotion?: 'reduce' | 'no-preference' } = {},
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ colorScheme: opts.colorScheme ?? 'light', reducedMotion: opts.reducedMotion, acceptDownloads: true });
  const page = await ctx.newPage();
  await page.goto('/signin');
  await page.getByRole('button', { name: role, exact: true }).click();
  await page.waitForURL((u) => u.pathname === '/' || u.pathname === '/welcome');
  await page.waitForLoadState('networkidle');
  if (!opts.keepWelcome && new URL(page.url()).pathname === '/welcome') {
    await page.getByRole('button', { name: 'Show me what’s on' }).click();
    await page.waitForURL((u) => u.pathname === '/');
  }
  return { ctx, page };
}

/** Sign in as a brand-new user with a chosen email (dev login only). */
export async function signInNewWithEmail(browser: Browser, email: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/signin');
  await page.locator('.dev-email input[name=email]').fill(email);
  await page.getByRole('button', { name: 'Sign in as new user' }).click();
  await page.waitForURL((u) => u.pathname === '/' || u.pathname === '/welcome');
  await page.waitForLoadState('networkidle');
  return { ctx, page };
}

/** YYYY-MM-DD, n days from today (n >= 2 keeps it clear of time-zone edges). */
export const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let seq = 0;
export const uniqueTitle = (base: string) => `${base} ${Date.now().toString(36)}${(seq++).toString(36)}`;

export interface EventInput {
  title: string; team: 'ld' | 'impact'; date: string; start: string; end: string;
  host?: string; room?: string; capacity: number; description?: string; open: boolean;
}

export async function createEvent(api: APIRequestContext, over: Partial<EventInput> = {}) {
  const body: EventInput = {
    title: uniqueTitle('E2E event'), team: 'ld', date: day(10), start: '10:00', end: '11:00',
    host: '', room: '', capacity: 10, description: '', open: true, ...over,
  };
  const res = await api.post('/api/events', { data: body });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as EventInput & { id: string };
}

export async function attendeesOf(api: APIRequestContext, eventId: string): Promise<{ uid: string }[]> {
  const data = await (await api.get('/api/events')).json();
  return data.attendees[eventId] ?? [];
}

export const card = (page: Page, title: string) =>
  page.locator('.session', { has: page.getByRole('heading', { name: title, exact: true }) });
