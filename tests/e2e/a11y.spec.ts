import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { card, createEvent, day, signIn } from './helpers';

const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
};

// Accessibility pass: WCAG 2.1 AA on every page and state, light and dark.
for (const scheme of ['light', 'dark'] as const) {
  test(`axe finds no WCAG 2.1 AA violations (${scheme})`, async ({ browser }) => {
    const found: Record<string, string[]> = {};
    const anon = await browser.newContext({ colorScheme: scheme });
    const sp = await anon.newPage();
    await sp.goto('/signin');
    found.signin = await axe(sp);

    const fresh = await signIn(browser, 'New user (first login)', { colorScheme: scheme, keepWelcome: true });
    found.welcome = await axe(fresh.page);

    const { page } = await signIn(browser, 'Super admin', { colorScheme: scheme });
    await card(page, 'Writing prompts that actually work').locator('summary').click();
    found.home = await axe(page);
    await page.getByRole('button', { name: 'Organizer tools' }).click();
    found.organizer = await axe(page);
    await page.getByRole('button', { name: 'Add an event' }).click();
    found.dialog = await axe(page);
    await page.keyboard.press('Escape');
    await page.goto('/admin/users');
    found.admin = await axe(page);

    for (const [k, v] of Object.entries(found)) expect(v, k).toEqual([]);
  });
}

// Checklist 17: keyboard-only booking and dialog; visible focus; reduced motion.
test('keyboard only: reserve a seat with Tab and Enter', async ({ browser }) => {
  const admin = await signIn(browser, 'Super admin');
  const ev = await createEvent(admin.ctx.request, { capacity: 5, team: 'impact', date: day(19), start: '07:00', end: '07:30' });
  const { page } = await signIn(browser, 'New user (first login)');
  await page.reload();
  const reserve = card(page, ev.title).getByRole('button', { name: 'Reserve a seat' });
  let reached = false;
  for (let i = 0; i < 80 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await reserve.evaluate((el) => el === document.activeElement);
  }
  expect(reached).toBe(true);
  // Focus is visible: the :focus-visible outline is drawn.
  const outline = await reserve.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(card(page, ev.title).locator('.left')).toHaveText('4 of 5 seats left');
});

test('keyboard only: event dialog opens with focus inside, Escape closes and returns focus', async ({ browser }) => {
  const { page } = await signIn(browser, 'L&D member');
  await page.getByRole('button', { name: 'Organizer tools' }).click();
  const add = page.getByRole('button', { name: 'Add an event' });
  await add.focus();
  await page.keyboard.press('Enter');
  const dlg = page.locator('dialog#dlg');
  await expect(dlg).toBeVisible();
  expect(await dlg.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.type('Typed by keyboard');
  await expect(dlg.locator('input[name=title]')).toHaveValue('Typed by keyboard');
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  expect(await add.evaluate((el) => el === document.activeElement)).toBe(true);
});

test('reduced motion: no hover lift or pop animation', async ({ browser }) => {
  const { page } = await signIn(browser, 'Regular user', { reducedMotion: 'reduce' });
  const first = page.locator('.session').first();
  await first.hover();
  expect(await first.evaluate((el) => getComputedStyle(el).transform)).toBe('none');
  const animated = await page.evaluate(() =>
    [...document.querySelectorAll('*')].filter((el) => getComputedStyle(el).animationName !== 'none').length,
  );
  expect(animated).toBe(0);
});
