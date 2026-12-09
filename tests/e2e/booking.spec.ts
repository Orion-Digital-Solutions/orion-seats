import { expect, test } from '@playwright/test';
import { attendeesOf, card, createEvent, day, signIn } from './helpers';

// Checklist 7: 20 simultaneous bookings on 5 seats → exactly 5.
test('20 people booking a 5-seat event at once get exactly 5 seats', async ({ browser }) => {
  const admin = await signIn(browser, 'Super admin');
  const ev = await createEvent(admin.ctx.request, { capacity: 5, team: 'impact', date: day(12) });
  const people = await Promise.all(Array.from({ length: 20 }, () => signIn(browser, 'New user (first login)', { keepWelcome: true })));
  const codes = await Promise.all(people.map((p) => p.ctx.request.post(`/api/events/${ev.id}/book`).then((r) => r.status())));
  expect(codes.filter((c) => c === 200)).toHaveLength(5);
  expect(codes.filter((c) => c === 409)).toHaveLength(15);
  expect(await attendeesOf(admin.ctx.request, ev.id)).toHaveLength(5);
  await Promise.all(people.map((p) => p.ctx.close()));
});

// Checklist 8: past, closed, full, double booking refused.
test('booking a past, closed or full event is refused; no double seat', async ({ browser }) => {
  const admin = await signIn(browser, 'Super admin');
  const past = await createEvent(admin.ctx.request, { date: day(-3) });
  const closed = await createEvent(admin.ctx.request, { open: false, date: day(13) });
  const full = await createEvent(admin.ctx.request, { capacity: 1, date: day(14), start: '08:00', end: '08:30' });
  const a = await signIn(browser, 'New user (first login)');
  const b = await signIn(browser, 'New user (first login)');
  const book = (who: typeof a, id: string) => who.ctx.request.post(`/api/events/${id}/book`);

  let r = await book(a, past.id);
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toMatch(/ended/i);
  r = await book(a, closed.id);
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toMatch(/closed/i);
  expect((await book(a, full.id)).status()).toBe(200);
  r = await book(a, full.id);
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toMatch(/already have a seat/i);
  r = await book(b, full.id);
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toMatch(/filled up/i);
  expect(await attendeesOf(admin.ctx.request, full.id)).toHaveLength(1);
});

// Checklist 9: overlap refused with the event named; back-to-back allowed; parallel overlapping → one.
test('overlapping bookings are refused and named; back-to-back allowed; parallel overlap leaves one', async ({ browser }) => {
  const admin = await signIn(browser, 'Super admin');
  const d = day(15);
  const first = await createEvent(admin.ctx.request, { date: d, start: '10:00', end: '11:00' });
  const overlap = await createEvent(admin.ctx.request, { date: d, start: '10:30', end: '11:30' });
  const backToBack = await createEvent(admin.ctx.request, { date: d, start: '11:00', end: '12:00' });
  const raceA = await createEvent(admin.ctx.request, { date: d, start: '14:00', end: '15:00' });
  const raceB = await createEvent(admin.ctx.request, { date: d, start: '14:30', end: '15:30' });

  const u = await signIn(browser, 'New user (first login)');
  expect((await u.ctx.request.post(`/api/events/${first.id}/book`)).status()).toBe(200);
  const r = await u.ctx.request.post(`/api/events/${overlap.id}/book`);
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toBe(`Clashes with ${first.title}`);
  // The card says why Reserve is disabled (checked while only one held event clashes).
  await u.page.reload();
  await expect(card(u.page, overlap.title).locator('.closed-note.clash')).toHaveText(`Clashes with ${first.title}`);
  await expect(card(u.page, overlap.title).getByRole('button', { name: 'Reserve a seat' })).toBeDisabled();

  expect((await u.ctx.request.post(`/api/events/${backToBack.id}/book`)).status()).toBe(200);

  const codes = await Promise.all([raceA, raceB].map((e) => u.ctx.request.post(`/api/events/${e.id}/book`).then((x) => x.status())));
  expect(codes.sort()).toEqual([200, 409]);
  const held = [await attendeesOf(admin.ctx.request, raceA.id), await attendeesOf(admin.ctx.request, raceB.id)].flat();
  expect(held).toHaveLength(1);
});

// Checklist 10: end time required and after the start (API and dialog).
test('an event without an end, or ending before it starts, is rejected', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'L&D member');
  const base = { title: 'Bad times', team: 'ld', date: day(16), start: '10:00', capacity: 5, open: true };
  expect((await ctx.request.post('/api/events', { data: base })).status()).toBe(400);
  expect((await ctx.request.post('/api/events', { data: { ...base, end: '10:00' } })).status()).toBe(400);
  expect((await ctx.request.post('/api/events', { data: { ...base, end: '09:00' } })).status()).toBe(400);

  await page.getByRole('button', { name: 'Organizer tools' }).click();
  await page.getByRole('button', { name: 'Add an event' }).click();
  const dlg = page.locator('dialog#dlg');
  await dlg.locator('input[name=title]').fill('Bad times');
  await dlg.locator('input[name=date]').fill(day(16));
  await dlg.locator('input[name=start]').fill('14:00');
  await dlg.locator('input[name=end]').fill('13:00');
  await dlg.getByRole('button', { name: 'Save event' }).click();
  await expect(dlg.locator('.form-error')).toHaveText('End time must be after the start');
  expect(await dlg.evaluate((d: HTMLDialogElement) => d.open)).toBe(true);
  // Without an end the browser itself blocks the submit (required field).
  await dlg.locator('input[name=end]').fill('');
  await dlg.getByRole('button', { name: 'Save event' }).click();
  expect(await dlg.locator('input[name=end]').evaluate((i: HTMLInputElement) => i.validity.valueMissing)).toBe(true);
});

// Checklist 12: cancelling frees the seat and another browser sees it within 15 s.
test('cancelling frees the seat and another browser updates within 15 seconds', async ({ browser }) => {
  const admin = await signIn(browser, 'Super admin');
  const ev = await createEvent(admin.ctx.request, { capacity: 4, date: day(17), start: '16:00', end: '17:00' });
  const me = await signIn(browser, 'New user (first login)');
  const watcher = await signIn(browser, 'Regular user');
  await me.page.reload();
  await card(me.page, ev.title).getByRole('button', { name: 'Reserve a seat' }).click();
  await expect(card(me.page, ev.title).locator('.left')).toHaveText('3 of 4 seats left');
  await watcher.page.reload();
  await expect(card(watcher.page, ev.title).locator('.left')).toHaveText('3 of 4 seats left');

  await card(me.page, ev.title).getByRole('button', { name: 'Cancel my seat' }).click();
  await expect(me.page.locator('.toast')).toHaveText('Your seat is cancelled.');
  const t0 = Date.now();
  await expect(card(watcher.page, ev.title).locator('.left')).toHaveText('4 of 4 seats left', { timeout: 16_000 });
  expect(Date.now() - t0).toBeLessThanOrEqual(16_000);
});
