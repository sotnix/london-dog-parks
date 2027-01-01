// Reads the site's data files the way a browser would, for working out expected results independently of the page's code.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
export const ROOT = path.resolve(import.meta.dirname, '..', '..');
export function loadWindow(...files) {
  const window = {}; const ctx = vm.createContext({ window });
  for (const f of files) { const p = path.join(ROOT, f); if (fs.existsSync(p)) vm.runInContext(fs.readFileSync(p, 'utf8'), ctx); }
  return window;
}
export const exists = (f) => fs.existsSync(path.join(ROOT, f));
export const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
export const W = loadWindow('data.js', 'outlines.js', 'places.js');
export const PLACES = JSON.parse(JSON.stringify(W.DOGPARKS));
export const byId = Object.fromEntries(PLACES.map((p) => [p.id, p]));
export const ALIASES = { ...W.PLACE_ALIASES };
export function km(a, b) { const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); }
export const nearest = (o, list = PLACES) => list.map((p) => ({ ...p, km: km(o, p) })).sort((a, b) => a.km - b.km);
