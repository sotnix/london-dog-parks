// The checks every run makes, shared by the website tests (web.spec.mjs) and the Android app run (android-smoke.mjs).
import { expect } from '@playwright/test';

export const isPhone = (page) => page.evaluate(() => matchMedia('(max-width: 760px)').matches);

// Console errors that are not bugs: offline fonts and hosts the test network blocks.
export const ignorable = (text) => /Failed to load resource|ERR_(TUNNEL|NAME|INTERNET|CONNECTION|PROXY)|fonts\.g/i.test(text);

export async function loads(page) {
  await expect(page.locator('#stats')).toContainText(/\d+ dog areas/, { timeout: 30_000 });
  const n = await page.locator('#list li.it').count();
  expect(n, 'list shows the dataset').toBeGreaterThan(100);
  const pins = await page.locator('#map .leaflet-marker-icon, #map path.leaflet-interactive').count();
  expect(pins, 'map shows pins or clusters').toBeGreaterThan(5);
  return { places: n, pins, stats: await page.locator('#stats').innerText() };
}

async function openFiltersIfPhone(page) {
  if (await isPhone(page)) {
    await page.locator('#filtbtn').click();
    await expect(page.locator('#fpanel')).toBeVisible();
  }
}
async function closeFiltersIfPhone(page) {
  if (await isPhone(page)) {
    await page.locator('#fshow').click();
    await expect(page.locator('#fpanel')).toBeHidden();
  }
}

export async function fullyEnclosedFilter(page) {
  const before = await page.locator('#list li.it').count();
  await openFiltersIfPhone(page);
  await page.locator('label.chip', { hasText: 'Fully enclosed' }).click();
  await closeFiltersIfPhone(page);
  await expect.poll(() => page.locator('#list li.it').count()).toBeLessThan(before);
  const after = await page.locator('#list li.it').count();
  expect(after).toBeGreaterThan(20);
  // every result must carry the "fully enclosed" colour
  const dots = await page.$$eval('#list li.it h3 .dot', (els) => [...new Set(els.map((e) => e.getAttribute('style')))]);
  expect(dots, 'only fully enclosed places listed').toEqual(['background:var(--yes)']);
  const stats = await page.locator('#stats').innerText();
  // reset
  await openFiltersIfPhone(page);
  await page.locator('#reset').click();
  await closeFiltersIfPhone(page);
  await expect.poll(() => page.locator('#list li.it').count()).toBe(before);
  return { before, after, stats };
}

export async function searchPlace(page, text = 'Battersea Park') {
  await page.locator('#q').fill(text.slice(0, -2));
  const opt = page.locator('#sugg [role=option], #sugg > *').filter({ hasText: text }).first();
  await expect(opt, `suggestion for ${text}`).toBeVisible();
  await opt.click();
  await expect(page.locator('#stats')).toContainText(/Battersea|near|km/i);
  const first = await page.locator('#list li.it').first().innerText();
  expect(first, 'nearest result shows a distance').toMatch(/km|\bm\b/);
  await page.locator('#qclear').click();
  return { first: first.split('\n').slice(0, 2).join(' · ') };
}

// On phones the results list is a bottom sheet; make sure it is pulled up (it may already be after a filter).
export async function openResultsIfPhone(page) {
  if (!(await isPhone(page))) return;
  const head = page.locator('#rhead');
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await page.waitForTimeout(400); // let the slide-up finish
}

export async function openDetails(page) {
  const item = page.locator('#list li.it').first();
  const name = (await item.locator('h3').innerText()).trim();
  await openResultsIfPhone(page);
  await item.scrollIntoViewIfNeeded();
  await item.click();
  const phoneOrShort = await page.evaluate(() => getComputedStyle(document.getElementById('sheet')).display !== 'none');
  if (phoneOrShort) {
    await expect(page.locator('#sheet')).toBeVisible();
    await expect(page.locator('#sheet h3')).toContainText(name.slice(0, 12));
    await page.locator('#sheet .sh-close').click();
    await expect(page.locator('#sheet')).toBeHidden();
  } else {
    await expect(page.locator('.leaflet-popup')).toBeVisible({ timeout: 10_000 });
  }
  return { name };
}

// Layout problems a person would notice: things wider than the screen, tap targets too small.
export async function layoutAudit(page) {
  return page.evaluate(() => {
    const vw = innerWidth, out = [];
    const wide = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > vw + 2 && getComputedStyle(e).position !== 'fixed' && !e.closest('.leaflet-pane'); });
    if (wide.length) out.push(`${wide.length} elements wider than the screen, e.g. ${wide.slice(0, 3).map((e) => e.id || e.className || e.tagName).join(', ')}`);
    const small = [...document.querySelectorAll('button, a, input, select, [role=option], li.it')].filter((e) => { if (e.matches('label input')) return false; const r = e.getBoundingClientRect(); return r.width && r.height && (r.height < 32 || r.width < 32) && getComputedStyle(e).visibility !== 'hidden'; });
    if (small.length) out.push(`${small.length} visible tap targets under 32px, e.g. ${small.slice(0, 4).map((e) => (e.id ? '#' + e.id : e.tagName.toLowerCase()) + ` ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`).join(', ')}`);
    // search box hint text cut off?
    const q = document.getElementById('q');
    if (q && q.offsetWidth) {
      const cs = getComputedStyle(q), ctx = document.createElement('canvas').getContext('2d');
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = q.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (ctx.measureText(q.placeholder).width > room + 1) out.push(`Search box hint "${q.placeholder}" is cut off (needs ${Math.round(ctx.measureText(q.placeholder).width)}px, has ${Math.round(room)}px)`);
    }
    // more than one visible "my location" button?
    const loc = [...document.querySelectorAll('#here, .locbtn')].filter((e) => e.offsetWidth && getComputedStyle(e).display !== 'none');
    if (loc.length > 1) out.push(`${loc.length} "my location" buttons are visible at once`);
    return out;
  });
}

// Tap whichever "my location" button this screen size shows.
export const locateButton = (page) => page.locator('#here:visible, .locbtn:visible').first();
