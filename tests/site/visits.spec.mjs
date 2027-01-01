// Spec section 3 on the page: fact checks, visits, reporting and hiding people, terms, account, sync, alerts, admin tabs. @feature
import { test, expect, hasVisits, open, openPlace, details, closeAll, settled, signedIn, visitor, toast, pastBotTrap, signInBox, postForm, openPostForm, pick, visitInput, submitPost, agreeTerms, press, rep, isPhone, openResultsIfPhone } from '../lib/fixtures.mjs';
import { PLACES, exists } from '../lib/site-data.mjs';
import { adminIn } from '../lib/admin.mjs';
test.beforeEach(() => { expect(hasVisits(), 'setup/supabase-visits.sql exists').toBe(true); });
const ID = 'P009', OPEN = PLACES.find((p) => p.kind === 'open_off_lead_space').id;
const facts = (page) => details(page).locator('.facts');
const ans = (page, n) => facts(page).getByRole('button', { name: n, exact: true });
const seed = (b, u, o) => { const r = { place_id: ID, status: 'visit', comment: null, nickname: null, stars: null, secure: null, tags: [], days: 1, ...o }; return b.asAdminSql(`insert into public.reports (place_id,status,comment,nickname,stars,secure,tags,user_id,created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,now()-make_interval(days=>$9)) returning id`, [r.place_id, r.status, r.comment, r.nickname, r.stars, r.secure, r.tags, u?.id, r.days]); };
const say = (b, u, a, days = 1, p = ID) => b.asAdminSql(`insert into public.fact_checks (place_id,answer,user_id,created_at) values ($1,$2,$3,now()-make_interval(days=>$4))`, [p, a, u.id, days]);
const inAs = async (page, b, email = 'ann@example.com') => { const u = await b.user(email); await signedIn(page, b, u); return u; };
const account = async (page) => { await openResultsIfPhone(page); await page.locator('#account').scrollIntoViewIfNeeded(); await page.locator('#account').click(); };
const post = async (page, { stars = 4, text = '' } = {}) => { const f = await openPostForm(page); await pastBotTrap(page); await pick(page, 'stars', stars); if (text) await f.locator('textarea').fill(text); await submitPost(page); };

test.describe('is it still fully fenced?', () => {
  test('asked only where a fence is claimed or unknown', async ({ page }) => {
    for (const e of ['yes', 'likely', 'unknown', 'partial']) { const p = PLACES.find((p) => p.enclosed === e && p.kind !== 'open_off_lead_space'); await openPlace(page, p.id); await expect(facts(page), e).toContainText(e === 'yes' || e === 'likely' ? 'Is it still fully fenced?' : 'Is it fully fenced?'); for (const n of ['Yes', 'No', 'Not sure']) await expect(ans(page, n)).toBeVisible(); }
    await openPlace(page, OPEN); await expect(rep(page)).toContainText(/\w/); await expect(facts(page)).not.toContainText('fully fenced?');
  });
  test('signed out asks to sign in; signed in saves, shows the sum, and can be changed', async ({ page, backend, browser }) => {
    await openPlace(page, ID); await ans(page, 'Yes').click(); await expect(signInBox(page)).toBeVisible(); expect(await backend.sql('select 1 from public.fact_checks')).toEqual([]);
    const p = await visitor(browser, backend, await backend.user('ann@example.com')); await openPlace(p, ID); await expect.poll(() => p.evaluate(() => window.LDP_AUTH.signedIn())).toBe(true); await ans(p, 'Yes').click(); await expect(facts(p)).toContainText(/Confirmed fenced by 1 visitor\b/);
    await ans(p, 'No').click(); await expect.poll(() => backend.sql('select answer from public.fact_checks')).toEqual([{ answer: 'no' }]); await expect(facts(p)).toContainText(/reported/i); await p.context().close();
  });
  test('three people confirmed, with the last date', async ({ page, backend }) => { for (const [e, d] of [['a@x.com', 20], ['b@x.com', 10], ['c@x.com', 5]]) await say(backend, await backend.user(e), 'yes', d); await openPlace(page, ID); const d = new Date(Date.now() - 5 * 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); await expect(facts(page)).toContainText('Confirmed fenced by 3 visitors'); await expect(facts(page)).toContainText(d); });
  test('a live warning shows on the place, the list and the pin until it is fixed', async ({ page, backend }) => {
    const u = await backend.user('a@x.com'); await seed(backend, u, { status: 'gate_broken', days: 3 }); await openPlace(page, ID); await expect(facts(page)).toContainText(/A visitor reported .*(gate|fence)/i); await expect(facts(page)).toContainText('Not yet fixed'); await expect(details(page).locator('.safety, .tag').first()).toBeVisible(); await expect(details(page)).toContainText('Fully enclosed');
    await expect.poll(() => page.evaluate(() => !!window.DOGMAP.stats('P009')?.warning)).toBe(true); await seed(backend, u, { status: 'fixed', days: 1 }); await openPlace(page, ID); await expect(rep(page)).toContainText(/fixed/i); await expect(facts(page)).not.toContainText('Not yet fixed');
  });
});

test.describe('writing about a visit', () => {
  test('stars come first; Secure is not asked about open spaces', async ({ page }) => {
    await openPlace(page, ID); await openPostForm(page); await expect(visitInput(page, 'stars', 5)).toBeAttached(); await expect(visitInput(page, 'secure', 5)).toBeAttached();
    expect(await details(page).locator('.visit').first().evaluate((v) => { const i = (s) => [...v.querySelectorAll('*')].findIndex((e) => e.matches(s)); return i('.stars input') < i('.shd input') && i('.shd input') < i('textarea'); })).toBe(true);
    await openPlace(page, OPEN); await openPostForm(page); await expect(visitInput(page, 'stars', 5)).toBeAttached(); await expect(visitInput(page, 'secure', 5)).toHaveCount(0);
  });
  test('filled in signed out, survives Google sign-in, then posts once', async ({ page, backend }) => {
    await openPlace(page, ID); const f = await openPostForm(page); await pastBotTrap(page); await pick(page, 'stars', 4); await pick(page, 'secure', 2); await details(page).locator('.visit label', { hasText: /muddy/i }).first().click(); await f.locator('textarea').fill('Boggy by <gate> two'); await submitPost(page);
    await signInBox(page).getByRole('button', { name: 'Continue with Google' }).click(); await page.waitForURL((u) => !u.hash.includes('access_token') && !u.pathname.includes('authorize'));
    await expect(details(page)).toContainText('Camden Square'); await expect(postForm(page).locator('textarea')).toHaveValue('Boggy by <gate> two'); await expect(visitInput(page, 'stars', 4)).toBeChecked(); await expect(visitInput(page, 'secure', 2)).toBeChecked();
    await pastBotTrap(page); if (!(await backend.sql('select 1 from public.reports')).length) await submitPost(page); await expect(rep(page)).toContainText('Boggy by <gate> two'); expect(await backend.sql('select status,stars,secure,tags from public.reports')).toEqual([{ status: 'visit', stars: 4, secure: 2, tags: ['muddy'] }]);
    await page.reload(); await expect.poll(() => page.evaluate(() => window.DOGMAP)).toBeTruthy(); await settled(page); await expect(details(page), 'the draft is gone after posting').toBeHidden(); expect(await page.evaluate(() => localStorage.getItem('ldp-draft'))).toBeFalsy();
  });
  test('needs stars', async ({ page, backend }) => {
    await inAs(page, backend); await openPlace(page, ID); const f = await openPostForm(page); await pastBotTrap(page);
    // nothing to post with until a star is picked, and forcing the form through still saves nothing
    await expect(f.locator('button[type=submit]')).toBeHidden(); await expect(f.locator('textarea')).toBeHidden();
    await f.locator('textarea').evaluate((e) => { e.value = 'no stars'; }); await f.evaluate((e) => e.requestSubmit()); await expect(f).toContainText(/star/i); await settled(page); expect(await backend.sql('select 1 from public.reports')).toEqual([]);
  });
  test('average appears from the third rating; old reports still show; newest first', async ({ page, backend }) => {
    const [a, b, c] = [await backend.user('a@x.com'), await backend.user('b@x.com'), await backend.user('c@x.com')]; await seed(backend, a, { stars: 5, comment: 'first', days: 9 }); await seed(backend, b, { stars: 4, comment: 'second', days: 6 }); await seed(backend, null, { status: 'still_there', comment: 'from the old app', days: 30 });
    await openPlace(page, ID); await expect(rep(page)).toContainText('from the old app'); await expect(rep(page)).toContainText('Still there'); await expect(details(page)).not.toContainText(/4\.5/); await seed(backend, c, { stars: 3, comment: 'third', days: 2 }); await openPlace(page, ID); await expect(details(page)).toContainText(/4(\.0)?\b.*3 (ratings|reviews|visits)|3 (ratings|reviews|visits)/); const t = await rep(page).innerText(); expect(t.indexOf('third')).toBeLessThan(t.indexOf('second')); expect(t.indexOf('second')).toBeLessThan(t.indexOf('first'));
  });
  test('the first post needs the terms, the next one does not ask', async ({ page, backend }) => {
    const u = await inAs(page, backend); await openPlace(page, ID); const f = await openPostForm(page); await pastBotTrap(page); await pick(page, 'stars', 5); await f.locator('textarea').fill('one'); await press(f.getByRole('button', { name: /^post/i }));
    await expect(details(page).locator('a[href*="terms"]').or(page.locator('a[href*="terms.html"]:visible')).first()).toBeVisible(); await settled(page); expect(await backend.sql('select 1 from public.reports')).toEqual([]);
    await submitPost(page); await expect.poll(async () => (await backend.sql('select 1 from public.reports')).length).toBe(1); expect((await backend.sql('select user_id from public.terms_accepted'))).toEqual([{ user_id: u.id }]);
    await openPlace(page, 'P100'); const g = await openPostForm(page); await pastBotTrap(page); await pick(page, 'stars', 5); await g.locator('textarea').fill('two'); await press(g.getByRole('button', { name: /^post/i })); await expect.poll(async () => (await backend.sql('select 1 from public.reports')).length).toBe(2);
  });
});

test.describe('reporting and hiding', () => {
  test('signed out: report a post', async ({ page, backend }) => {
    await seed(backend, await backend.user('bad@x.com'), { comment: 'something rude' }); await openPlace(page, ID); await expect(rep(page)).toContainText('something rude'); await rep(page).getByRole('button', { name: 'Report', exact: true }).first().click();
    const opt = page.locator('input[type=radio][name=why], select[name=why], [data-reason]').locator('visible=true').or(page.locator('label:has(input[name=why])')).first(); await expect(opt).toBeVisible(); await opt.evaluate((e) => e.tagName === 'SELECT' ? (e.selectedIndex = 1, e.dispatchEvent(new Event('change', { bubbles: true }))) : e.click()); const send = page.getByRole('button', { name: /^(send|submit|report)/i }).locator('visible=true').last(); if (!(await backend.sql('select 1 from public.content_flags')).length) await send.click(); await expect.poll(() => backend.sql('select kind from public.content_flags')).toEqual([{ kind: 'report' }]);
  });
  const hide = async (page) => { const post = rep(page).locator('.ri', { hasText: 'from Bad' }); await post.getByRole('button', { name: /Hide this person/ }).click(); await expect(rep(page)).not.toContainText('from Bad'); };
  test('signed out: hide a person, still hidden after reload, undo in the account panel', async ({ page, backend }) => {
    await seed(backend, await backend.user('bad@x.com'), { comment: 'from Bad', nickname: 'Bad' }); await seed(backend, await backend.user('ok@x.com'), { comment: 'from Ok' }); await openPlace(page, ID); await hide(page); await expect(rep(page)).toContainText('from Ok'); await openPlace(page, ID); await expect(rep(page)).toContainText('from Ok'); await expect(rep(page)).not.toContainText('from Bad');
    await closeAll(page); await account(page); await page.getByRole('button', { name: /unhide|show again|undo/i }).first().click(); await openPlace(page, ID); await expect(rep(page)).toContainText('from Bad');
  });
  test('signed in: the list is kept with the account', async ({ page, backend, browser }) => { const bad = await backend.user('bad@x.com'); await seed(backend, bad, { comment: 'from Bad' }); await seed(backend, null, { comment: 'old one', status: 'comment' }); const u = await inAs(page, backend); await openPlace(page, ID); await expect(rep(page)).toContainText('from Bad'); await hide(page); await expect.poll(() => backend.sql('select user_id,blocked_id from public.blocked_users')).toEqual([{ user_id: u.id, blocked_id: bad.id }]); const p = await visitor(browser, backend, u); await openPlace(p, ID); await expect(rep(p)).toContainText('old one'); await expect(rep(p)).not.toContainText('from Bad'); await p.context().close(); });
  test('no Report or Hide on your own post', async ({ page, backend }) => { const u = await inAs(page, backend); await seed(backend, u, { comment: 'mine' }); await openPlace(page, ID); await expect(rep(page)).toContainText('mine'); await expect(rep(page).getByRole('button', { name: /Hide this person/ })).toHaveCount(0); });
});

test.describe('account', () => {
  test('signed out: offers sign-in. Signed in: credit, sign out', async ({ page, backend, browser }) => {
    await open(page); await account(page); await expect(page.getByRole('button', { name: /sign in/i }).locator('visible=true').first()).toBeVisible(); await page.keyboard.press('Escape');
    const u = await backend.user('ann@example.com'); await say(backend, u, 'yes', 5); await say(backend, u, 'yes', 4, 'P100'); const p = await visitor(browser, backend, u); await open(p); await expect.poll(() => p.evaluate(() => window.LDP_AUTH?.signedIn())).toBe(true); await account(p); await expect(p.locator('body')).toContainText(/2\s*places checked/); await p.getByRole('button', { name: /sign out/i }).locator('visible=true').first().click(); await expect.poll(() => p.evaluate(() => window.LDP_AUTH.signedIn())).toBe(false); await p.context().close();
  });
  test('delete my account: only after typing the word; posts, photos, files and login go', async ({ page, backend }) => {
    const u = await inAs(page, backend); await seed(backend, u, { comment: 'mine' }); await backend.addPhoto(u, ID); const o = await backend.user('bob@x.com'); await seed(backend, o, { comment: 'bobs' }); await open(page); await expect.poll(() => page.evaluate(() => window.LDP_AUTH?.signedIn())).toBe(true); await account(page); await page.getByRole('button', { name: /delete my account/i }).locator('visible=true').first().click();
    const box = page.locator('input[type=text]:visible').last(), word = (await page.locator('body').innerText()).match(/type\s+["“']?(\w+)/i)?.[1] || 'DELETE', go = page.getByRole('button', { name: /delete/i }).locator('visible=true').last(); await box.fill('nope'); if (await go.isEnabled()) await go.click(); expect((await backend.sql('select 1 from auth.users')).length).toBe(2); await box.fill(word); await go.click();
    await expect.poll(async () => (await backend.sql('select email from auth.users')).map((r) => r.email)).toEqual(['bob@x.com']); expect((await backend.sql('select comment from public.reports')).map((r) => r.comment)).toEqual(['bobs']); expect(await backend.sql('select 1 from public.photos')).toEqual([]); expect(backend.files.size, 'photo files removed').toBe(0); await expect.poll(() => page.evaluate(() => window.LDP_AUTH.signedIn())).toBe(false);
  });
  test('names show credit, never an email address', async ({ page, backend }) => { const u = await backend.user('private.person@x.com'); await seed(backend, u, { comment: 'hello', nickname: 'Pat', stars: 5 }); await say(backend, u, 'yes', 5); await openPlace(page, ID); await expect(rep(page)).toContainText(/1 place checked|First to confirm/); await expect(page.locator('body')).not.toContainText('private.person'); });
  for (const f of ['delete-account.html', 'terms.html', 'privacy.html']) test(`${f} opens and can be read`, async ({ page }) => { expect(exists(f)).toBe(true); await page.goto('/' + f); await expect(page.locator('h1').first()).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'fits the screen').toBe(true); expect((await page.locator('body').innerText()).length).toBeGreaterThan(200); });
});

test('saved places join up after signing in and follow later changes', async ({ page, backend }) => {
  const u = await backend.user('ann@example.com'); await backend.asAdminSql(`insert into public.saved_places (user_id,list,place_id) values ($1,'fav','P100'),($1,'been','P001')`, [u.id]); await page.addInitScript(() => { if (!localStorage.getItem('ldp-saved')) localStorage.setItem('ldp-saved', JSON.stringify({ fav: { P009: 1 }, want: {}, been: {} })); }); await signedIn(page, backend, u); await open(page);
  await expect.poll(() => page.evaluate(() => { const a = window.LDP_SAVED.all(); return [Object.keys(a.fav).sort(), Object.keys(a.been)]; })).toEqual([['P009', 'P100'], ['P001']]); const db = async () => (await backend.sql('select list,place_id from public.saved_places order by 1,2')).map((r) => r.list + r.place_id); await expect.poll(db).toEqual(['beenP001', 'favP009', 'favP100']);
  await page.evaluate(() => window.LDP_SAVED.set('fav', 'P100', false)); await expect.poll(db).toEqual(['beenP001', 'favP009']); await open(page); await settled(page); expect(await page.evaluate(() => window.LDP_SAVED.has('fav', 'P100')), 'a removed place does not come back').toBe(false);
});

test.describe('alerts for saved places', () => {
  const N = (page) => page.locator('#notices'); const fav = (page) => page.evaluate(() => window.LDP_SAVED.set('fav', 'P009', true)); const loaded = (b) => expect.poll(() => b.log.filter((l) => l.path.endsWith('/rpc/place_stats')).length).toBeGreaterThan(0);
  test('a new warning shows once and can be dismissed', async ({ page, backend }) => {
    const u = await backend.user('a@x.com'); await open(page); await loaded(backend); await fav(page); await open(page); await settled(page); await expect(N(page)).toHaveText(''); await seed(backend, u, { status: 'gate_broken', days: 0 }); await seed(backend, u, { status: 'gate_broken', days: 0, place_id: 'P100' });
    await open(page); await openResultsIfPhone(page); await expect(N(page)).toContainText('Camden Square'); await expect(N(page)).not.toContainText('Stepney'); await N(page).getByRole('button', { name: /dismiss|close|ok|got it/i }).first().click(); await expect(N(page)).not.toContainText('Camden Square'); await open(page); await settled(page); await expect(N(page)).not.toContainText('Camden Square');
  });
  test('a newly approved enclosed place near a favourite', async ({ page, backend }) => {
    await open(page); await loaded(backend); await fav(page); await open(page); await settled(page); const a = await backend.user('a@x.com'); await backend.as(a, (tx) => tx.query(`insert into public.user_places (name,lat,lng,enclosed) values ('Near Field',51.55,-0.13,'yes'),('Far Field',51.35,0.1,'yes'),('Open Field',51.55,-0.131,'no')`)); await open(page); await settled(page); await expect(N(page)).not.toContainText('Near Field'); await backend.asAdminSql('update public.user_places set approved=true'); await open(page); await openResultsIfPhone(page); await expect(N(page)).toContainText('Near Field'); await expect(N(page)).not.toContainText(/Far Field|Open Field/);
  });
});

test.describe('admin tabs', () => {
  const tab = (page, n) => page.locator('.tabs button', { hasText: n });
  test('Flagged: hide the item or dismiss the flag', async ({ page, backend }) => { const bad = await backend.user('bad@x.com'), [r] = await seed(backend, bad, { comment: 'rude one' }); const [{ d }] = await backend.sql(`select coalesce((select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.content_flags'::regclass and contype='c' and pg_get_constraintdef(oid) ~ 'reason' and pg_get_constraintdef(oid) ~ '''[a-z_]+''' limit 1),'''spam''') d`); await backend.asAdminSql(`insert into public.content_flags (kind,item_id,reason) values ('report',$1,$2)`, [String(r.id), d.match(/'([a-z_ ]+)'/)[1]]); await adminIn(page, backend); await tab(page, 'Flagged').click(); await expect(page.locator('main')).toContainText('rude one'); await page.getByRole('button', { name: /^hide/i }).locator('visible=true').first().click(); await expect.poll(() => backend.sql('select hidden from public.reports')).toEqual([{ hidden: true }]); });
  test('Warnings: clear one', async ({ page, backend }) => { await seed(backend, await backend.user('a@x.com'), { status: 'gate_broken' }); await adminIn(page, backend); await tab(page, 'Warnings').click(); await expect(page.locator('main')).toContainText('Camden Square'); await page.getByRole('button', { name: /clear/i }).locator('visible=true').first().click(); await expect.poll(async () => (await backend.sql('select warning from public.place_stats()')).filter((r) => r.warning)).toEqual([]); });
  test('Usage: counts by kind and top places', async ({ page, backend }) => { for (let i = 0; i < 3; i++) await backend.sql(`select public.count_event('open','P009')`); await backend.sql(`select public.count_event('search_empty',null)`); await adminIn(page, backend); await tab(page, 'Usage').click(); await expect(page.locator('main')).toContainText('Camden Square'); await expect(page.locator('main')).toContainText('3'); });
});
