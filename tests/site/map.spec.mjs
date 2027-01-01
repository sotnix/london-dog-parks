// What the map page already did before the 2027 features: it must keep working.
import { test, expect, open, count, expectCount, details, openPlace, openLink, closeDetails, closeAll, showFilters, hideFilters, setCheck, setSelect, search, expectOrigin, isPhone, locateButton, openResultsIfPhone, rowIds, toast, settled, signedIn, openPostForm, pick, postForm } from '../lib/fixtures.mjs';
import { PLACES, byId, nearest, km, W } from '../lib/site-data.mjs';

const HERE = { latitude: 51.4791, longitude: -0.1527 }, O = { lat: HERE.latitude, lng: HERE.longitude };
const kmIn = (t) => Number(t.match(/([\d.]+)\s*km/)?.[1]);

test.describe('near me', () => {
  test.describe('allowed', () => {
    test.use({ geolocation: HERE, permissions: ['geolocation'] });
    test('sorts by distance from the visitor', async ({ page }) => {
      await open(page);
      await locateButton(page).click();
      await expectOrigin(page, /your location/);
      await expect(page.locator('#pickbar')).toBeHidden();
      const near = nearest(O);
      await expect(page.locator('#list li.it').first()).toContainText(`${near[0].km.toFixed(1)} km`);
      const kms = (await page.locator('#list li.it').allInnerTexts()).slice(0, 15).map(kmIn);
      expect(kms).toEqual([...kms].sort((a, b) => a - b));
      expect(await count(page)).toBe(PLACES.length);
    });
  });
  test('refused: asks to tap the map, and the tap works', async ({ page }) => {
    await open(page);
    await locateButton(page).click();
    await expect(page.locator('#pickbar')).toBeVisible();
    await expect(page.locator('#pickbar')).toContainText(/tap the map/i);
    const m = await page.locator('#map').boundingBox();
    await page.mouse.click(m.x + m.width * 0.08, m.y + m.height * 0.85);
    await expectOrigin(page, /your location/);
    await expect(page.locator('#pickbar')).toBeHidden();
  });
  test('refused: Cancel leaves the map as it was', async ({ page }) => {
    await open(page);
    await locateButton(page).click();
    await page.locator('#pickcancel').click();
    await expect(page.locator('#pickbar')).toBeHidden();
    await expect(page.locator('#stats')).not.toContainText('Nearest to');
  });
});

test.describe('search', () => {
  const station = W.PLACES.find((p) => p[0] === 'Baker Street station');
  for (const [what, text, label, at] of [
    ['postcode district', 'SE15', 'SE15', W.OUTCODES.SE15], ['full postcode, lower case', 'se15 4qn', 'SE15', W.OUTCODES.SE15],
    ['area', 'Brixton', 'Brixton', null], ['borough', 'Hackney', 'Hackney', null], ['station', station[0], station[0], [station[1], station[2]]]]) {
    test(`by ${what}`, async ({ page }) => {
      await open(page);
      await search(page, text);
      await expectOrigin(page, label);
      await expect(page.locator('#q')).toHaveValue(new RegExp(label));
      if (at) await expect(page.locator('#list li.it').first()).toContainText(`${nearest({ lat: at[0], lng: at[1] })[0].km.toFixed(1)} km`);
      await expectCount(page, PLACES.length);
      await page.locator('#qclear').click();
      await expect(page.locator('#stats')).not.toContainText('Nearest to');
    });
  }
  test('no result explains what to try, and shows typed text safely', async ({ page }) => {
    await open(page);
    await search(page, '<img src=x onerror=window.hacked=1>');
    await expect(page.locator('#sugg [role=alert]')).toContainText('No match for "<img src=x onerror=window.hacked=1>"');
    expect(await page.evaluate(() => window.hacked)).toBeUndefined();
    await expectCount(page, PLACES.length);
  });
  test('the keyboard picks a suggestion', async ({ page }) => {
    await open(page);
    await page.locator('#q').fill('Batter');
    await expect(page.locator('#sugg [role=option]').first()).toBeVisible();
    const second = await page.locator('#sugg [role=option] span').nth(2).innerText();
    await page.locator('#q').press('ArrowDown'); await page.locator('#q').press('ArrowDown');
    await expect(page.locator('#sugg [aria-selected=true]')).toContainText(second);
    await page.locator('#q').press('Enter');
    await expectOrigin(page, second);
  });
});

test.describe('filters', () => {
  const free = (p) => p.kind === 'public_dog_area', trust = (p) => p.trust || p.confidence;
  const CASES = [
    ['f_public', false, (p) => !free(p)], ['f_paid', false, (p) => p.kind !== 'private_secure_field'], ['f_open', false, (p) => p.kind !== 'open_off_lead_space'],
    ['f_t_high', false, (p) => trust(p) !== 'high'], ['f_t_medium', false, (p) => trust(p) !== 'medium'], ['f_t_low', false, (p) => trust(p) !== 'low'],
    ['f_outside', false, (p) => !/\((Essex|Herts|Surrey|Kent)\)|^Buckinghamshire/.test(p.borough)]];
  test('fence, type, trust and outside-London filters give the right numbers', async ({ page }) => {
    await open(page);
    await showFilters(page);
    for (const [v, f] of [['yes', (p) => p.enclosed === 'yes'], ['likely', (p) => ['yes', 'likely'].includes(p.enclosed)], ['all', () => true]]) {
      await page.locator(`label:has(input[name=enc][value=${v}])`).click();
      await expectCount(page, PLACES.filter(f).length, 'fence ' + v);
    }
    for (const [id, on, f] of CASES) {
      await setCheck(page, id, on);
      await expectCount(page, PLACES.filter(f).length, id);
      await setCheck(page, id, !on);
    }
    await expectCount(page, PLACES.length, 'all filters back');
  });
  test('"Must have" features and borough keep the places that have them', async ({ page }) => {
    await open(page);
    for (const k of ['small_dog_safe', 'small_dog_area', 'agility', 'water', 'lit', 'parking']) {
      await setCheck(page, 'ft_' + k, true);
      await expectCount(page, PLACES.filter((p) => p.features.includes(k)).length, k);
      await setCheck(page, 'ft_' + k, false);
    }
    await setSelect(page, 'f_borough', 'Camden');
    await expectCount(page, PLACES.filter((p) => p.borough === 'Camden').length);
    await setCheck(page, 'f_paid', false); await setCheck(page, 'f_public', false); await setCheck(page, 'f_open', false);
    await expectCount(page, 0);
    await hideFilters(page); await openResultsIfPhone(page);
    await expect(page.locator('#list')).toContainText('No dog areas match');
  });
  test('distance, widen and reset', async ({ page }) => {
    await open(page);
    const oc = Object.entries(W.OUTCODES).find(([, [lat, lng]]) => { const n = nearest({ lat, lng }); return n[0].km > 1.1 && n[0].km < 1.9 && lat > 51.4 && lat < 51.6; });
    await search(page, oc[0]);
    await expectOrigin(page, oc[0]);
    const near = nearest({ lat: oc[1][0], lng: oc[1][1] }), within = (k) => near.filter((p) => p.km <= k).length;
    await setSelect(page, 'f_dist', '5');
    await expectCount(page, within(5));
    await setSelect(page, 'f_dist', '1');
    await hideFilters(page);
    await expectCount(page, 0);
    await expect(page.locator('#hint')).toContainText('Nothing this close');
    await page.locator('#hint [data-widen="2"]').click();
    await expectCount(page, within(2));
    await expect(page.locator('#stats')).toContainText('within 2 km');
    await showFilters(page);
    await page.locator(await isPhone(page) ? '#freset' : '#reset').click();
    await expectCount(page, PLACES.length);
    await expect(page.locator('#f_dist')).toHaveValue('');
  });
});

test.describe('place links and details', () => {
  test('a shared #p= link opens that place with its facts', async ({ page }) => {
    const d = await openLink(page, 'P009'), p = byId.P009;
    await expect(d).toContainText(p.name);
    await expect(d).toContainText(p.details.fence);
    await expect(d.locator('a', { hasText: 'Directions' })).toHaveAttribute('href', new RegExp(`destination=${p.lat},${p.lng}`));
    await d.locator('summary', { hasText: 'Sources' }).click();
    await expect(d.locator('details.more a').first()).toHaveAttribute('href', /^https?:/);
  });
  test('a shared link leaves the map zoomed in on the place', async ({ page }) => {
    for (const id of ['P009', 'P100']) {
      await openLink(page, id); await settled(page);
      const at = await page.evaluate(() => { const m = window.DOGMAP.map, c = m.getCenter(); return { zoom: m.getZoom(), lat: c.lat, lng: c.lng }; });
      expect(at.zoom).toBeGreaterThanOrEqual(15);
      expect(km(at, byId[id]), 'map centre is near the place').toBeLessThan(1.5);
    }
  });
  test('details can still be closed after opening "Sources and how sure we are"', async ({ page }) => {
    const d = await openPlace(page, 'P009');
    await d.locator('summary', { hasText: 'Sources' }).click();
    await settled(page);
    await closeDetails(page);
  });
  test('the whole form for writing about a place can be reached on screen', async ({ page, backend }) => {
    await signedIn(page, backend, await backend.user('ann@example.com'));
    await openPlace(page, 'P009'); await openPostForm(page); await pick(page, 'stars', 4); await settled(page);
    const b = postForm(page).locator('button[type=submit]'); await b.scrollIntoViewIfNeeded();
    const seen = await b.evaluate((e) => { const r = e.getBoundingClientRect(), m = document.getElementById('app').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { onScreen: y > 0 && y < innerHeight, clear: e.contains(document.elementFromPoint(x, y)), pageMoved: document.getElementById('map').scrollTop !== 0 || m.top < 0 }; });
    expect(seen).toEqual({ onScreen: true, clear: true, pageMoved: false });
  });
  test('an unknown or broken link just shows the map', async ({ page }) => {
    for (const h of ['#p=NOPE', '#p=%3Cscript%3E', '#nonsense']) {
      await open(page, h);
      await expect(details(page)).toBeHidden();
    }
  });
  test('a link cut off in the middle of a character causes no error', async ({ page }) => { await open(page, '#p=%E0%A4%A'); await expect(details(page)).toBeHidden(); });
  test('Share copies or shares a link to the place', async ({ page }) => {
    await page.addInitScript(() => { navigator.share = async (o) => { window.shared = o; }; });
    const d = await openPlace(page, 'P009');
    await d.locator('[data-share]').click();
    await expect.poll(() => page.evaluate(() => window.shared?.url)).toMatch(/^https:\/\/sotnix\.github\.io\/london-dog-parks\/.+/);
    expect(await page.evaluate(() => window.shared.title)).toBe(byId.P009.name);
  });
  test('without a share menu the link is copied', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'share', { value: undefined }); });
    const d = await openPlace(page, 'P009');
    await d.locator('[data-share]').click();
    await expect(toast(page)).toContainText('Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('https://sotnix.github.io/london-dog-parks/');
  });
  test('a pin on the map opens its place', async ({ page }) => {
    await open(page);
    await page.evaluate(([a, b]) => window.DOGMAP.map.setView([a, b], 16, { animate: false }), [byId.P009.lat, byId.P009.lng]);
    await settled(page);
    await page.evaluate(([a, b]) => window.DOGMAP.map.setView([a, b], 16, { animate: false }), [byId.P009.lat, byId.P009.lng]);
    await page.locator(`#map .leaflet-marker-icon[title="${byId.P009.name.replace(/"/g, '\\"')}"]`).click();
    await expect(details(page)).toContainText(byId.P009.name);
  });
});

test.describe('Back button and Escape', () => {
  test('Escape closes the open place', async ({ page }) => {
    await openLink(page, 'P009');
    await page.keyboard.press('Escape');
    await expect(details(page)).toBeHidden();
  });
  test('Back closes the open place and stays on the page (phone)', async ({ page }) => {
    await open(page);
    test.skip(!(await isPhone(page)), 'on a wide screen details are a bubble on the map');
    await openLink(page, 'P009');
    const u = page.url();
    await page.goBack();
    await expect(details(page)).toBeHidden();
    expect(page.url().split('#')[0]).toBe(u.split('#')[0]);
  });
  test('close the filters panel, then the results list (phone)', async ({ page }) => {
    await open(page);
    test.skip(!(await isPhone(page)), 'phone only');
    for (const how of ['Escape', 'Back']) {
      const go = () => how === 'Back' ? page.goBack() : page.keyboard.press('Escape');
      await openResultsIfPhone(page);
      await page.locator('#filtbtn').click();
      await expect(page.locator('#fpanel')).toBeVisible();
      await go();
      await expect(page.locator('#fpanel'), how).toBeHidden();
      await go();
      await expect(page.locator('#rhead'), how).toHaveAttribute('aria-expanded', 'false');
    }
    await expect(page.locator('#stats')).toContainText('dog areas');
  });
  test('Escape closes the search suggestions', async ({ page }) => {
    await open(page);
    await page.locator('#q').fill('Batter');
    await expect(page.locator('#sugg')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#sugg')).toBeHidden();
  });
});

test('works with the keyboard alone', async ({ page }) => {
  await open(page);
  await page.locator('#q').focus();
  if (await isPhone(page)) {
    await page.locator('#rhead').focus(); await page.keyboard.press('Enter');
    await expect(page.locator('#rhead')).toHaveAttribute('aria-expanded', 'true');
  } else {
    await page.locator('input[name=enc][value=all]').focus(); await page.keyboard.press('ArrowLeft');
    await expectCount(page, PLACES.filter((p) => ['yes', 'likely'].includes(p.enclosed)).length);
    await page.locator('#more > summary').focus(); await page.keyboard.press('Enter');
    await page.locator('#f_open').focus(); await page.keyboard.press('Space');
    await expect(page.locator('#f_open')).not.toBeChecked();
  }
  const li = page.locator('#list li.it').first();
  await li.focus(); await page.keyboard.press('Enter');
  await expect(details(page)).toBeVisible();
});

test.describe('dark mode', () => {
  test.use({ colorScheme: 'dark' });
  test('dark background and readable text', async ({ page }) => {
    const d = await openPlace(page, 'P009');
    const low = await d.evaluate((root) => {
      const rgb = (c) => { const x = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
      const lum = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bg = (e) => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c[3] > 200) return c; } return [255, 255, 255]; };
      const out = { panel: lum(bg(root.querySelector('.place'))), bad: [] };
      for (const e of root.querySelectorAll('h3,.note,.tag,.btn,a,button,label,summary,b,.msg')) {
        if (!e.offsetWidth || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
        const a = lum(rgb(getComputedStyle(e).color)), b = lum(bg(e)), c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (c < 3) out.bad.push(`${e.className || e.tagName} "${e.textContent.trim().slice(0, 30)}" ${c.toFixed(1)}:1`);
      }
      return out;
    });
    expect(low.panel).toBeLessThan(0.1);
    test.info().annotations.push(...low.bad.map((d) => ({ type: 'suggestion', description: 'Low contrast in dark mode: ' + d })));
    expect.soft(low.bad.length, 'text under 3:1 contrast: ' + low.bad.join('; ')).toBe(0);
  });
});

test.describe('phone on its side', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  test('list beside the map, details in a side panel', async ({ page }) => {
    await open(page);
    await expect(page.locator('#results')).toBeVisible(); await expect(page.locator('#map')).toBeVisible();
    await page.locator('#list li.it').first().click();
    await expect(page.locator('#sheet')).toBeVisible();
    const s = await page.locator('#sheet').boundingBox();
    expect(s.x).toBeGreaterThan(300); expect(s.y + s.height).toBeLessThanOrEqual(391);
    await page.locator('#sheet .sh-close').click();
    await expect(page.locator('#sheet')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
  });
});

test('Supabase unreachable: map, search, filters and facts still work, nothing covers the map', async ({ page, backend }) => {
  backend.down = true;
  const d = await openPlace(page, 'P009');
  await expect(d).toContainText(byId.P009.details.fence);
  await closeAll(page);
  await expect(page.locator('#map .leaflet-marker-icon').first()).toBeVisible();
  await search(page, 'SE15');
  await expectOrigin(page, 'SE15');
  await page.locator('#qclear').click();
  await showFilters(page);
  await page.locator('label:has(input[name=enc][value=yes])').click();
  await expectCount(page, PLACES.filter((p) => p.enclosed === 'yes').length);
  await hideFilters(page);
  const covered = await page.evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + 40); return !e.closest('#map'); });
  expect(covered, 'map is not covered').toBe(false);
});

test('copy results and load your own data (computer only)', async ({ page, context }) => {
  await open(page);
  test.skip(await isPhone(page), 'computer only');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('#copy').click();
  await expect(toast(page)).toContainText(`Copied ${PLACES.length} rows`);
  expect((await page.evaluate(() => navigator.clipboard.readText())).split('\n')[0]).toContain('id,kind,name');
  await page.locator('details.dev summary').click();
  await page.locator('#paste').fill('id,name,lat,lon,enclosed\nX1,"Test, field",51.5,-0.1,yes');
  await page.locator('#load').click();
  await expectCount(page, 1);
  expect(await rowIds(page)).toEqual(['X1']);
  await page.locator('#paste').fill('nonsense'); await page.locator('#load').click();
  await expect(page.locator('#loadmsg')).toContainText('Could not read that');
});
