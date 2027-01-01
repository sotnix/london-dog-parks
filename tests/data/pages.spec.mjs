// Spec section 4: a page for every place and borough, for search engines and shared links. @feature
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { PLACES, byId, ALIASES, ROOT, exists, read, W } from '../lib/site-data.mjs';
const SITE = 'https://sotnix.github.io/london-dog-parks/';
const un = (s) => s.replace(/&#0?39;|&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (h) => un(h.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
const meta = (h, k) => { const t = (h.match(/<meta\b[^>]*>/g) || []).find((m) => new RegExp(`(name|property)="${k}"`).test(m)); return t && un(t.match(/content="([^"]*)"/)?.[1] || ''); };
const page = (p) => read(`place/${p.slug}/index.html`);
test.beforeEach(() => expect(exists('place'), 'place pages exist').toBe(true));

test('every place has a complete page', () => {
  for (const p of PLACES) {
    const h = page(p), t = text(h), url = `${SITE}place/${p.slug}/`;
    expect(un(h.match(/<title>([^<]*)/)[1]), p.id).toContain(p.name); expect(t, p.id).toContain(p.name); expect(meta(h, 'description')?.length, p.id + ' description').toBeGreaterThan(40);
    expect(h.match(/rel="canonical"[^>]*href="([^"]+)"/)?.[1] || h.match(/href="([^"]+)"[^>]*rel="canonical"/)?.[1], p.id).toBe(url);
    for (const k of ['og:title', 'og:description', 'og:url', 'twitter:card']) expect(meta(h, k), `${p.id} ${k}`).toBeTruthy(); expect(meta(h, 'og:image'), p.id).toMatch(/^https:\/\/sotnix\.github\.io\/london-dog-parks\/.+\.png$/);
    expect(h, p.id + ' map link').toContain(`../../#p=${p.id}`); expect(h, p.id + ' directions').toMatch(new RegExp(`destination=${p.lat}(,|%2C)${p.lng}`));
    const ld = (h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g) || []).map((s) => JSON.parse(s.replace(/<\/?script[^>]*>/g, ''))); expect(ld.length, p.id).toBeGreaterThan(0); expect(JSON.stringify(ld), p.id).not.toMatch(/aggregateRating|"review"|ratingValue/i); expect(JSON.stringify(ld), p.id).toContain(JSON.stringify(p.name).slice(1, -1));
    expect(t, p.id).not.toMatch(/\bundefined\b|\bNaN\b|\bnull\b|\[object/); expect(h.match(/<h1/g)?.length, p.id + ' h1').toBe(1); expect(t, p.id).toMatch({ yes: /fully enclosed/i, likely: /likely/i, partial: /part(ly|ial)/i, no: /not (enclosed|fenced)/i, unknown: /not recorded/i }[p.enclosed]);
    for (const k of ['fence_min_cm', 'gap_max_cm']) if (p.safety?.[k]) expect(t, `${p.id} ${k}`).toContain(String(p.safety[k])); if (!p.safety?.fence_min_cm) expect(t, p.id).toMatch(/Not (measured|recorded)/i);
  }
});
test('titles and descriptions are not all the same', () => { expect(new Set(PLACES.map((p) => page(p).match(/<title>([^<]*)/)[1])).size).toBe(PLACES.length); expect(new Set(PLACES.map((p) => meta(page(p), 'description'))).size).toBeGreaterThan(PLACES.length * 0.9); });
// A place on a border, or whose borough is not confirmed, sits in its own section (id h-edge) of each borough it names, and is not counted there.
const unsure = (b) => /\bborder\b|\/|\(verify\)/i.test(b);
test('borough pages list the right places, enclosed first', () => {
  const idx = text(read('borough/index.html')); for (const p of PLACES) if (!unsure(p.borough)) expect(idx, p.borough).toContain(p.borough);
  const dirs = fs.readdirSync(path.join(ROOT, 'borough')).filter((d) => exists(`borough/${d}/index.html`)); const seen = new Map(), edges = new Set();
  const listed = (h, d) => { const o = [...new Set([...h.matchAll(/href="[^"]*place\/([a-z0-9-]+)\//g)].map((m) => m[1]))].map((s) => PLACES.find((p) => p.slug === s)); expect(o.every(Boolean), d + ' links').toBe(true); return o; };
  for (const d of dirs) {
    const h = read(`borough/${d}/index.html`), [main, edge = ''] = h.split('id="h-edge"'), order = listed(main, d), name = un(h.match(/<h1>Dog parks in ([^<]*)/)[1]);
    for (const p of listed(edge, d)) { expect(unsure(p.borough), `${d}: ${p.id} is not on a border`).toBe(true); expect(p.borough, d).toContain(name.replace(/\s*\(.*\)$/, '')); edges.add(p.id); }
    const mine = PLACES.filter((p) => p.borough === name && !unsure(p.borough)); if (mine.length) seen.set(name, d);
    expect(new Set(order.map((p) => p.id)), d).toEqual(new Set(mine.map((p) => p.id)));
    const e = order.map((p) => p.enclosed === 'yes'); expect(e.lastIndexOf(true), d + ': enclosed first').toBe(e.filter(Boolean).length - 1);
    if (mine.length) expect(text(h), d).toContain(`${mine.length} place${mine.length === 1 ? '' : 's'}, ${mine.filter((p) => p.enclosed === 'yes').length} fully enclosed`);
    expect(h).toMatch(/terms\.html/); expect(h).toMatch(/privacy\.html/);
  }
  for (const p of PLACES) expect(unsure(p.borough) ? edges.has(p.id) : seen.has(p.borough), `${p.id} ${p.borough}`).toBe(true);
});
test('every link between pages works', () => {
  const miss = new Set(); for (const d of ['place', 'borough']) for (const f of fs.readdirSync(path.join(ROOT, d), { recursive: true })) { if (!String(f).endsWith('.html')) continue; const at = path.join(d, String(f)); for (const m of read(at).matchAll(/(?:href|src)="([^"#?]*)[^"]*"/g)) { if (!m[1] || /^(https?:|mailto:|data:|tel:|\/\/)/.test(m[1])) continue; let t = path.join(path.dirname(at), m[1]); if (m[1].endsWith('/') || t === '.') t = path.join(t, 'index.html'); if (!exists(t)) miss.add(`${at} -> ${m[1]}`); } } expect([...miss].slice(0, 10)).toEqual([]);
});
test('sitemap, robots and share picture', () => {
  const urls = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]); expect(new Set(urls).size).toBe(urls.length); for (const p of PLACES) expect(urls).toContain(`${SITE}place/${p.slug}/`);
  for (const u of urls) { expect(u.startsWith(SITE), u).toBe(true); const f = u.slice(SITE.length).replace(/[#?].*/, ''); expect(exists(f === '' || f.endsWith('/') ? f + 'index.html' : f), u).toBe(true); } expect(urls.join()).not.toMatch(/admin/); expect(read('robots.txt')).toContain(SITE + 'sitemap.xml');
  const png = fs.readFileSync(path.join(ROOT, 'share.png')); expect(png.subarray(1, 4).toString()).toBe('PNG'); expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(1200); expect(png.length).toBeLessThan(1_500_000);
});
test('no page for a removed place; its old address leads to the new one', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'place')).filter((d) => exists(`place/${d}/index.html`)), slugs = new Set(PLACES.map((p) => p.slug)), extra = dirs.filter((d) => !slugs.has(d)); expect(extra.length).toBe(Object.keys(ALIASES).length);
  for (const d of extra) { const h = read(`place/${d}/index.html`); expect(h).toMatch(/http-equiv="refresh"/i); expect(Object.values(ALIASES).some((id) => h.includes(byId[id].slug)), d).toBe(true); }
});
test('the pages are up to date, and --check notices when they are not', () => {
  const run = (cwd) => spawnSync('node', ['scripts/build-pages.mjs', '--check'], { cwd, encoding: 'utf8' }); const r = run(ROOT); expect(r.status, r.stdout + r.stderr).toBe(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldp-')); execFileSync('sh', ['-c', 'tar -C "$0" --exclude=./.git --exclude=node_modules --exclude=./tests --exclude=./android-app --exclude=./t -cf - . | tar -C "$1" -xf -', ROOT, dir]); fs.symlinkSync(path.join(ROOT, 't'), path.join(dir, 't')); expect(run(dir).status, 'the copy is fine').toBe(0); fs.appendFileSync(path.join(dir, `place/${PLACES[0].slug}/index.html`), '<!-- x -->'); expect(run(dir).status, 'a changed page is noticed').not.toBe(0); fs.rmSync(dir, { recursive: true });
});
test('the Android app gets the new site files but not the place pages', () => { const www = path.join(ROOT, 'android-app', 'www'), has = (f) => fs.existsSync(path.join(www, f)); for (const f of ['index.html', 'outlines.js', 'usage.js', 'terms.html', 'privacy.html', 'delete-account.html', 'data.js', 'community.js']) expect(has(f), f).toBe(true); expect(has('place')).toBe(false); });
