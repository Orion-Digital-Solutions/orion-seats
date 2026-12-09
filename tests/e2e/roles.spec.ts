import { expect, test } from '@playwright/test';
import { card, createEvent, signIn } from './helpers';

// Checklist 3: first login creates the user, shows the welcome page once.
test('first login shows the welcome page once; afterwards home loads directly', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'New user (first login)', { keepWelcome: true });
  await expect(page).toHaveURL(/\/welcome$/);
  const me = await (await ctx.request.get('/api/me')).json();
  expect(me).toMatchObject({ role: 'user', onboarded: false });
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  await page.getByRole('button', { name: 'Show me what’s on' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/welcome');
  await expect(page).toHaveURL(/\/$/);
  expect((await (await ctx.request.get('/api/me')).json()).onboarded).toBe(true);
});

// Checklist 4: a regular user sees no organizer controls and gets 403 from the API.
test('regular user: no Edit, Delete, Add or Organizer tools; writes return 403', async ({ browser }) => {
  const admin = await signIn(browser, 'Super admin');
  const ev = await createEvent(admin.ctx.request, { team: 'ld' });
  const { ctx, page } = await signIn(browser, 'Regular user');
  await page.reload();
  for (const name of ['Organizer tools', 'Edit', 'Delete', 'Add an event', 'Remove']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
  const body = { title: 'Nope', team: 'ld', date: ev.date, start: '10:00', end: '11:00', capacity: 5, open: true };
  expect((await ctx.request.post('/api/events', { data: body })).status()).toBe(403);
  expect((await ctx.request.put(`/api/events/${ev.id}`, { data: body })).status()).toBe(403);
  expect((await ctx.request.delete(`/api/events/${ev.id}`)).status()).toBe(403);
  expect((await ctx.request.get('/api/export/attendees')).status()).toBe(403);
});

// Checklist 5 and 6: team-scoped rights, and the team can't be changed by a member.
test('L&D and Impact members manage only their own team; members cannot move an event', async ({ browser }) => {
  const ld = await signIn(browser, 'L&D member');
  const imp = await signIn(browser, 'Impact member');

  const ldEvent = await createEvent(ld.ctx.request, { team: 'ld' });
  // A member asking for the other team still gets their own (server forces it).
  const forced = await createEvent(imp.ctx.request, { team: 'ld' });
  expect(forced.team).toBe('impact');

  const body = (e: typeof ldEvent, over = {}) => ({ ...e, ...over });
  expect((await ld.ctx.request.put(`/api/events/${ldEvent.id}`, { data: body(ldEvent, { capacity: 12 }) })).status()).toBe(200);
  expect((await imp.ctx.request.put(`/api/events/${ldEvent.id}`, { data: body(ldEvent) })).status()).toBe(403);
  expect((await imp.ctx.request.delete(`/api/events/${ldEvent.id}`)).status()).toBe(403);
  expect((await ld.ctx.request.put(`/api/events/${forced.id}`, { data: body(forced) })).status()).toBe(403);
  expect((await ld.ctx.request.delete(`/api/events/${forced.id}`)).status()).toBe(403);

  // Hand-edited request: an L&D member tries to hand their event to Impact.
  expect((await ld.ctx.request.put(`/api/events/${ldEvent.id}`, { data: body(ldEvent, { team: 'impact' }) })).status()).toBe(403);
  const after = (await (await ld.ctx.request.get('/api/events')).json()).events.find((e: { id: string }) => e.id === ldEvent.id);
  expect(after.team).toBe('ld');

  // UI: Edit only on own team's cards.
  await ld.page.reload();
  await expect(card(ld.page, ldEvent.title).getByRole('button', { name: 'Edit' })).toHaveCount(1);
  await expect(card(ld.page, forced.title).getByRole('button', { name: 'Edit' })).toHaveCount(0);

  expect((await ld.ctx.request.delete(`/api/events/${ldEvent.id}`)).status()).toBe(204);
  expect((await imp.ctx.request.delete(`/api/events/${forced.id}`)).status()).toBe(204);
});

// Checklist 15: CSV export contains only events the user may manage.
test('CSV export as L&D contains only L&D events', async ({ browser }) => {
  const { page } = await signIn(browser, 'L&D member');
  await page.getByRole('button', { name: 'Organizer tools' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download attendee list (CSV)' }).click()]);
  const fs = await import('node:fs');
  const lines = fs.readFileSync((await dl.path())!, 'utf8').replace(/^﻿/, '').split('\r\n');
  expect(lines[0]).toBe('"Event","Organizer","Date","Start","End","Location","Host","Attendee","Booked at"');
  expect(lines.length).toBeGreaterThan(1);
  expect(new Set(lines.slice(1).map((l) => l.split('","')[1]))).toEqual(new Set(['L&D']));
});
