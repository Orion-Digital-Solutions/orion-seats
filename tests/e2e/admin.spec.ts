import { expect, test } from '@playwright/test';
import { createEvent, day, signIn, signInNewWithEmail } from './helpers';

// Checklist 13 and 14: account management, and an invited Impact member is Impact at first login.
test('super admin invites, changes roles, removes users, and cannot remove the last super admin', async ({ browser }) => {
  const admin = await signIn(browser, 'Super admin');
  const page = admin.page;
  await page.getByRole('link', { name: 'Admin' }).click();
  await expect(page).toHaveURL(/\/admin\/users$/);

  // Invite as Impact; the person signs in for the first time and has that role.
  const email = `invited-${Date.now().toString(36)}@example.test`;
  await page.locator('input[name=email]').fill(email);
  await page.locator('.admin-form select').selectOption('impact');
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.locator('.toast')).toContainText(`Invite saved. ${email}`);
  await expect(page.locator('tr', { hasText: email })).toContainText('Impact member');

  const invited = await signInNewWithEmail(browser, email);
  await expect(invited.page).toHaveURL(/\/welcome$/);
  expect(await (await invited.ctx.request.get('/api/me')).json()).toMatchObject({ role: 'impact', email });
  await page.reload();
  await expect(page.locator('#invTitle')).toHaveCount(0); // invite claimed

  // Change a role: the change applies on the person's next request.
  const row = page.locator('tr', { hasText: email });
  await row.getByRole('combobox').selectOption('ld');
  await expect(page.locator('.toast')).toHaveText('Role updated.');
  expect((await (await invited.ctx.request.get('/api/me')).json()).role).toBe('ld');

  // The only super admin cannot demote or remove themselves.
  const self = page.locator('tr', { hasText: 'Dev Super admin' });
  await self.getByRole('combobox').selectOption('user');
  await expect(page.locator('.toast')).toHaveText('There must be at least one super admin.');
  await page.reload();
  await expect(page.locator('tr', { hasText: 'Dev Super admin' }).getByRole('combobox')).toHaveValue('super_admin');
  const meOid = (await (await admin.ctx.request.get('/api/me')).json()).oid;
  expect((await admin.ctx.request.delete(`/api/admin/users/${meOid}`)).status()).toBe(409);

  // Remove the invited user (two-step); their upcoming seat is freed.
  const ev = await createEvent(admin.ctx.request, { team: 'impact', capacity: 3, date: day(18) });
  expect((await invited.ctx.request.post(`/api/events/${ev.id}/book`)).status()).toBe(200);
  await page.reload();
  const target = page.locator('tr', { hasText: email });
  await target.getByRole('button', { name: 'Remove' }).click();
  await target.getByRole('button', { name: 'Confirm remove' }).click();
  await expect(page.locator('.toast')).toContainText('Account removed');
  const data = await (await admin.ctx.request.get('/api/events')).json();
  expect(data.attendees[ev.id] ?? []).toHaveLength(0);
  expect((await invited.ctx.request.get('/api/me')).status()).toBe(401);
});

test('non-admins get 404 on the admin page and 403 on the admin API', async ({ browser }) => {
  for (const role of ['Regular user', 'L&D member', 'Impact member'] as const) {
    const { ctx, page } = await signIn(browser, role);
    expect((await page.goto('/admin/users'))!.status()).toBe(404);
    expect((await ctx.request.get('/api/admin/users')).status()).toBe(403);
    await ctx.close();
  }
});
