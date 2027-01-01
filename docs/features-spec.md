# Feature spec and contracts

The single source of truth for who builds what and how the parts connect. Builders follow it; the tester
writes tests from it, not from the builders' code. This repo is the source for the site: edit files here
directly (the old copy-from-another-folder step is retired).

Ground rules
- Plain JavaScript, no framework, no build step for the site. Keep the existing code style.
- Everything works signed out and offline except posting. If Supabase is unreachable, the map, search,
  filters, safety facts and saved places still work and no error covers the map.
- UI text: plain, short, British English. Never invent data. A missing value says "Not measured" or "Not recorded".
- Phone (Pixel 7, 412 px) and desktop (1280 px), light and dark. Tap targets at least 44 px on touch. Escape all user text.
- iPhone-only work (install prompt, service worker, web push) is out of scope.
- The Android app installed today talks to the same database: database changes only add things, and old
  clients that post `{place_id,status,comment,nickname}` must keep working.

## 1. Data (owner: data builder) — data.js, outlines.js, data/**
`data/places.csv` is the source (copied from the v2 CSV, then corrected). `python3 data/build.py` writes data.js and
outlines.js, keeping OUTCODES and BASEMAP unchanged. Rerunning it gives identical files.
Each place in `window.DOGPARKS` keeps all current fields and ids and gains:
- `slug`: unique, lower-case, hyphenated, e.g. `shandy-park-dog-area`.
- `safety`: `{fence_min_cm, gap_max_cm, gate_gap_cm, gates, double_gate, gate_issue, road_side_cm, as_of}`. Numbers or null, `double_gate` true/null,
  `gate_issue` short text or null, `as_of` the year or range of the evidence (or null). Only parsed from the fence/gates/notes text in
  the source. `fence_min_cm` is the LOWEST height stated for any side ("170 cm street side; only 86 cm to main gardens" is 86).
  `gap_max_cm` is the widest stated gap between bars or under fence or gate. "~1 m" is 100. Where text states no number: null.
- `group`: `{id,name}` for numbered/multi-part areas in one park, else absent.
- `trust`: capped at `medium` for free places whose newest review or council evidence is 2021 or earlier and which are enclosed yes/likely.
- Clean names: no "(directory listing)", "(reader tip)". The origin stays visible in notes.
- The duplicate Hopkins' Field (P025, O010) becomes one place P025. `window.PLACE_ALIASES={O010:'P025'}` lives in data.js.
`outlines.js` sets `window.OUTLINES={id:[[lat,lng],...]}`, taken from the street pieces in t/ (polygon containing the pin whose area is within
10% of the place's stated size and whose place is `OSM polygon`), nothing guessed.

## 2. Map page (owner: map builder) — index.html
- Opening screen: the map fits Greater London tightly (not the outlying fields); on phones two large buttons "Near me" and
  "Fully enclosed" (`#quick`, `[data-quick=near|enclosed]`) until the first search/locate. Enclosed toggles the filter.
- With a search origin, a card `#nearenc` at the top of results: "Nearest fully enclosed", name, distance, opens the place. It respects active filters other than fence,
  and is hidden when the first result is already that place, or none exists. Without an origin no card.
- Pins: fully enclosed stay strong; others become smaller dots. A place with a live gate warning gets class `warn` on its pin.
- Escape-safety box `.safety` at the top of the place details: lowest fence, widest gap, gate, gate condition, height on the road side, "Measured <as_of>". Missing = "Not measured".
  One-line summary for small dogs only when the existing small_dog_safe field says so.
- Filters, ids: `#f_fence` select (Any / 100 / 120 / 150 cm or higher), `#f_gap` select (Any / 10 cm or less / 8 cm or less), `#f_dgate` double gate. Any active
  safety or feature filter shows `#unknowns`: "N more places have no information on this" with a button `[data-show-unknown]` that includes them, marked "Not recorded".
- List rows: thumbnail `.thumb` (photo from stats, else a small outline/map drawing, never an empty grey box), stars and "Confirmed fenced <date>" when stats exist, a warning line when live.
  Grouped areas collapse into one row (best member: enclosed first, then nearest) with a `[data-group]` button "2 more areas here" that expands them. Counts in #stats count places, not rows.
- Saved places: heart button `[data-save=ID]` on rows and details; in details a choice of Favourites / Want to try / Been. Filter chip set `#f_saved` (All / Favourites / Want to try / Been).
  Stored in localStorage `ldp-saved` as `{fav:{ID:ms},want:{},been:{}}`. API `window.LDP_SAVED={all(),has(list,id),set(list,id,on),replace(obj)}`; every change fires `ldpsaved` on window.
- "Search this area" button `#sarea` appears after the user pans or zooms; it limits results to the map view and sorts from its centre; a clear button removes it. Programmatic moves never show it.
- Outlines drawn from OUTLINES at zoom >= 15 in the fence colour. Selected place outline highlighted. Entrances are out (no entrance data).
- Shared links: `#p=ID` still works, resolves PLACE_ALIASES, and share() now shares `https://sotnix.github.io/london-dog-parks/place/<slug>/`
  (visitor places keep `#p=`).
- Slots for the community code in the details, in this order: safety box, `.facts[data-id]`, `.pho[data-id]`, `.rep[data-id]`. Loads `usage.js` (deferred), `outlines.js` (deferred).
- `window.DOGMAP.setStats({ID:stats})` merges stats and re-renders; `.stats(id)`; `#notices` empty container above the results list for alerts.
  stats: `{reviews,stars,secure,confirms,last_confirmed,warning,warning_at,photo}`; `photo` is a full thumbnail URL or null. `stars`/`secure` are null under 3 ratings.
- Usage: calls `window.LDP_COUNT?.(kind,key)`: `search_empty` (no key, never the text), `search_ok`, `near_me`, `open` (place id), `directions` (place id), `share` (place id), `filter` (filter name), `save` (list).

## 3. Community (owner: community builder) — reports.js, community.js, usage.js, admin.html, privacy.html, terms.html, delete-account.html, setup/supabase-visits.sql
Database, one additive idempotent file `setup/supabase-visits.sql`, run after the existing ones:
- `reports` gains `stars` 1-5, `secure` 1-5, `tags text[]` (allowed: secure, fence_gap, gate_broken, muddy, busy, quiet, bin, water, lit, seating) and status `visit`, `fixed`.
- `fact_checks(place_id, answer yes|no|unsure, user_id, created_at)`: one current answer per user and place (upsert). Signed-in only.
- `warning_clears(place_id, cleared_at)`: admins only.
- `content_flags(kind report|photo|place, item_id, reason, note)`: anyone may insert, signed in or not, rate limited per hashed IP; only admins read or resolve.
- `blocked_users(user_id, blocked_id)`: own rows only. `terms_accepted(user_id, version, accepted_at)`: own row only.
- `saved_places(user_id, list fav|want|been, place_id, saved_at)`: own rows only.
- `usage_daily(day, kind, key, n)`: written only through `count_event(kind,key)` with the allowed kinds and a strict key pattern, `search_empty` stores no text; only admins read.
- `place_stats()`: one call returning a row per place with the stats above. Warning = latest gate_broken / not_fenced / closed report, tag gate_broken or fence_gap, or "no" answer in the last 90 days, unless a
  later `fixed`/`fenced` report, a "yes" answer, or an admin clear. Hidden posts never count. It never changes the place's recorded fence value.
- `contributor_stats(uuid[])`: places checked per user and first-to-confirm count. No emails or IP hashes anywhere.
- `delete_my_account()`: deletes the caller's posts, answers, saved places and login. The client removes photo files through the Storage API first. Refuses for admins.
- Fixes the two functions with no fixed search_path. Row level security on every new table, least-privilege column grants.
Site:
- Fact check in `.facts`: "Is it still fully fenced?" Yes / No / Not sure; summary "Confirmed fenced by 3 visitors, last on 12 Dec"; live warning banner "A visitor reported ... on <date>. Not yet fixed."
  Ask only about places recorded as enclosed yes/likely/unknown/partial. Open off-lead spaces: no question.
- Visit review form `.visit`: stars first, then Secure rating (not for open off-lead spaces), tags, optional text, photos, name. Fillable signed out. Sign-in asked on Post; the draft
  (text, stars, tags) survives the Google redirect via localStorage `ldp-draft` and reopens on return. Old reports still show. Averages shown only from 3 ratings. Newest first, photos beside reviews.
- Every post has "Report" (reason list, works signed out) and "Hide this person's posts" (local list when signed out, synced when signed in, with an undo in the account panel).
- First post needs a ticked "I agree to the terms" linking terms.html; recorded per account.
- Account panel (opened from a button in the results footer `#account`): sign in/out, my credit, people I've hidden, delete my account (typed confirmation). delete-account.html does the same outside the app.
- Credit beside names: "12 places checked", "First to confirm". No leaderboard.
- Saved places sync after sign-in: union of phone and account, later changes follow.
- Alerts, in-page: on load, compares saved places with the last visit and shows `#notices` items for a new warning, a closure or a newly approved fully enclosed place within 5 km of a favourite. Dismissible, shown once. (Push is later.)
- `usage.js` defines `LDP_COUNT`; no cookies or ids; respects Do Not Track; fails silently. Privacy page updated.
- Admin panel gains tabs: Flagged (hide or delete the item, dismiss flag), Warnings (clear), Usage (last 30 days by kind, top places).

## 4. Place pages (owner: pages builder) — scripts/build-pages.mjs, place/**, borough/**, sitemap.xml, robots.txt, share.png, android-app/prepare-www.mjs, .github/workflows/android.yml, README.md
- `node scripts/build-pages.mjs` reads data.js and outlines.js and writes `place/<slug>/index.html`, `borough/<slug>/index.html` and `borough/index.html`, sitemap.xml, robots.txt. Output is deterministic and committed. Aliases get a redirect page.
- Each place page: title, description, canonical, Open Graph and Twitter tags with an absolute image URL, schema.org Place/Park JSON-LD (no ratings), name, fence status, safety facts, features, address, price, sources, evidence date, Directions, "Open on the map" (`../../#p=ID`), nearby enclosed places. Useful with JavaScript off.
- Borough page: fully enclosed first, then the rest, counts that match the data. Same look as the site, light and dark, links to terms and privacy.
- prepare-www.mjs copies new site files the app needs (outlines.js, usage.js, terms, privacy, delete-account); place pages are not bundled in the app. A check `node scripts/build-pages.mjs --check` fails if committed pages are out of date.

## 5. Tests (owner: tester only) — tests/**, .github/workflows/test.yml
The tester never edits site code and builders never edit tests/. Findings go back as a bug list with steps, expected, actual.
