/**
 * Visual comparison: screenshots the app and the reference artifact side by side,
 * in light and dark, with the same sample data.
 *
 * Needs Azurite seeded with the sample data and dev login enabled:
 *   npm run storage:dev                                  (terminal 1)
 *   STORAGE_EMULATOR=true npm run seed:dev -- --reset
 *   STORAGE_EMULATOR=true DEV_LOGIN=true npm run build && npm start   (terminal 2)
 *   npm run screenshots               (APP_URL defaults to http://localhost:3000)
 *
 * The artifact only renders cards inside claude.ai, so this script injects a stub
 * window.claude.use() that serves the Phase 1 sample data. The reference HTML file
 * is not modified. PNGs go to screenshots/ (git-ignored).
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';
import { getSampleData, SAMPLE_ME } from '../src/lib/sample-data';
import { DEFAULT_TIMEZONE, wallClock } from '../src/lib/time';

const APP_URL = process.env.APP_URL || 'http://localhost:3000';
const TZ = process.env.APP_TIMEZONE || DEFAULT_TIMEZONE;
const OUT = path.resolve('screenshots');
const ARTIFACT = pathToFileURL(path.resolve('docs/reference/orion-seats-artifact.html')).href;

function artifactStub() {
  const { events, attendees } = getSampleData(wallClock(new Date(), TZ));
  // Artifact model: events/{id} docs, and rsvps/{uid} = { name, events: { [eventId]: at } }.
  const rsvps: Record<string, { name: string; events: Record<string, number> }> = {};
  for (const [eid, people] of Object.entries(attendees)) {
    for (const p of people) (rsvps[p.uid] ||= { name: p.name, events: {} }).events[eid] = p.at;
  }
  return { events, rsvps, me: SAMPLE_ME.uid };
}

/** Runs in the page before the artifact's script. */
function installStub(data: ReturnType<typeof artifactStub>) {
  const snap = (docs: [string, unknown][]) => ({
    docs: docs.map(([id, v]) => ({ id, data: () => v })),
    metadata: { fromCache: false },
  });
  const db = {
    collection: (name: string) => ({
      onSnapshot: (cb: (s: unknown) => void) => {
        const docs: [string, unknown][] =
          name === 'events'
            ? data.events.map((e) => [e.id, Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'id'))])
            : Object.entries(data.rsvps);
        setTimeout(() => cb(snap(docs)), 0);
        return () => {};
      },
    }),
    doc: () => ({}),
  };
  const user = {
    id: async () => data.me,
    canEdit: async () => false,
    can: async () => true,
    profiles: async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, { name: data.rsvps[id]?.name, isMe: id === data.me }])),
  };
  (window as unknown as { claude: unknown }).claude = {
    use: async (what: string) => (what === 'db' ? db : what === 'user' ? user : null),
  };
}

async function shoot(page: Page, name: string) {
  await page.waitForSelector('.session');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
  const toggle = page.locator('.past-toggle');
  if (await toggle.count()) {
    await toggle.click();
    await page.locator('details.roster').first().evaluate((d) => ((d as HTMLDetailsElement).open = true));
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(OUT, `${name}-expanded.png`), fullPage: true });
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const stub = artifactStub();
  for (const scheme of ['light', 'dark'] as const) {
    const ctx = await browser.newContext({
      colorScheme: scheme, timezoneId: TZ, viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce',
    });

    // The app needs a session: sign in as the dev "Regular user" (= SAMPLE_ME).
    const app = await ctx.newPage();
    await app.goto(`${APP_URL}/signin`);
    await app.getByRole('button', { name: 'Regular user', exact: true }).click();
    // First sign-in lands on the welcome page: dismiss it.
    await app.waitForURL((u) => u.pathname === '/' || u.pathname === '/welcome');
    await app.waitForLoadState('networkidle'); // sign-in passes through / before the redirect
    if (new URL(app.url()).pathname === '/welcome') {
      await app.getByRole('button', { name: 'Show me what’s on' }).click();
      await app.waitForURL(`${APP_URL}/`);
    }
    await app.waitForLoadState('networkidle');
    await shoot(app, `app-${scheme}`);

    const art = await ctx.newPage();
    // Injected as source: tsx wraps functions in __name(), which the page doesn't define.
    await art.addInitScript({ content: `var __name = (f) => f; (${installStub.toString()})(${JSON.stringify(stub)});` });
    art.on('pageerror', (e) => console.error('[artifact]', e.message));
    await art.goto(ARTIFACT, { waitUntil: 'networkidle' });
    // Its logo images point at claude.ai blobs that don't exist outside claude.ai.
    await art.addStyleTag({ content: '.logo{display:none!important}' });
    await shoot(art, `artifact-${scheme}`);

    await ctx.close();
  }
  await browser.close();
  console.log(`Screenshots written to ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
