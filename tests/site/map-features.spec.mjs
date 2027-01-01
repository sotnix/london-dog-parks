// Spec section 2: the new map page. @feature
import { test, expect, open, openPlace, openLink, details, closeAll, settled, expectCount, count, showFilters, hideFilters, setCheck, setSelect, search, expectOrigin, isPhone, locateButton, openResultsIfPhone, rowIds, visitor, signedIn } from '../lib/fixtures.mjs';
import { PLACES, byId, nearest, W } from '../lib/site-data.mjs';
const enc = (p) => p.enclosed === 'yes', OPEN = PLACES.find((p) => p.kind === 'open_off_lead_space');
const S = (p) => p.safety || {}, n0 = (list) => list.length;
const box = async (l) => { const b = await l.boundingBox(); expect(b, 'on screen').toBeTruthy(); return b; };
const DAY = 864e5, iso = (d) => new Date(Date.now() - d * DAY).toISOString();
const setStats = (page, s) => page.evaluate((s) => window.DOGMAP.setStats(s), s);
const row = (page, id) => page.locator(`#list li.it[data-id="${id}"]`);
const showAll = async (page) => { await openResultsIfPhone(page); };
const view = (page, at, z) => page.evaluate(([a, z]) => window.DOGMAP.map.setView(a, z, { animate: false }), [at, z]);
const drag = async (page, dx = 120, dy = 60) => { const b = await page.locator('#map').boundingBox(), x = b.x + b.width * 0.6, y = b.y + b.height * 0.7; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - dx / 2, y - dy / 2, { steps: 4 }); await page.mouse.move(x - dx, y - dy, { steps: 4 }); await page.mouse.up(); };

test.describe('opening screen', () => {
  test('the map fits London tightly', async ({ page }) => {
    await open(page); await settled(page);
    const r = await page.evaluate(() => { const m = window.DOGMAP.map, a = m.latLngToContainerPoint([51.69, -0.51]), b = m.latLngToContainerPoint([51.29, 0.33]), s = m.getSize(); return { w: (b.x - a.x) / s.x, h: (b.y - a.y) / s.y, l: a.x / s.x, t: a.y / s.y }; });
    expect(Math.max(r.w, r.h), 'London fills the map').toBeGreaterThan(0.68); expect(Math.max(r.w, r.h), 'London is not cut off').toBeLessThan(1.12);
  });
  test('phone: two big buttons until the first search', async ({ page }) => {
    await open(page);
    if (!(await isPhone(page))) return;
    const q = page.locator('#quick'); await expect(q).toBeVisible();
    for (const k of ['near', 'enclosed']) expect((await box(q.locator(`[data-quick=${k}]`))).height).toBeGreaterThanOrEqual(44);
    await q.locator('[data-quick=enclosed]').click(); await expectCount(page, n0(PLACES.filter(enc)));
    await expect(q).toBeVisible(); await q.locator('[data-quick=enclosed]').click(); await expectCount(page, PLACES.length);
    await search(page, 'SE15'); await expectOrigin(page, 'SE15'); await expect(q).toBeHidden();
  });
  test.describe('location allowed', () => {
    test.use({ geolocation: { latitude: 51.4791, longitude: -0.1527 }, permissions: ['geolocation'] });
    test('phone: the big Near me button works and then goes away', async ({ page }) => { await open(page); if (!(await isPhone(page))) return; await page.locator('#quick [data-quick=near]').click(); await expectOrigin(page, 'your location'); await expect(page.locator('#quick')).toBeHidden(); });
  });
});

test.describe('nearest fully enclosed card', () => {
  const ocs = Object.entries(W.OUTCODES).filter(([, [a, b]]) => a > 51.4 && a < 51.6 && b > -0.3 && b < 0.1).map(([k, [lat, lng]]) => ({ k, near: nearest({ lat, lng }) })).filter((o) => !o.near.slice(0, 4).some((p) => p.group));
  const no = ocs.find((o) => !enc(o.near[0]) && o.near.find(enc).access === 'free'), yes = ocs.find((o) => enc(o.near[0]));
  const card = (page) => page.locator('#nearenc');
  test('shows the right place, its distance, and opens it', async ({ page }) => {
    await open(page); await expect(card(page)).toBeHidden();
    await search(page, no.k); await expectOrigin(page, no.k); await showAll(page);
    const want = no.near.find(enc); await expect(card(page)).toContainText('Nearest fully enclosed'); await expect(card(page)).toContainText(want.name); await expect(card(page)).toContainText(new RegExp(`${want.km.toFixed(1)} ?km|${Math.round(want.km * 1000)} ?m`));
    await page.locator('#nearenc').getByText(want.name).first().click(); await expect(details(page)).toContainText(want.name);
  });
  test('hidden when the first result is already enclosed', async ({ page }) => { await open(page); await search(page, yes.k); await expectOrigin(page, yes.k); await showAll(page); await expect(page.locator('#list li.it').first()).toBeVisible(); await expect(card(page)).toBeHidden(); });
  test('keeps to the other filters, and hides when none match', async ({ page }) => {
    await open(page); await search(page, no.k); await expectOrigin(page, no.k);
    await setCheck(page, 'f_public', false); await hideFilters(page); await showAll(page);
    const left = no.near.filter((p) => p.kind !== 'public_dog_area'), want = left.find(enc);
    if (left[0].id === want.id) await expect(card(page)).toBeHidden(); else await expect(card(page)).toContainText(want.name);
    await setCheck(page, 'f_paid', false); await hideFilters(page); await expect(card(page), 'only open spaces left').toBeHidden();
  });
});

test.describe('safety box', () => {
  const sb = (page) => details(page).locator('.safety');
  test('shows lowest fence, widest gap, gate, road side and year', async ({ page }) => {
    await openPlace(page, 'P122'); await expect(sb(page)).toContainText('117'); await expect(sb(page)).toContainText('18.5');
    await openPlace(page, 'P009'); await expect(sb(page)).toContainText('86'); await expect(sb(page)).toContainText('170'); await expect(sb(page)).toContainText('Not measured'); await expect(sb(page)).toContainText(new RegExp(String(S(byId.P009).as_of || 'Measured').replace(/[-–]/g, '.')));
  });
  test('says "Not measured" instead of guessing', async ({ page }) => { const p = PLACES.find((p) => enc(p) && !S(p).fence_min_cm && !S(p).gap_max_cm && !p.details?.fence); await openPlace(page, p.id); await expect(sb(page)).toContainText('Not measured'); await expect(sb(page)).not.toContainText(/null|undefined|NaN|\b0 cm/); });
  test('small-dog line only when the record has one', async ({ page }) => {
    const none = PLACES.find((p) => enc(p) && !p.small_dog_safe), some = PLACES.find((p) => p.small_dog_safe === 'Caution');
    await openPlace(page, none.id); await expect(sb(page)).toBeVisible(); await expect(sb(page)).not.toContainText(/small.dog/i); await openPlace(page, some.id); await expect(sb(page)).toContainText(/small.dog/i);
  });
  test('comes first, then fact check, photos, comments', async ({ page }) => {
    await openPlace(page, 'P009'); for (const c of ['facts', 'pho', 'rep']) await expect(details(page).locator(`.${c}[data-id="P009"]`)).toHaveCount(1);
    const order = await details(page).evaluate((r) => [...r.querySelectorAll('.safety,.facts,.pho,.rep')].map((e) => ['safety', 'facts', 'pho', 'rep'].find((c) => e.classList.contains(c)))); expect(order).toEqual(['safety', 'facts', 'pho', 'rep']);
  });
});

test.describe('safety filters', () => {
  const T = { f_fence: (v) => (p) => S(p).fence_min_cm == null ? null : S(p).fence_min_cm >= v, f_gap: (v) => (p) => S(p).gap_max_cm == null ? null : S(p).gap_max_cm <= v };
  const split = (fs) => { const yes = [], unk = []; for (const p of PLACES) { const r = fs.map((f) => f(p)); // recorded as not fenced: fails a fence filter outright, so it is not one of the unknowns
    if (r.includes(false) || (p.enclosed === 'no' && fs.length)) continue; (r.includes(null) ? unk : yes).push(p); } return { yes, unk }; };
  const unknowns = async (page, n) => { await hideFilters(page); await showAll(page); if (n) await expect(page.locator('#unknowns')).toContainText(new RegExp(`\\b${n} more places? ha(ve|s) no information`)); else await expect(page.locator('#unknowns')).toBeHidden(); };
  for (const [id, v] of [['f_fence', 100], ['f_fence', 120], ['f_fence', 150], ['f_gap', 10], ['f_gap', 8]]) test(`${id} ${v}`, async ({ page }) => { await open(page); await expect(page.locator('#unknowns')).toBeHidden(); await setSelect(page, id, String(v)); const w = split([T[id](v)]); await expectCount(page, w.yes.length); await unknowns(page, w.unk.length); });
  test('together, with unknowns shown and marked, and reset', async ({ page }) => {
    await open(page); await setSelect(page, 'f_fence', '120'); await setSelect(page, 'f_gap', '10'); const w = split([T.f_fence(120), T.f_gap(10)]); await expectCount(page, w.yes.length); await unknowns(page, w.unk.length);
    await page.locator('#unknowns [data-show-unknown]').click(); await expectCount(page, w.yes.length + w.unk.length); await expect(page.locator('#list li.it', { hasText: 'Not recorded' }).first()).toBeVisible();
    await showFilters(page); await page.locator(await isPhone(page) ? '#freset' : '#reset').click(); await expectCount(page, PLACES.length); await expect(page.locator('#f_fence')).toHaveValue(''); await unknowns(page, 0);
  });
  test('double gate', async ({ page }) => { await open(page); await setCheck(page, 'f_dgate', true); await expectCount(page, n0(PLACES.filter((p) => S(p).double_gate))); await unknowns(page, n0(PLACES.filter((p) => !S(p).double_gate && p.enclosed !== 'no'))); });
  test('a feature filter also says how many have no information', async ({ page }) => { await open(page); await setCheck(page, 'ft_water', true); await expectCount(page, n0(PLACES.filter((p) => p.features.includes('water')))); await hideFilters(page); await showAll(page); await expect(page.locator('#unknowns')).toContainText(/\d+ more places? ha(ve|s) no information/); });
});

test.describe('list rows, pins and live numbers', () => {
  const ST = { reviews: 4, stars: 4.3, secure: 4, confirms: 3, last_confirmed: iso(20), warning: null, warning_at: null, photo: null };
  test('stars, confirmation and warnings appear and go away', async ({ page }) => {
    await open(page); await showAll(page); await setCheck(page, 'f_paid', false); await hideFilters(page); await showAll(page);
    await setStats(page, { P009: ST }); await expect(row(page, 'P009')).toContainText('4.3'); await expect(row(page, 'P009')).toContainText(/Confirmed fenced/);
    await setStats(page, { P009: { ...ST, stars: null, confirms: 0, last_confirmed: null, warning: 'gate_broken', warning_at: iso(2) } });
    await expect(row(page, 'P009')).not.toContainText(/4\.3|null|Confirmed fenced/); await expect(row(page, 'P009')).toContainText(/gate|reported/i);
    expect(await page.evaluate(() => window.DOGMAP.stats('P009').warning)).toBe('gate_broken'); expect(await page.evaluate(() => window.DOGMAP.data().find((d) => d.id === 'P009').enclosed), 'the record itself is unchanged').toBe('yes');
  });
  test('a pin with a live warning stands out; enclosed pins are larger than others', async ({ page }) => {
    await open(page); await settled(page); await view(page, [byId.P009.lat, byId.P009.lng], 16); const pin = page.locator(`#map .leaflet-marker-icon[title="${byId.P009.name}"]`); await expect(pin).toBeVisible(); await expect(pin).not.toHaveClass(/warn/);
    await setStats(page, { P009: { ...ST, warning: 'gate_broken', warning_at: iso(1) } }); await expect(pin).toHaveClass(/warn/); await setStats(page, { P009: ST }); await expect(pin).not.toHaveClass(/warn/);
    const w = (await box(pin.locator('i').first())).width; const o = PLACES.find((p) => p.enclosed === 'unknown' && !nearest(p).slice(1, 3).some((x) => x.km < 0.3)); await view(page, [o.lat, o.lng], 16); expect((await box(page.locator(`#map .leaflet-marker-icon[title="${o.name.replace(/"/g, '\\"')}"] i`).first())).width).toBeLessThan(w);
  });
  test('every row has a picture: a photo, or a small drawing, never an empty box', async ({ page, backend }) => {
    const a = await backend.user('ann@example.com'); const ph = await backend.addPhoto(a, 'P009'); await open(page); await showAll(page);
    expect(await page.locator('#list li.it').evaluateAll((l) => l.filter((e) => !e.querySelector('.thumb')).length), 'rows with no .thumb').toBe(0);
    expect(await page.locator('#list .thumb').evaluateAll((l) => l.filter((e) => !(e.matches('img,svg,canvas') || e.querySelector('img,svg,canvas') || /url\(/.test(getComputedStyle(e).backgroundImage))).length), 'empty boxes').toBe(0);
    await setStats(page, { P009: { ...ST, photo: backend.url + '/storage/v1/object/public/photos/' + ph.path.replace('.jpg', '.t.jpg') } }); const img = row(page, 'P009').locator('img'); await img.scrollIntoViewIfNeeded(); await expect.poll(() => img.evaluate((e) => e.naturalWidth)).toBeGreaterThan(0);
  });
  test('areas in one park share a row that opens out; counts stay places', async ({ page }) => {
    const g = PLACES.filter((p) => p.group?.id && p.group.id === byId.P082.group?.id), ids = g.map((p) => p.id); await open(page); await showAll(page);
    expect(await count(page)).toBe(PLACES.length); expect((await rowIds(page)).filter((i) => ids.includes(i)).length).toBe(1); expect((await rowIds(page)).length).toBeLessThan(PLACES.length);
    const b = page.locator('#list li', { has: page.locator('[data-group]') }).filter({ hasText: byId.P082.group.name.split(' ')[0] }).locator('[data-group]').first(); await expect(b).toContainText(`${g.length - 1} more area`); await b.click();
    await expect.poll(async () => (await rowIds(page)).filter((i) => ids.includes(i)).length).toBe(g.length); await expect(details(page), 'opening out does not open a place').toBeHidden();
  });
});

test.describe('saved places', () => {
  const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('ldp-saved')));
  test('heart on a row, three lists in the details, filter, kept after reload', async ({ page }) => {
    await open(page); await page.evaluate(() => { window.ev = 0; addEventListener('ldpsaved', () => window.ev++); }); await showAll(page);
    const id = (await rowIds(page))[0], h = row(page, id).locator(`[data-save="${id}"]`); await h.click(); await expect(details(page), 'the heart does not open the place').toBeHidden();
    expect(Object.keys((await store(page)).fav)).toEqual([id]); expect(Math.abs((await store(page)).fav[id] - Date.now())).toBeLessThan(60_000); expect(await page.evaluate(() => window.ev)).toBeGreaterThan(0);
    await openPlace(page, 'P009'); await details(page).locator('[data-save="P009"]').first().click(); for (const n of ['Want to try', 'Been']) await details(page).getByText(n, { exact: true }).first().click();
    await expect.poll(async () => { const s = await store(page); return [!!s.want.P009, !!s.been.P009]; }).toEqual([true, true]);
    await open(page); const chip = async (n) => { await showFilters(page); await page.locator('#f_saved').getByText(n, { exact: true }).click(); };
    await chip('Been'); await expectCount(page, 1); await hideFilters(page); expect(await rowIds(page)).toEqual(['P009']); await chip('All'); await expectCount(page, PLACES.length);
  });
  test('the LDP_SAVED interface', async ({ page }) => {
    await open(page); const r = await page.evaluate(() => { const S = window.LDP_SAVED; let ev = 0; addEventListener('ldpsaved', () => ev++); S.set('want', 'P001', true); const a = S.has('want', 'P001'), f = S.has('fav', 'P001'); S.set('want', 'P001', false); const b = S.has('want', 'P001'); S.replace({ fav: { P002: 5 }, want: {}, been: {} }); return { a, f, b, all: S.all(), ev }; });
    expect(r).toEqual({ a: true, f: false, b: false, all: { fav: { P002: 5 }, want: {}, been: {} }, ev: 3 });
  });
  for (const [n, v] of [['broken text', '{oops'], ['the wrong shape', '[1,2]'], ['null', 'null'], ['a place that no longer exists', '{"fav":{"ZZZ":1,"O010":2},"want":{},"been":{}}']]) test(`survives ${n} in storage`, async ({ page }) => { await page.addInitScript((v) => localStorage.setItem('ldp-saved', v), v); await open(page); await expectCount(page, PLACES.length); await showAll(page); await page.locator('#list [data-save]').first().click(); expect(Object.keys((await store(page)).fav).length).toBeGreaterThan(0); });
});

test.describe('search this area', () => {
  const b = (page) => page.locator('#sarea');
  test('never appears by itself', async ({ page }) => { await open(page); await settled(page); await expect(b(page)).toBeHidden(); await search(page, 'SE15'); await expectOrigin(page, 'SE15'); await settled(page); await expect(b(page)).toBeHidden(); await openPlace(page, 'P009'); await settled(page); await expect(b(page)).toBeHidden(); await closeAll(page); await setCheck(page, 'f_paid', false); await hideFilters(page); await settled(page); await expect(b(page)).toBeHidden(); });
  test('after moving the map: limits to the view, nearest to its centre first, and clears', async ({ page }) => {
    await open(page); await settled(page); await view(page, [51.5, -0.15], 13); await settled(page); await drag(page); await expect(b(page)).toBeVisible(); await settled(page);
    await b(page).click();
    const v = await page.evaluate(() => { const m = window.DOGMAP.map, x = m.getBounds(), c = m.getCenter(); return { s: x.getSouth(), n: x.getNorth(), w: x.getWest(), e: x.getEast(), lat: c.lat, lng: c.lng }; });
    const inView = nearest(v, PLACES.filter((p) => p.lat > v.s && p.lat < v.n && p.lng > v.w && p.lng < v.e)); expect(inView.length).toBeGreaterThan(2); await expectCount(page, inView.length); await showAll(page); if (!inView[0].group) expect((await rowIds(page))[0]).toBe(inView[0].id);
    await page.getByRole('button', { name: /clear|whole|all of london|remove/i }).and(page.locator(':not(#qclear)')).locator('visible=true').first().click(); await expectCount(page, PLACES.length);
  });
});

test.describe('outlines, links and words', () => {
  const drawn = (page, ring) => page.evaluate((r) => { let n = 0; window.DOGMAP.map.eachLayer((l) => { if (!(l instanceof L.Polygon)) return; const a = l.getLatLngs().flat(3); if (a.length && Math.abs(a[0].lat - r[0]) < 1e-5 && Math.abs(a[0].lng - r[1]) < 1e-5) n++; }); return n; }, ring[0]);
  test('outlines are drawn from zoom 15 only', async ({ page }) => { const id = Object.keys(W.OUTLINES || {}).find((i) => byId[i].enclosed === 'yes'); expect(id).toBeTruthy(); await open(page); await settled(page); const p = byId[id], r = W.OUTLINES[id]; await view(page, [p.lat, p.lng], 16); await expect.poll(() => drawn(page, r)).toBeGreaterThan(0); await view(page, [p.lat, p.lng], 13); await expect.poll(() => drawn(page, r)).toBe(0); });
  test('an old id still opens the merged place', async ({ page }) => { await openLink(page, 'O010'); await expect(details(page)).toContainText("Hopkins' Field"); });
  test('Share gives the place page; a visitor place keeps its map link', async ({ page, backend }) => {
    await page.addInitScript(() => { navigator.share = async (o) => { window.shared = o.url; }; }); await openPlace(page, 'P099'); await details(page).locator('[data-share]').click(); await expect.poll(() => page.evaluate(() => window.shared)).toBe('https://sotnix.github.io/london-dog-parks/place/shandy-park-dog-area/');
    const a = await backend.user('ann@example.com'); await backend.as(a, (tx) => tx.query(`insert into public.user_places (name,lat,lng) values ('Ann Field',51.5,-0.1)`)); await backend.asAdminSql('update public.user_places set approved=true'); await openPlace(page, 'U1'); await details(page).locator('[data-share]').click(); await expect.poll(() => page.evaluate(() => window.shared)).toMatch(/#p=U1$/);
  });
  test('the number of places in "About this data" is right', async ({ page }) => { await open(page); await expect(page.locator('#results')).toContainText(`${PLACES.length} places`); });
  test('Supabase unreachable: safety box, filters and saving still work', async ({ page, backend }) => { backend.down = true; await openPlace(page, 'P009'); await expect(details(page).locator('.safety')).toContainText('86'); await details(page).locator('[data-save="P009"]').first().click(); expect(await page.evaluate(() => window.LDP_SAVED.has('fav', 'P009'))).toBe(true); await closeAll(page); await setSelect(page, 'f_fence', '120'); await expectCount(page, n0(PLACES.filter((p) => S(p).fence_min_cm >= 120))); });
  test('phone: new controls are big enough to tap', async ({ page }) => {
    await openPlace(page, 'P009'); if (!(await isPhone(page))) return;
    const small = (sel) => page.locator(sel).evaluateAll((l) => l.filter((e) => e.offsetWidth && (e.getBoundingClientRect().height < 43.5 || e.getBoundingClientRect().width < 43.5)).map((e) => `${e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label')} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`));
    await expect(details(page).locator('.facts button').first()).toBeVisible(); expect(await small('#sheet [data-save], #sheet .facts button')).toEqual([]); await closeAll(page); await showAll(page); expect((await small('#list [data-save], #list [data-group], #account')).slice(0, 5)).toEqual([]);
  });
});

test.describe('usage counts', () => {
  const sent = (b) => b.log.filter((l) => l.path.endsWith('/rpc/count_event')).map((l) => Object.values(JSON.parse(l.body)).filter((x) => x != null && x !== '').join(':'));
  test('counts what was done, never what was typed', async ({ page, backend }) => {
    await open(page); await search(page, 'zzsecretzz'); await expect(page.locator('#sugg [role=alert]')).toBeVisible(); await search(page, 'SE15'); await expectOrigin(page, 'SE15'); await openPlace(page, 'P009');
    await expect.poll(() => sent(backend)).toEqual(expect.arrayContaining(['search_empty', 'search_ok', 'open:P009'])); expect(JSON.stringify(backend.log)).not.toMatch(/zzsecretzz|SE15/); expect((await backend.sql(`select n::int from public.usage_daily where kind='open' and key='P009'`))[0].n).toBe(1);
    expect(await page.evaluate(() => document.cookie)).toBe('');
  });
  test('Do Not Track sends nothing', async ({ page, backend }) => { await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1' })); await openPlace(page, 'P009'); expect(await page.evaluate(() => typeof window.LDP_COUNT)).toBe('function'); await settled(page); await expect.poll(() => backend.log.some((l) => l.path.endsWith('/reports'))).toBe(true); expect(sent(backend)).toEqual([]); });
});
