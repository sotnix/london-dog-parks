// Test set-up for the website: local Leaflet instead of the CDN, the local Supabase instead of the live one, nothing else reachable.
import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startBackend } from './backend.mjs';
import { ROOT, PLACES } from './site-data.mjs';
import { ignorable, isPhone } from '../checks.mjs';
export { expect };
export * from '../checks.mjs';
export { hasVisits } from './backend.mjs';

const NM = path.join(ROOT, 'android-app', 'node_modules');
const CDN = { 'leaflet.min.css': 'leaflet/dist/leaflet.css', 'leaflet.min.js': 'leaflet/dist/leaflet.js', 'leaflet.markercluster.js': 'leaflet.markercluster/dist/leaflet.markercluster.js', 'MarkerCluster.css': 'leaflet.markercluster/dist/MarkerCluster.css' };

export const test = base.extend({
  reportsConfig: [{}, { option: true }], // extra keys for window.REPORTS
  worker: [async ({}, use) => { const b = await startBackend(); await use(b); await b.close(); }, { scope: 'worker' }],
  // a clean database and storage for every test
  backend: async ({ worker }, use) => { await worker.reset(); await use(worker); },
  context: async ({ context, backend, reportsConfig }, use) => { await wire(context, backend, reportsConfig); await use(context); },
  page: async ({ page }, use, info) => {
    watch(page);
    await use(page);
    if (info.status === info.expectedStatus) { expect(page.strays, 'nothing outside the test servers is contacted').toEqual([]); expect(page.errors, 'no JavaScript errors').toEqual([]); }
  },
});
export function watch(page) {
  page.errors = []; page.strays = [];
  page.on('pageerror', (e) => page.errors.push(process.env.STACKS ? e.stack : e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !ignorable(m.text())) page.errors.push(m.text()); });
  page.on('request', (r) => { const h = new URL(r.url()).hostname; if (/supabase\.co$/.test(h)) page.strays.push(r.url()); });
}
export async function wire(context, backend, extra = {}) {
  await context.route((u) => !['localhost', '127.0.0.1'].includes(u.hostname) && /^https?:/.test(u.protocol), async (route) => {
    const u = new URL(route.request().url()), f = CDN[path.basename(u.pathname)];
    if (u.hostname === 'cdnjs.cloudflare.com' && f) return route.fulfill({ path: path.join(NM, f), contentType: f.endsWith('.css') ? 'text/css' : 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
    return route.abort();
  });
  await context.route('**/reports-config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: `window.REPORTS=${JSON.stringify({ url: backend.url, key: 'sb_publishable_test', ...extra })};` }));
}

// another visitor in their own browser
export async function visitor(browser, backend, user, opts = {}) {
  const ctx = await browser.newContext(opts);
  await wire(ctx, backend);
  if (user) await signedIn(ctx, backend, user);
  const page = await ctx.newPage(); watch(page);
  return page;
}
export async function signedIn(target, backend, user, key = 'ldp-auth') {
  const s = JSON.stringify(await backend.sessionFor(user));
  await target.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded-' + k)) { sessionStorage.setItem('seeded-' + k, 1); localStorage.setItem(k, v); } }, [key, s]);
}

let n = 0;
export async function open(page, hash = '', file = '') {
  await page.goto(`/${file}?t=${++n}${hash}`);
  await expect(page.locator('#stats')).toContainText(/\d+ dog area/);
}
export const count = async (page) => Number((await page.locator('#stats').innerText()).match(/(\d+)\s*dog area/)?.[1]);
export const expectCount = (page, want, msg) => expect.poll(() => count(page), msg).toBe(want);
export const details = (page) => page.locator('#sheet.open, .leaflet-popup').last();
// wait until the map has stopped moving
export const settled = (page) => page.evaluate(() => new Promise((done) => {
  const m = window.DOGMAP.map; let last = '', since = performance.now();
  const tick = () => { const s = m.getZoom() + '|' + m.getCenter(), now = performance.now(); if (s !== last || document.querySelector('.leaflet-zoom-anim')) { last = s; since = now; } if (now - since > 350) done(); else requestAnimationFrame(tick); };
  tick();
}));
// A shared link, as a visitor follows it. Only the tests about links use this, so a link fault does not hide every other result.
export async function openLink(page, id) { await open(page, '#p=' + id); await expect(details(page)).toBeVisible(); await settled(page); await expect(details(page), 'still open once the map has stopped').toBeVisible(); return details(page); }
// The same place opened from the page, for tests about what is inside it.
export async function openPlace(page, id) { await open(page); await settled(page); await expect.poll(() => page.evaluate((i) => window.DOGMAP.open(i), id)).toBe(true); await expect(details(page)).toBeVisible(); await settled(page); return details(page); }
export async function closeDetails(page) {
  const d = details(page);
  await d.locator('.sh-close, .leaflet-popup-close-button').first().click();
  await expect(d).toBeHidden();
}
// for tests where closing is not the point
export const closeAll = async (page) => { await page.evaluate(() => window.DOGMAP.closeOverlays()); await expect(details(page)).toBeHidden(); };
export async function showFilters(page) {
  if (await isPhone(page)) { if (await page.locator('#fpanel').isHidden()) { await page.locator('#filtbtn').click(); await expect(page.locator('#fpanel')).toBeVisible(); } return; }
  // on a wide screen most filters sit in a collapsed "More filters" block
  if (await page.locator('#more').evaluate((e) => !e.open)) await page.locator('#more > summary').click();
}
export async function hideFilters(page) { if (await isPhone(page) && await page.locator('#fpanel').isVisible()) { await page.locator('#fshow').click(); await expect(page.locator('#fpanel')).toBeHidden(); } }
export async function setCheck(page, id, on) {
  await showFilters(page);
  const box = page.locator('#' + id);
  if (await box.isChecked() !== on) await page.locator(`label:has(#${id})`).click();
  await expect(box).toBeChecked({ checked: on });
}
export async function setSelect(page, id, v) { await showFilters(page); await page.locator('#' + id).selectOption(v); }
export async function search(page, text) { await page.locator('#q').fill(text); await page.locator('#q').press('Enter'); }
export async function expectOrigin(page, re) { await expect(page.locator('#stats')).toContainText(/Nearest to/); await expect(page.locator('#stats')).toContainText(re); }
// forms ignore anything sent within 3 seconds of opening (a bot trap): move the page's clock on instead of waiting
export const pastBotTrap = (page) => page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 5000; });
export const toast = (page) => page.locator('#toast');
export const rowIds = (page) => page.locator('#list li.it').evaluateAll((l) => l.map((e) => e.dataset.id));
export const total = PLACES.length;

// ---------- posting ----------
export const signInBox = (page) => page.getByRole('dialog', { name: /sign in/i });
// The way to write something about a place: the "I was here" form of spec section 3 (.visit), or the older comment form.
export const postForm = (page) => details(page).locator('form.visit, .visit form, .rep details form').first();
export async function openPostForm(page) {
  const d = details(page), f = d.locator('.visit, .rep details').first();
  await f.waitFor({ state: 'attached' });
  await d.evaluate((root) => { const v = root.querySelector('.visit') || root.querySelector('.rep details form'); for (let e = v; e && e !== root; e = e.parentElement) if (e.tagName === 'DETAILS' && !e.open) e.querySelector('summary').click(); });
  return postForm(page);
}
export async function agreeTerms(page) { const t = page.locator('input[type=checkbox][name*=terms], input[type=checkbox][id*=terms], label:has(a[href*="terms"]) input[type=checkbox]').locator('visible=true').first(); if (await t.count() && !(await t.isChecked())) await t.check({ force: true }); }
const RATING = { stars: '.stars', secure: '.shd' }; // the two rows of the form; the inputs' names are generated
export const visitInput = (page, name, value) => details(page).locator(`.visit ${RATING[name]} input[value="${value}"]`).first();
export async function pick(page, name, value) { const i = visitInput(page, name, value); await i.evaluate((e) => (e.closest('label') || document.querySelector(`label[for="${e.id}"]`) || e).click()); await expect(i).toBeChecked(); }
export const submitPost = async (page) => { await agreeTerms(page); await press(postForm(page).getByRole('button', { name: /^post/i })); };
// by keyboard: on a wide screen the button may be outside the map (map.spec.mjs checks that separately)
export const press = async (b) => { await expect(b).toBeEnabled(); await b.focus(); await b.press('Enter'); };
export const rep = (page) => details(page).locator('.rep');
