#!/usr/bin/env node
// Writes one page per place and per borough, plus sitemap.xml and robots.txt, from data.js and outlines.js.
//   node scripts/build-pages.mjs            write the pages
//   node scripts/build-pages.mjs --check    write nothing; fail if the pages on disk are out of date
// For trying it out elsewhere: --data <folder with data.js> and --out <folder to write to> (--out defaults to --data).
// Same data in, same files out: no dates or random values come from the computer running it.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://sotnix.github.io/london-dog-parks/';
const NEARBY = 5;

// ---- options and data ----
const args = process.argv.slice(2);
const opts = { check: false, data: null, out: null };
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--check') opts.check = true;
  else if ((args[i] === '--data' || args[i] === '--out') && args[i + 1]) opts[args[i].slice(2)] = path.resolve(args[++i]);
  else fail(`Unknown option "${args[i]}". Use --check, --data <folder> or --out <folder>.`);
}
const dataDir = opts.data || path.resolve(HERE, '..');
const outDir = opts.out || dataDir;

function fail(msg) { console.error('build-pages: ' + msg); process.exit(1); }

function loadGlobals(dir) {
  const ctx = { window: {} };
  for (const f of ['data.js', 'outlines.js']) {
    const file = path.join(dir, f);
    if (!fs.existsSync(file)) fail(`${file} not found.`);
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx, { filename: f });
  }
  // round-trip so everything is a plain object of this realm
  return JSON.parse(JSON.stringify({ places: ctx.window.DOGPARKS || [], aliases: ctx.window.PLACE_ALIASES || {}, outlines: ctx.window.OUTLINES || {} }));
}
const { places, aliases, outlines } = loadGlobals(dataDir);

const byId = new Map(), slugs = new Set();
for (const p of places) {
  if (byId.has(p.id)) fail(`id ${p.id} is used twice in data.js.`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug || '')) fail(`${p.id} (${p.name}) has no valid slug: ${JSON.stringify(p.slug)}. Run python3 data/build.py first.`);
  if (slugs.has(p.slug)) fail(`slug ${p.slug} is used twice in data.js.`);
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) fail(`${p.id} (${p.name}) has no position.`);
  byId.set(p.id, p); slugs.add(p.slug);
}
if (!places.length) fail('data.js holds no places.');

// ---- small helpers ----
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON inside <script>: no "<", ">" or "&" survives, so the text can never close the tag
const json = o => JSON.stringify(o).replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const isUrl = u => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
const host = u => new URL(u).hostname.replace(/^www\./, '');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // not localeCompare: that can differ between computers
const byName = (a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.id, b.id);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const slugify = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const cap = s => s.replace(/^./, c => c.toUpperCase());
const thousands = n => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
const has = v => v !== null && v !== undefined && v !== '';
function distKm(a, b) {
  const r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lng - a.lng) * r;
  const h = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
const fmtKm = k => (k < 0.1 ? 'under 100 m' : k < 0.95 ? `${Math.round(k * 10) * 100} m` : `${k.toFixed(1)} km`);

// ---- wording, matching the map ----
const KIND = { public_dog_area: 'Dog area', private_secure_field: 'Paid secure field', open_off_lead_space: 'Open off-lead space' };
const ENC = {
  yes: ['Fully enclosed', 'Recorded as fenced all the way round.'],
  likely: ['Likely enclosed', 'A source suggests a fence, but nobody has confirmed every side and gate.'],
  partial: ['Partly enclosed', 'There is some fencing, but not all the way round.'],
  no: ['Not enclosed', 'There is no fence all the way round. Dogs can leave the area.'],
  unknown: ['Fence not recorded', 'None of our sources says whether this area is fenced.'],
};
const enc = p => ENC[p.enclosed] ? p.enclosed : 'unknown';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const human = s => String(s)
  .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => (MON[mo - 1] ? `${+d} ${MON[mo - 1]} ${y}` : m))
  .replace(/\b(\d{4})-(\d{2})(?![\d-])/g, (m, y, mo) => (MON[mo - 1] ? `${MON[mo - 1]} ${y}` : `${y}–${mo}`))
  .replace(/\b(\d{4})-(\d{4})\b/g, '$1–$2');
const SRC = { OSM: ['OpenStreetMap', 'https://www.openstreetmap.org/'], DP: ['DogPack'], LDS: ['Londog'] };
const SMALL = { yes: 'Recorded as suitable', caution: 'Take care', no: 'Recorded as not suitable' };
const small = p => SMALL[String(p.small_dog_safe || '').toLowerCase()];
const approx = p => /^(approx|directory)/i.test(p.location_precision || '');
const pinText = p => {
  if (/^directory/i.test(p.location_precision)) return 'This pin comes from a directory listing and may not be exact.';
  const from = (/\((.+)\)/.exec(p.location_precision) || [])[1];
  return `The pin is approximate${from ? ` (${from})` : ''}. Look for the dog area when you arrive.`;
};
const planned = p => /planned/i.test(p.status || '');
function statusText(p) {
  const s = String(p.status || '').trim();
  if (!s || /^not checked$/i.test(s)) return 'Not checked';
  if (planned(p)) return 'Planned, and may have opened since. Not confirmed.';
  if (/^site unreachable$/i.test(s)) return 'Its website did not respond when we checked.';
  if (/^unclear$/i.test(s)) return 'Unclear: we could not confirm it still takes bookings.';
  if (/^booking page reachable$/i.test(s)) return 'Its booking page was working when we checked.';
  if (/^live\b/i.test(s)) return 'Its website was working when we checked' + (/\((.+)\)/.test(s) ? ` (${/\((.+)\)/.exec(s)[1]}).` : '.');
  return human(s);
}
const statusAlert = p => planned(p) || /unreachable|unclear|close/i.test(p.status || '');
function evidence(p) {
  const parts = String(p.newest_evidence || '').split(/;\s*(?=review\/council|map edit|website checked)/).map(x => x.trim()).filter(Boolean);
  const labels = [[/^review\/council (.+)$/, 'Review or council page'], [/^map edit (.+)$/, 'OpenStreetMap edit'], [/^website checked (\S+): (.+)$/, 'Website checked']];
  if (!parts.length) return [['Newest evidence', null]];
  return parts.map(x => {
    for (const [re, label] of labels) { const m = re.exec(x); if (m) return [label, human(m[1]) + (m[2] ? `. ${m[2]}` : '')]; }
    return ['Evidence', human(x)];
  });
}
function size(p) {
  const v = String(p.details?.size ?? '').trim();
  if (!v) return null;
  if (p.kind === 'private_secure_field' && !/[a-z]\s*$/i.test(v.replace(/\(.*?\)/g, ''))) return v === '1' ? '1 acre' : `${v} acres`; // paid-field sizes are listed in acres
  return /^\d+(\.\d+)?$/.test(v) ? `About ${thousands(Math.round(+v))} m²` : human(v);
}
const price = p => p.price || (p.access === 'paid' ? null : 'Free');
const cm = v => (has(v) ? `${v} cm` : null);

// ---- boroughs ----
// "Southwark / Lewisham border" belongs to both; "X (verify)" and "X - on Y border" are X, but not for certain.
// Those go in their own section, so the headline counts match the borough recorded in the data.
const LONDON = ['Barking and Dagenham', 'Barnet', 'Bexley', 'Brent', 'Bromley', 'Camden', 'City of London', 'Croydon', 'Ealing', 'Enfield', 'Greenwich', 'Hackney', 'Hammersmith and Fulham', 'Haringey', 'Harrow', 'Havering', 'Hillingdon', 'Hounslow', 'Islington', 'Kensington and Chelsea', 'Kingston upon Thames', 'Lambeth', 'Lewisham', 'Merton', 'Newham', 'Redbridge', 'Richmond upon Thames', 'Southwark', 'Sutton', 'Tower Hamlets', 'Waltham Forest', 'Wandsworth', 'Westminster'];
const unsure = b => /\bborder\b|\/|\(verify\)/i.test(b);
const plainNames = [...new Set(places.map(p => p.borough || 'Borough not recorded').filter(b => !unsure(b)))];
function areasOf(p) {
  const raw = p.borough || 'Borough not recorded';
  if (!unsure(raw)) return [raw];
  const base = raw.replace(/\(verify\)/i, '').replace(/\s-\son\s.*$/i, '').replace(/\bborder\b/i, '').trim();
  const names = base.split(/\s*\/\s*/).filter(Boolean).map(n => plainNames.find(x => x === n) || plainNames.find(x => x.replace(/\s*\(.*\)$/, '') === n) || n);
  const known = names.filter(n => plainNames.includes(n) || LONDON.includes(n));
  return known.length ? known : names.slice(0, 1);
}
const boroughText = p => (p.borough || 'Borough not recorded').replace(/\s*\(verify\)/i, ' (not confirmed)');
const areas = new Map(); // name -> {name, slug, main, edge}
for (const p of places) for (const n of areasOf(p)) {
  if (!areas.has(n)) areas.set(n, { name: n, slug: slugify(n), main: [], edge: [] });
  areas.get(n)[unsure(p.borough || '') ? 'edge' : 'main'].push(p);
}
const areaList = [...areas.values()].sort((a, b) => cmp(a.name, b.name));
if (new Set(areaList.map(a => a.slug)).size !== areaList.length) fail('two boroughs give the same page address.');

// ---- page shell ----
function page({ url, depth, title, description, crumbs, body, ld, type = 'website' }) {
  const up = '../'.repeat(depth);
  const trail = [['Dog parks map', ''], ...crumbs];
  const crumbLd = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: trail.map(([name, href], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + href })) };
  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#1f5c3a">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="London dog parks">
<meta property="og:locale" content="en_GB">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${SITE}share.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="London dog parks">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${SITE}share.png">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Rubik:wght@700&amp;family=Inter:wght@400;500;600&amp;display=swap">
<link rel="stylesheet" href="${up}place/pages.css">
${[ld, crumbLd].filter(Boolean).map(o => `<script type="application/ld+json">${json(o)}</script>`).join('\n')}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="in"><a class="logo" href="${up}">London <span>dog parks</span></a><nav aria-label="Site"><a href="${up}borough/">All boroughs</a></nav></div></header>
<div class="in">
<nav class="crumb" aria-label="Breadcrumb">${trail.slice(0, -1).map(([n, h]) => `<a href="${up}${h}">${esc(n)}</a>`).join(' › ')}</nav>
<main id="main">
${body}
</main>
<footer>
<nav aria-label="Footer"><a href="${up}">Map</a><a href="${up}borough/">All boroughs</a><a href="${up}terms.html">Terms</a><a href="${up}privacy.html">Privacy</a></nav>
<p>Dog areas partly from OpenStreetMap, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL).</p>
</footer>
</div>
</body>
</html>
`;
}
const row = (label, value, missing = 'Not recorded', cls = '') => `<div><dt>${esc(label)}</dt>${has(value) ? `<dd${cls ? ` class="${cls}"` : ''}>${esc(value)}</dd>` : `<dd class="none">${missing}</dd>`}</div>`;
const encTag = p => `<span class="tag ${enc(p)}">${ENC[enc(p)][0]}</span>`;

// ---- outline drawing ----
function outlineSvg(p) {
  const o = outlines[p.id];
  if (!Array.isArray(o) || o.length < 3) return null;
  const kx = 111320 * Math.cos(p.lat * Math.PI / 180), ky = 110574;
  const pts = o.map(([lat, lng]) => [(lng - p.lng) * kx, (p.lat - lat) * ky]);
  if (!pts.flat().every(Number.isFinite)) fail(`outline of ${p.id} holds something that is not a number.`);
  const xs = pts.map(a => a[0]), ys = pts.map(a => a[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  if (!(w > 0 && h > 0)) return null;
  const W = 400, H = 260, pad = 26, foot = 30, s = Math.min((W - 2 * pad) / w, (H - 2 * pad - foot) / h);
  const ox = (W - w * s) / 2, oy = (H - foot - h * s) / 2, f = n => String(+n.toFixed(1));
  const bar = [2, 5, 10, 20, 50, 100, 200, 500, 1000].filter(m => m * s <= 130).pop() || 1, bx = 16, by = H - 14;
  return `<figure><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Outline of ${p.name}, about ${Math.round(w)} by ${Math.round(h)} metres`)}">
<polygon points="${pts.map(([x, y]) => `${f((x - x0) * s + ox)},${f((y - y0) * s + oy)}`).join(' ')}" fill="var(--${enc(p) === 'unknown' ? 'mute' : enc(p) === 'partial' ? 'part' : enc(p)})" fill-opacity=".28" stroke="var(--${enc(p) === 'unknown' ? 'mute' : enc(p) === 'partial' ? 'part' : enc(p)})" stroke-width="4" stroke-linejoin="round"/>
<path d="M${bx} ${by - 5}v5h${f(bar * s)}v-5" fill="none" stroke="var(--ink)" stroke-width="1.5"/><text x="${f(bx + bar * s + 8)}" y="${by + 2}" font-size="14" fill="var(--ink)">${bar} m</text>
</svg><figcaption>Shape from OpenStreetMap, north at the top. It shows the mapped edge, not where the gates are.</figcaption></figure>`;
}

// ---- lists of places ----
function item(p, up, km) {
  const bits = [KIND[p.kind] || KIND.public_dog_area, price(p) === 'Free' ? 'Free' : null, has(p.safety?.fence_min_cm) ? `lowest fence ${p.safety.fence_min_cm}\u00a0cm` : null,
    planned(p) ? 'planned, may not be open yet' : null, p.trust === 'low' ? 'low trust' : null].filter(Boolean);
  return `<li><div class="ln"><a class="nm" href="${up}place/${p.slug}/">${esc(p.name)}</a>${km === undefined ? '' : `<span class="km">${fmtKm(km)}</span>`}</div><span class="meta">${km === undefined ? encTag(p) + ' ' : ''}${esc(bits.join(' · '))}</span></li>`;
}

// ---- place page ----
function placePage(p) {
  const e = enc(p), s = p.safety || {}, d = p.details || {}, url = `${SITE}place/${p.slug}/`;
  const home = areas.get(areasOf(p)[0]);
  const paid = p.access === 'paid', f = p.features || [];
  const measured = ['fence_min_cm', 'gap_max_cm', 'gate_gap_cm', 'gates', 'double_gate', 'gate_issue', 'road_side_cm'].some(k => has(s[k]));
  const hasCm = ['fence_min_cm', 'gap_max_cm', 'gate_gap_cm', 'road_side_cm'].some(k => has(s[k]));
  const kindWord = p.kind === 'private_secure_field' ? 'paid secure dog field' : p.kind === 'open_off_lead_space' ? 'open off-lead space' : 'dog area';
  const facts = [has(s.fence_min_cm) && `lowest fence ${s.fence_min_cm} cm`, has(s.gap_max_cm) && `widest gap ${s.gap_max_cm} cm`].filter(Boolean).join(', ');
  const description = `${p.name}: ${ENC[e][0]}${e === 'unknown' ? ':' : ''} ${kindWord} in ${boroughText(p)}${paid ? '' : ', free to use'}. ${facts ? cap(facts) + '. ' : ''}Address, features, sources and nearby fully enclosed places.`;
  const title = `${p.name}${p.name.includes(p.borough) ? '' : `, ${boroughText(p)}`} | London dog parks`;

  const warnings = [];
  if (planned(p)) warnings.push('<strong>This dog area was planned.</strong> We could not confirm that it has opened. Check before you travel.');
  else if (statusAlert(p)) warnings.push(`<strong>Check before you travel.</strong> ${esc(statusText(p))}`);
  if (p.trust === 'low') warnings.push('<strong>Low trust.</strong> We have little evidence that this place exists as described. Check the fence yourself before letting your dog off the lead.');
  if (approx(p)) warnings.push(`<strong>Approximate location.</strong> ${esc(pinText(p))}`);

  const safety = e === 'no' && !measured
    ? '<p>No fence all the way round is recorded, so there are no fence heights or gaps to show. Gates, roads and water nearby are not recorded here.</p>'
    : `<dl>
${row('Lowest fence', cm(s.fence_min_cm), 'Not measured', 'num')}
${row('Widest gap', cm(s.gap_max_cm), 'Not measured', 'num')}
${row('Gap at the gate', cm(s.gate_gap_cm), 'Not measured', 'num')}
${row('Height on road side', cm(s.road_side_cm), 'Not measured', 'num')}
${row('Gates', s.gates)}
${row('Double gate', s.double_gate === true ? 'Yes' : null)}
${row('Gate condition', s.gate_issue ? cap(s.gate_issue) : null)}
${row('Small dogs', small(p))}
</dl>
${d.fence ? `<p class="note">Fence as described by the source: ${esc(human(d.fence))}</p>\n` : ''}${d.gates && !/^\d+$/.test(d.gates) ? `<p class="note">Gates as described by the source: ${esc(human(d.gates))}</p>\n` : ''}<p class="note">${measured ? `${hasCm ? 'Measured' : 'Recorded'}: ${s.as_of ? esc(human(s.as_of)) : 'date not recorded'}. ` : ''}Fences and gates change. Walk the edge before you let your dog off.</p>`;

  const svg = outlineSvg(p);
  const feat = (key, detail) => (d[detail] ? human(d[detail]) : f.includes(key) ? 'Yes' : null);
  const group = p.group ? places.filter(x => x.id !== p.id && x.group?.id === p.group.id).sort(byName) : [];
  const near = places.filter(x => x.id !== p.id && x.enclosed === 'yes' && !group.includes(x)).map(x => [x, distKm(p, x)]).sort((a, b) => a[1] - b[1] || cmp(a[0].id, b[0].id)).slice(0, NEARBY);
  const sources = (p.sources || []).filter(Boolean).map(x => {
    if (isUrl(x)) return `<li><a href="${esc(x)}" rel="noopener">${esc(host(x))}</a></li>`;
    const [label, href] = SRC[x] || [x];
    return `<li>${href ? `<a href="${href}" rel="noopener">${esc(label)}</a>` : esc(label)}</li>`;
  });
  const web = isUrl(p.website) ? p.website : null;

  const ld = {
    '@context': 'https://schema.org', '@type': p.kind === 'private_secure_field' ? 'Place' : 'Park', '@id': url, name: p.name, url, description,
    ...(p.address ? { address: p.address } : {}),
    // search engines read geo as exact, so approximate pins leave it out
    ...(approx(p) ? {} : { geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng } }),
    ...(!unsure(p.borough || '') && p.borough ? { containedInPlace: { '@type': 'AdministrativeArea', name: p.borough } } : {}),
    hasMap: `${SITE}#p=${encodeURIComponent(p.id)}`,
    ...(web ? { sameAs: web } : {}),
    ...(paid ? { isAccessibleForFree: false } : p.access === 'free' ? { isAccessibleForFree: true } : {}),
    additionalProperty: [['Fence', ENC[e][0]], ['Lowest fence height', s.fence_min_cm, 'CMT'], ['Widest gap', s.gap_max_cm, 'CMT'], ['Gap at the gate', s.gate_gap_cm, 'CMT'], ['Fence height on road side', s.road_side_cm, 'CMT'], ['Number of gates', s.gates]]
      .filter(x => has(x[1])).map(([name, value, unitCode]) => ({ '@type': 'PropertyValue', name, value, ...(unitCode ? { unitCode } : {}) })),
  };

  const body = `<h1>${esc(p.name)}</h1>
<p class="mute">${esc([p.park && p.park !== p.name ? p.park : '', boroughText(p)].filter(Boolean).join(' · '))}</p>
<div class="tags">${encTag(p)}${p.off_leash === 'yes' ? '<span class="tag">Off-lead</span>' : p.off_leash === 'likely' ? '<span class="tag">Off-lead likely</span>' : ''}<span class="tag${paid ? ' paid' : ''}">${KIND[p.kind] || KIND.public_dog_area}</span>${paid ? '' : '<span class="tag">Free</span>'}</div>
<p class="lead">${planned(p) && e === 'yes' ? 'Planned as a fully fenced area. Not confirmed on site.' : ENC[e][1]}</p>
<div class="acts"><a class="btn pri" href="../../#p=${encodeURIComponent(p.id)}">Open on the map</a><a class="btn" href="https://www.google.com/maps/dir/?api=1&amp;destination=${p.lat},${p.lng}" rel="noopener">Directions</a>${web ? `<a class="btn" href="${esc(web)}" rel="noopener">${paid ? 'Website and booking' : 'Website'}</a>` : ''}</div>
${warnings.map(w => `<p class="warn">${w}</p>`).join('\n')}
<div class="cols${svg ? ' two' : ''}">
<section aria-labelledby="h-safe"><h2 id="h-safe">Fence and gates</h2>
${safety}
</section>
${svg ? `<section aria-labelledby="h-shape"><h2 id="h-shape">Shape</h2>\n${svg}\n</section>\n` : ''}</div>
<section aria-labelledby="h-about"><h2 id="h-about">About this place</h2>
<dl>
${row('Address', p.address, 'Not recorded', 'text')}
${row('Price', price(p) && human(price(p)), 'Not recorded', 'text')}
${row('Size', size(p), 'Not recorded', 'text')}
${row('Off-lead', { yes: 'Yes', likely: 'Likely, not confirmed', no: 'No' }[p.off_leash], 'Not recorded', 'text')}
${row('Small-dog area', feat('small_dog_area', 'separate_small_dog_area'), 'Not recorded', 'text')}
${row('Agility', feat('agility', 'agility'), 'Not recorded', 'text')}
${row('Water', feat('water', 'water'), 'Not recorded', 'text')}
${row('Lighting', feat('lit', 'lighting'), 'Not recorded', 'text')}
${row('Parking', feat('parking', 'parking'), 'Not recorded', 'text')}
</dl>
${p.notes ? `<p><strong>Notes:</strong> ${esc(human(p.notes))}</p>\n` : ''}<p class="note">Visitor reviews, photos and recent warnings are on the map, not on this page. <a href="../../#p=${encodeURIComponent(p.id)}">See them on the map</a>.</p>
</section>
${group.length ? `<section aria-labelledby="h-group"><h2 id="h-group">Other dog areas in ${esc(p.group.name || 'this park')}</h2>\n<ul class="list">\n${group.map(x => item(x, '../../')).join('\n')}\n</ul>\n</section>\n` : ''}<section aria-labelledby="h-near"><h2 id="h-near">Nearest fully enclosed places</h2>
<ul class="list">
${near.map(([x, k]) => item(x, '../../', k)).join('\n')}
</ul>
<p class="note">Distances are in a straight line${approx(p) || near.some(([x]) => approx(x)) ? ', and some pins are approximate' : ''}.</p>
</section>
<section aria-labelledby="h-src"><h2 id="h-src">Sources and how sure we are</h2>
<dl>
${row('Trust', p.trust ? cap(p.trust) : null, 'Not recorded', 'text')}
${evidence(p).map(([k, v]) => row(k, v, 'No dated source', 'text')).join('\n')}
${row('Status', statusText(p), 'Not recorded', 'text')}
${row('Location', approx(p) ? 'Approximate' : /^osm/i.test(p.location_precision || '') ? 'Mapped on OpenStreetMap' : p.location_precision, 'Not recorded', 'text')}
</dl>
${sources.length ? `<ul class="src">\n${sources.join('\n')}\n</ul>` : '<p class="mute">Sources: not recorded.</p>'}
</section>`;
  return page({ url, depth: 2, title, description, body, ld, crumbs: [['Boroughs', 'borough/'], [home.name, `borough/${home.slug}/`], [p.name, `place/${p.slug}/`]] });
}

// ---- borough pages ----
const ORDER = ['yes', 'likely', 'partial', 'unknown', 'no'];
const areaCounts = a => { const n = a.main.filter(p => p.enclosed === 'yes').length; return `${plural(a.main.length, 'place')}, ${n} fully enclosed`; };
const edgeText = a => (a.edge.length ? `${plural(a.edge.length, 'place')} on the border or not confirmed` : '');
function boroughPage(a) {
  const url = `${SITE}borough/${a.slug}/`, yes = a.main.filter(p => p.enclosed === 'yes').sort(byName);
  const rest = a.main.filter(p => p.enclosed !== 'yes').sort((x, y) => ORDER.indexOf(enc(x)) - ORDER.indexOf(enc(y)) || byName(x, y));
  const where = a.name + (LONDON.includes(a.name) ? ', London' : '');
  const counts = a.main.length ? areaCounts(a) : edgeText(a);
  const sec = (id, title, list, note = '') => (list.length ? `<section aria-labelledby="${id}"><h2 id="${id}">${title} <small>${list.length}</small></h2>\n${note}<ul class="list">\n${list.map(p => item(p, '../../')).join('\n')}\n</ul>\n</section>` : '');
  const description = `Dog parks and off-lead dog areas in ${where}: ${counts}. Fence heights, gaps and gates where measured, with sources.`;
  const body = `<h1>Dog parks in ${esc(a.name)}</h1>
<p class="lead">${esc(counts)}${a.main.length && a.edge.length ? `, plus ${esc(edgeText(a))}` : ''}.</p>
<p>These are the places on our map. There may be others we do not know about yet.</p>
<div class="acts"><a class="btn pri" href="../../">Open the map</a><a class="btn" href="../">All boroughs</a></div>
${[yes.length || !a.main.length ? sec('h-yes', 'Fully enclosed', yes) : '<section aria-labelledby="h-yes"><h2 id="h-yes">Fully enclosed <small>0</small></h2>\n<p>We have no fully enclosed place recorded here.</p>\n</section>', sec('h-rest', 'Other dog areas', rest),
    sec('h-edge', 'On the border, or borough not confirmed', a.edge.sort((x, y) => ORDER.indexOf(enc(x)) - ORDER.indexOf(enc(y)) || byName(x, y)))].filter(Boolean).join('\n')}`;
  const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', '@id': url, url, name: `Dog parks in ${a.name}`, description,
    mainEntity: { '@type': 'ItemList', numberOfItems: a.main.length + a.edge.length, itemListElement: [...yes, ...rest, ...a.edge].map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.name, url: `${SITE}place/${p.slug}/` })) } };
  return page({ url, depth: 2, title: `Dog parks in ${where} | London dog parks`, description, body, ld, crumbs: [['Boroughs', 'borough/'], [a.name, `borough/${a.slug}/`]] });
}
function boroughIndex() {
  const inL = areaList.filter(a => LONDON.includes(a.name)), out = areaList.filter(a => !LONDON.includes(a.name)), none = LONDON.filter(n => !areas.has(n));
  const li = a => `<li><a href="${a.slug}/">${esc(a.name)}</a><span>${esc([a.main.length ? areaCounts(a) : '', edgeText(a)].filter(Boolean).join('; '))}</span></li>`;
  const total = places.length, yes = places.filter(p => p.enclosed === 'yes').length;
  const description = `Dog parks by London borough: ${total} places, ${yes} of them fully enclosed, with fence heights, gaps and gates where measured.`;
  const body = `<h1>Dog parks by borough</h1>
<p class="lead">${total} places in and around London, ${yes} of them fully enclosed.</p>
<p>A place on a border is listed under each borough it touches but counted once in the total.</p>
<div class="acts"><a class="btn pri" href="../">Open the map</a></div>
<section aria-labelledby="h-in"><h2 id="h-in">London boroughs</h2>
<ul class="bor">
${inL.map(li).join('\n')}
</ul>
${none.length ? `<p class="note" style="margin-top:14px">No places recorded yet in ${esc(none.join(', '))}. Know one? You can add it on the map.</p>\n` : ''}</section>
${out.length ? `<section aria-labelledby="h-out"><h2 id="h-out">Just outside London</h2>\n<ul class="bor">\n${out.map(li).join('\n')}\n</ul>\n</section>` : ''}`;
  return page({ url: SITE + 'borough/', depth: 1, title: 'Dog parks by London borough | London dog parks', description, body, crumbs: [['Boroughs', 'borough/']] });
}

// ---- everything to write ----
const files = new Map();
files.set('place/pages.css', fs.readFileSync(path.join(HERE, 'pages.css'), 'utf8'));
for (const p of places) files.set(`place/${p.slug}/index.html`, placePage(p));
for (const [oldId, newId] of Object.entries(aliases).sort((a, b) => cmp(a[0], b[0]))) {
  const p = byId.get(newId), dir = slugify(oldId);
  if (!p) fail(`PLACE_ALIASES sends ${oldId} to ${newId}, which is not in data.js.`);
  if (!dir || files.has(`place/${dir}/index.html`)) fail(`PLACE_ALIASES: ${oldId} clashes with an existing page.`);
  files.set(`place/${dir}/index.html`, `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Moved: ${esc(p.name)} | London dog parks</title>
<link rel="canonical" href="${SITE}place/${p.slug}/">
<meta http-equiv="refresh" content="0; url=../${p.slug}/">
<link rel="stylesheet" href="../pages.css">
</head>
<body><main class="in"><h1>This page has moved</h1><p><a href="../${p.slug}/">${esc(p.name)}</a></p></main></body>
</html>
`);
}
for (const a of areaList) files.set(`borough/${a.slug}/index.html`, boroughPage(a));
files.set('borough/index.html', boroughIndex());
const fixed = ['privacy.html', 'terms.html', 'delete-account.html'], missing = fixed.filter(f => !fs.existsSync(path.join(outDir, f)));
const urls = ['', ...fixed.filter(f => !missing.includes(f)), 'borough/', ...areaList.map(a => `borough/${a.slug}/`), ...places.map(p => `place/${p.slug}/`).sort(cmp)];
files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${esc(SITE + u)}</loc></url>`).join('\n')}\n</urlset>\n`);
files.set('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);

// place/ and borough/ belong to this script: anything else in them is left over from older data
const onDisk = ['place', 'borough'].flatMap(d => {
  const dir = path.join(outDir, d);
  return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(x => !x.isDirectory()).map(x => path.relative(outDir, path.join(x.parentPath ?? x.path, x.name)).split(path.sep).join('/')) : [];
});
const stale = onDisk.filter(f => !files.has(f)).sort(cmp);
const read = f => { try { return fs.readFileSync(path.join(outDir, f), 'utf8'); } catch { return null; } };
const changed = [...files].filter(([f, text]) => read(f) !== text).map(([f]) => f);
const summary = `${places.length} places, ${areaList.length} boroughs, ${Object.keys(aliases).length} redirects`;
if (missing.length) console.warn(`build-pages: left out of the sitemap because the file is missing: ${missing.join(', ')}`);
if (opts.check) {
  if (changed.length || stale.length) {
    const list = [...changed.map(f => `  ${read(f) === null ? 'missing' : 'out of date'}: ${f}`), ...stale.map(f => `  left over: ${f}`)];
    fail(`${list.length} files are out of date. Run "node scripts/build-pages.mjs" and commit the result.\n${list.slice(0, 20).join('\n')}${list.length > 20 ? `\n  and ${list.length - 20} more` : ''}`);
  }
  console.log(`Pages are up to date (${summary}).`);
} else {
  for (const f of changed) { const to = path.join(outDir, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, files.get(f)); }
  for (const f of stale) {
    fs.rmSync(path.join(outDir, f));
    for (let d = path.dirname(f); d.includes('/') && !fs.readdirSync(path.join(outDir, d)).length; d = path.dirname(d)) fs.rmdirSync(path.join(outDir, d));
  }
  console.log(`Pages written: ${summary}. ${changed.length} files changed, ${stale.length} removed.`);
}
