#!/usr/bin/env python3
"""Writes data.js and outlines.js from data/places.csv. Run: python3 data/build.py

Inputs: places.csv (the source), safety-overrides.json (hand-checked values where the text is too
irregular to parse), groups.json (areas that belong to one park), aliases.json (retired ids).
OUTCODES and BASEMAP in data.js are carried over unchanged. Rerunning gives identical files."""
import csv, glob, json, math, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
FIELDS = ['fence_min_cm', 'gap_max_cm', 'gate_gap_cm', 'gates', 'double_gate', 'gate_issue', 'road_side_cm', 'as_of']


def load(name):
    with open(os.path.join(HERE, name), encoding='utf-8') as f:
        return json.load(f)


def dumps(x):
    return json.dumps(x, separators=(',', ':'), ensure_ascii=False)


# ---- safety facts, read from the fence and gates text only ----
N = r'(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*(cm|m|ft)\b(?:\s*(\d+)\s*in\b)?'
GAP = re.compile(r'%s\s+(?:bar\s+)?(?:gaps?\b|apart\b|under\b)|gaps?\b[^;,()\d]*?%s' % (N, N))
LEN = re.compile(N)
NOT_HEIGHT = re.compile(r'\b(?:lower|hedge \(~?)\s*' + N)   # netting on the lower part, hedges
ROAD = re.compile(r'\b(?:street|road|rd)\s+side\b', re.I)
ISSUES = [(r'often left open', 'Often left open'), (r'lock broken', 'Lock broken at review'),
          (r'locks unreliable, gaps under', 'Locks unreliable, gaps under'), (r'^\d+ \(faulty\)', 'Faulty at review')]


def cm(a, b, unit, inch, worst):
    """Centimetres, rounded down for feet. A range gives its worse end: min for heights, max for gaps."""
    v = worst(float(x) for x in (a, b) if x)
    if unit == 'ft':
        return math.floor(round(v * 30.48 + float(inch or 0) * 2.54, 3))
    v = round(v * (100 if unit == 'm' else 1), 1)
    return int(v) if v == int(v) else v


def split_gaps(text):
    """(gaps in cm, the text without them)"""
    gaps = []
    for m in GAP.finditer(text):
        g = m.groups()
        gaps.append(cm(*(g[:4] if g[0] else g[4:]), max))
    return gaps, GAP.sub(' ', text)


def heights(text):
    return [cm(*m.groups(), min) for m in LEN.finditer(NOT_HEIGHT.sub(' ', text))]


def as_of(r, s):
    """When the facts were recorded. The Londog's measurements are 2017-21, even where a later council
    page or review confirms that the area still exists; a website check counts only if it mentions the fence."""
    if all(v is None for v in s.values()):
        return None
    ev = r['newest_evidence']
    if r['cost'] == 'Paid':
        m = re.match(r'website checked (\d{4})[^:]*:.*\bfenc', ev)
        return m[1] if m else None
    measured = any(v is not None for k, v in s.items() if k not in ('gate_issue', 'double_gate'))
    if measured and 'thelondog.com' in r['sources'] and not re.search(r'council 2026', ev):
        return '2017-21'
    m = re.search(r'review/council ([\d-]+)', ev)
    return m[1] if m else None


def safety(r, override):
    s = dict.fromkeys(FIELDS)
    fence = '; '.join(c for c in r['fence'].split(';') if 'divider' not in c)   # inside the area, not its edge
    gaps, rest = split_gaps(fence)
    h = heights(rest)
    s['fence_min_cm'] = min(h) if h else None
    road = [x for c in re.split(r'[;,/]', rest) if ROAD.search(c) for x in heights(c)]
    s['road_side_cm'] = min(road) if road else None
    ggaps, _ = split_gaps(r['gates'])
    s['gate_gap_cm'] = max(ggaps) if ggaps else None
    s['gap_max_cm'] = max(gaps + ggaps) if gaps + ggaps else None
    m = re.match(r'(\d+)\b', r['gates']) or re.search(r'\b(\d+) gates\b', r['notes'])
    s['gates'] = int(m[1]) if m else None
    if re.search(r'double gate|airlock', r['gates'], re.I):
        s['double_gate'] = True
    s['gate_issue'] = next((t for p, t in ISSUES if re.search(p, r['gates'])), None)
    if override:
        for k in ('fence', 'gates', 'notes'):
            if k in override['text'] and override['text'][k] != r[k]:
                sys.exit(f"{r['id']}: the {k} text changed since its safety override was checked by hand. Recheck safety-overrides.json.")
        s.update(override['set'])
    if not override or 'as_of' not in override['set']:
        s['as_of'] = as_of(r, {k: v for k, v in s.items() if k != 'as_of'})
    return s


def trust(r):
    """High is not earned by an old review: cap at medium when the newest one is from 2021 or earlier."""
    t = r['trust'].lower()
    m = re.search(r'review/council (\d{4})(?:-(\d\d))?', r['newest_evidence'])
    old = m and int(m[1][:2] + m[2] if m[2] else m[1]) <= 2021
    return 'medium' if t == 'high' and old and r['cost'] == 'Free' and r['enclosed'] in ('Yes', 'Likely') else t


def place(r, override, group):
    e = r['enclosed'].strip().lower()
    feats = []
    if r['agility'].strip() and r['agility'].strip().lower() != 'no': feats.append('agility')
    if r['water'].strip() and not r['water'].lower().startswith('no'): feats.append('water')
    if r['separate_small_dog_area'].strip(): feats.append('small_dog_area')
    if r['small_dog_safe'].strip().lower() == 'yes': feats.append('small_dog_safe')
    if r['lighting'].strip() and r['lighting'].strip().lower() != 'no': feats.append('lit')
    if r['parking'].strip(): feats.append('parking')
    d = dict(id=r['id'], slug=r['slug'], kind=r['kind'], name=r['name'], park=r['host_park'], borough=r['borough'] or 'Unknown',
             address=r['address'], lat=float(r['lat']), lng=float(r['lon']), location_precision=r['location_precision'],
             enclosed=e if e in ('yes', 'likely', 'partial', 'no') else 'unknown', off_leash=r['off_lead'].lower(),
             small_dog_safe=r['small_dog_safe'], access='paid' if r['cost'] == 'Paid' else 'free', price=r['price'], features=feats,
             details={k: r[k] for k in ['separate_small_dog_area', 'water', 'agility', 'lighting', 'parking', 'size', 'fence', 'gates'] if r[k].strip()},
             safety=safety(r, override), confidence=r['confidence'].lower(), notes=r['notes'], website=r['website'],
             sources=[s.strip() for s in re.split(r'\s;\s|\s\|\s', r['sources']) if s.strip()],
             trust=trust(r), last_checked=r['last_checked'], status=r['status'], newest_evidence=r['newest_evidence'])
    if group:
        d['group'] = group
    return d


# ---- outlines, from the street pieces in t/ ----
def polygons():
    """Green-space polygons as rings of (lng, lat); same decoding as decodePiece in index.html."""
    for path in sorted(glob.glob(os.path.join(ROOT, 't', 'h_*.json'))):
        with open(path, encoding='utf-8') as f:
            p = json.load(f)
        ox, oy = (math.floor(v * 1e5 + .5) for v in p['o'])
        for kind, _, geo in p['f']:
            if kind != 'g' or not isinstance(geo[0], list):
                continue
            rings = []
            for a in geo:
                x, y, ring = ox, oy, []
                for i in range(0, len(a), 2):
                    x += a[i]; y += a[i + 1]
                    ring.append((x / 1e5, y / 1e5))
                rings.append(ring)
            yield rings


def area(ring):
    """Square metres."""
    lat = math.radians(ring[0][1])
    kx, ky = 111412.84 * math.cos(lat) - 93.5 * math.cos(3 * lat), 111132.92 - 559.82 * math.cos(2 * lat)
    p = [((x - ring[0][0]) * kx, (y - ring[0][1]) * ky) for x, y in ring]
    return abs(sum(p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1] for i in range(len(p)))) / 2


def inside(x, y, ring):
    c = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def outlines(rows):
    """The polygon around the pin whose area is nearest the stated size and within 10% of it. Nothing else."""
    polys, out = list(polygons()), {}
    for r in rows:
        if r['location_precision'] != 'OSM polygon' or not re.fullmatch(r'\d+(\.\d+)?', r['size']):
            continue
        x, y, size = float(r['lon']), float(r['lat']), float(r['size'])
        fits = []
        for rings in polys:
            if inside(x, y, rings[0]) and not any(inside(x, y, h) for h in rings[1:]):
                off = abs(area(rings[0]) - sum(map(area, rings[1:])) - size) / size
                if off <= .1:
                    fits.append((off, rings[0]))
        if fits:
            out[r['id']] = [[lat, lng] for lng, lat in min(fits, key=lambda f: f[0])[1]]
    return out


def main():
    with open(os.path.join(HERE, 'places.csv'), encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    overrides, groups, aliases = load('safety-overrides.json'), load('groups.json'), load('aliases.json')
    ids = {r['id'] for r in rows}
    slugs = [r['slug'] for r in rows]
    member = {i: {'id': g['id'], 'name': g['name']} for g in groups for i in g['members']}
    bad = [s for s in slugs if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)*', s) or slugs.count(s) > 1]
    if bad: sys.exit(f'Slugs must be unique, lower-case and hyphenated: {bad}')
    if len(ids) != len(rows): sys.exit('Duplicate place id')
    missing = (set(overrides) | set(member) | set(aliases.values())) - ids
    if missing or set(aliases) & ids: sys.exit(f'Unknown or retired ids in use: {missing or set(aliases) & ids}')

    places = [place(r, overrides.get(r['id']), member.get(r['id'])) for r in rows]
    path = os.path.join(ROOT, 'data.js')
    with open(path, encoding='utf-8') as f:
        keep = re.search(r'^window\.OUTCODES=.*', f.read(), re.S | re.M)[0]
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(f'window.DOGPARKS={dumps(places)};\nwindow.PLACE_ALIASES={dumps(aliases)};\n{keep}')
    shapes = outlines(rows)
    with open(os.path.join(ROOT, 'outlines.js'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(f'window.OUTLINES={dumps(shapes)};\n')
    print(f'{len(places)} places, {len(shapes)} outlines')


if __name__ == '__main__':
    main()
