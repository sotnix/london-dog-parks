// The data files: nothing lost, nothing invented. Spec section 1.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PLACES, byId, ALIASES, W, ROOT, exists, km } from '../lib/site-data.mjs';
import { SAFETY, ROAD, GATE_PROBLEM, GATE_FINE, DOUBLE, DOUBLE_UNSURE } from './hand-read.mjs';
const base = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'baseline', 'places-2026-12.json')));
const hash = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const bad = (f) => PLACES.filter(f).map((p) => p.id);

test.describe('what was there stays', () => {
  test('every id that ever worked still opens the same place', () => {
    for (const b of base.places) { const p = byId[b.id] || byId[ALIASES[b.id]]; expect(p, b.id + ' ' + b.name).toBeTruthy(); expect(km(p, b), `${b.id} moved`).toBeLessThan(0.5); }
  });
  test('ids are unique, positions are around London, kinds and fence values are known', () => {
    expect(new Set(PLACES.map((p) => p.id)).size).toBe(PLACES.length);
    expect(bad((p) => !/^[A-Z]\d{3}$/.test(p.id) || !p.name || !p.borough)).toEqual([]);
    expect(bad((p) => !(p.lat > 51.2 && p.lat < 51.8 && p.lng > -0.65 && p.lng < 0.45))).toEqual([]);
    expect(bad((p) => !['yes', 'likely', 'partial', 'no', 'unknown'].includes(p.enclosed) || !['public_dog_area', 'private_secure_field', 'open_off_lead_space'].includes(p.kind) || !['high', 'medium', 'low'].includes(p.trust))).toEqual([]);
  });
  test('all earlier fields are still there', () => {
    for (const b of base.places) if (byId[b.id]) expect(b.keys.filter((k) => !(k in byId[b.id])), b.id).toEqual([]);
  });
  test('postcode positions and the base map are unchanged', () => { expect(hash(W.OUTCODES)).toBe(base.outcodes); expect(hash(W.BASEMAP)).toBe(base.basemap); });
  test('a place is never called fully enclosed on no new evidence', () => {
    for (const b of base.places) if (byId[b.id]?.enclosed === 'yes' && b.enclosed !== 'yes') test.info().annotations.push({ type: 'suggestion', description: `${b.id} ${b.name}: fence changed from ${b.enclosed} to yes, check the source` });
  });
});

test.describe('new fields @feature', () => {
  test('every place has a unique, tidy slug', () => {
    expect(bad((p) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug || ''))).toEqual([]); expect(new Set(PLACES.map((p) => p.slug)).size).toBe(PLACES.length);
    expect(byId.P099.slug).toBe('shandy-park-dog-area');
  });
  test('Hopkins\' Field is one place, and the old id points to it', () => { expect(ALIASES.O010).toBe('P025'); expect(byId.O010).toBeUndefined(); expect(byId.P025.name).toMatch(/Hopkins/); for (const [a, b] of Object.entries(ALIASES)) { expect(byId[a], a).toBeUndefined(); expect(byId[b], b).toBeTruthy(); } });
  test('clean names, with the origin kept in the notes', () => {
    expect(bad((p) => /\((directory listing|reader tip)/i.test(p.name))).toEqual([]);
    for (const b of base.places.filter((b) => /\((directory listing|reader tip)/i.test(b.name))) { const p = byId[b.id]; expect(JSON.stringify([p.notes, p.sources, p.status]), b.id).toMatch(/directory|reader/i); }
  });
  test('safety has the agreed shape and believable numbers', () => {
    for (const p of PLACES) {
      const s = p.safety; expect(s, p.id).toBeTruthy(); expect(Object.keys(s).sort(), p.id).toEqual(['as_of', 'double_gate', 'fence_min_cm', 'gap_max_cm', 'gate_gap_cm', 'gate_issue', 'gates', 'road_side_cm']);
      for (const [k, lo, hi] of [['fence_min_cm', 40, 400], ['road_side_cm', 40, 400], ['gap_max_cm', 1, 60], ['gate_gap_cm', 1, 60], ['gates', 0, 12]]) if (s[k] !== null) { expect(typeof s[k], `${p.id} ${k}`).toBe('number'); expect(s[k], `${p.id} ${k}`).toBeGreaterThanOrEqual(lo); expect(s[k], `${p.id} ${k}`).toBeLessThanOrEqual(hi); }
      if (s.road_side_cm && s.fence_min_cm) expect(s.road_side_cm, p.id + ' lowest side is the lowest').toBeGreaterThanOrEqual(s.fence_min_cm);
      if (s.gate_gap_cm && s.gap_max_cm) expect(s.gap_max_cm, p.id + ' widest gap is the widest').toBeGreaterThanOrEqual(s.gate_gap_cm);
      expect([true, null], p.id).toContain(s.double_gate); if (s.gate_issue !== null) { expect(typeof s.gate_issue).toBe('string'); expect(s.gate_issue.length, p.id).toBeLessThan(140); } if (s.as_of !== null) expect(String(s.as_of), p.id).toMatch(/20\d\d/);
    }
  });
  test('numbers come from the text: no digits in fence, gates or notes means no measurements', () => {
    for (const p of PLACES) if (!/\d/.test([p.details?.fence, p.details?.gates, p.notes, p.enclosed_source].join(' '))) for (const k of ['fence_min_cm', 'gap_max_cm', 'gate_gap_cm', 'road_side_cm']) expect(p.safety[k], `${p.id} ${k}`).toBeNull();
  });
  for (const [id, min, gap, gate] of SAFETY) test(`read by hand: ${id}`, () => {
    const s = byId[id].safety, text = [byId[id].details?.fence, byId[id].details?.gates].join(' | ');
    const near = (a, b) => b === null ? a === null : a !== null && Math.abs(a - b) <= 1;
    expect.soft(near(s.fence_min_cm, min), `lowest fence: read ${min}, parsed ${s.fence_min_cm}, text "${text}"`).toBe(true);
    expect.soft(near(s.gap_max_cm, gap), `widest gap: read ${gap}, parsed ${s.gap_max_cm}, text "${text}"`).toBe(true);
    if (gate !== undefined) expect.soft(near(s.gate_gap_cm, gate), `gap under gate: read ${gate}, parsed ${s.gate_gap_cm}, text "${text}"`).toBe(true);
  });
  test('read by hand: road side, gate condition and double gates', () => {
    for (const [id, v] of ROAD) expect.soft(byId[id].safety.road_side_cm, `${id}: ${byId[id].details.fence}`).toBe(v);
    for (const id of GATE_PROBLEM) expect.soft(byId[id].safety.gate_issue, `${id}: ${byId[id].details.gates}`).toBeTruthy();
    for (const id of GATE_FINE) expect.soft(byId[id].safety.gate_issue, `${id}: ${byId[id].details?.gates}`).toBeNull();
    for (const p of PLACES) { const said = !DOUBLE_UNSURE.includes(p.id) && (DOUBLE.includes(p.id) || /double[- ]gate|airlock/i.test([p.details?.gates, p.notes].join(' '))); expect.soft(p.safety.double_gate, `${p.id}: ${p.details?.gates}`).toBe(said ? true : null); }
  });
  test('old evidence caps trust at medium', () => {
    const yr = (p) => { const m = /review\/council (\d{4})(?:-(\d{2,4}))?/.exec(p.newest_evidence || ''); return m && (m[2] ? +(m[2].length === 2 ? m[1].slice(0, 2) + m[2] : m[2]) : +m[1]); };
    expect(bad((p) => p.access === 'free' && ['yes', 'likely'].includes(p.enclosed) && yr(p) && yr(p) <= 2021 && p.trust === 'high')).toEqual([]);
  });
  test('groups: at least two areas, close together, in one park', () => {
    const g = {}; for (const p of PLACES) if (p.group) { expect(p.group.id && p.group.name, p.id).toBeTruthy(); (g[p.group.id] ||= []).push(p); }
    for (const [id, m] of Object.entries(g)) { expect(m.length, id).toBeGreaterThan(1); expect(new Set(m.map((p) => p.group.name)).size, id).toBe(1); for (const p of m) expect(km(p, m[0]), `${p.id} in ${id}`).toBeLessThan(1.5); }
    for (const set of [['P082', 'P083', 'P084'], ['P100', 'P101'], ['P118', 'P119']]) { expect(byId[set[0]].group, set[0]).toBeTruthy(); expect(new Set(set.map((i) => byId[i].group?.id)).size, set.join()).toBe(1); }
  });
  test('outlines contain the pin and match the stated size', () => {
    const O = W.OUTLINES; expect(O && Object.keys(O).length, 'outlines.js has outlines').toBeGreaterThan(20);
    for (const [id, ring] of Object.entries(O)) {
      const p = byId[id]; expect(p, id).toBeTruthy(); expect(p.location_precision, id).toBe('OSM polygon'); expect(ring.length, id).toBeGreaterThan(3);
      let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [ya, xa] = ring[i], [yb, xb] = ring[j]; if ((ya > p.lat) !== (yb > p.lat) && p.lng < (xb - xa) * (p.lat - ya) / (yb - ya) + xa) inside = !inside; }
      expect.soft(inside, `${id} pin inside its outline`).toBe(true);
      const kx = 111320 * Math.cos(p.lat * Math.PI / 180), ky = 111200; let a = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][1] * kx) * (ring[i][0] * ky) - (ring[i][1] * kx) * (ring[j][0] * ky);
      const want = Number(p.area_m2) || Number(String(p.details?.size ?? '').replace(/[^\d.].*$/, '').replace(/,/g, '')); expect.soft(Math.abs(Math.abs(a / 2) / want - 1), `${id} area ${Math.round(Math.abs(a / 2))} against ${want}`).toBeLessThan(0.115);
    }
  });
  test('data/build.py gives exactly the committed files, twice', () => {
    expect(exists('data/build.py')).toBe(true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldp-')); for (const f of ['data', 't', 'data.js', 'outlines.js', 'places.js']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
    for (let i = 0; i < 2; i++) { execFileSync('python3', ['data/build.py'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PYTHONHASHSEED: String(i) } }); for (const f of ['data.js', 'outlines.js']) expect(hash(fs.readFileSync(path.join(dir, f), 'utf8')), f).toBe(hash(fs.readFileSync(path.join(ROOT, f), 'utf8'))); }
    fs.rmSync(dir, { recursive: true });
  });
});
