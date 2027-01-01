# Automated tests

GitHub Actions (`.github/workflows/test.yml`) runs these on every pull request, every push to `main`, daily at 06:00 UTC, and from the Actions tab ("Run workflow").

| Where | What |
|---|---|
| `data/` | the data files and place pages: ids, slugs, safety numbers against a by-hand reading of the fence text (`hand-read.mjs`), outlines, rebuilds give identical files |
| `database/` | the real `setup/*.sql` on a local Postgres (PGlite): what signed-out visitors, two users, an old anonymous account and an admin can and cannot do |
| `site/` | the website at desktop and Pixel 7 size. `map`, `community` and `admin` cover what worked before 2027; `map-features`, `visits` and `pages` cover `docs/features-spec.md` |
| `web.spec.mjs` | a short check of the files packed into the Android app |
| `android-smoke.mjs` | the real APK on an emulator: start-up, Back button, location, crashes |

The website tests never contact the live database. `lib/backend.mjs` is a small local Supabase (database, sign-in, photo storage) using the same SQL, and each test starts with it empty.

Results go to the run page summary and to the **test-report** release (`summary.md`, JSON results, screenshots).

Run locally:

```sh
(cd android-app && npm ci && node prepare-www.mjs)
cd tests && npm ci && npx playwright install chromium
PORT=4304 npx playwright test --trace off        # everything (also uses PORT + 1)
npx playwright test --trace off site/map.spec.mjs --project phone
node android-smoke.mjs path/to.apk               # with an emulator running or a phone plugged in (adb devices)
```
