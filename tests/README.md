# Automated tests

GitHub Actions (`.github/workflows/test.yml`) runs these on every pull request, every push to `main`, daily at 06:00 UTC, and from the Actions tab ("Run workflow").

- **Website**: `web.spec.mjs` runs the app in Chrome at desktop size and as a Pixel 7 phone.
- **Android app**: `android-smoke.mjs` builds the real APK, boots a Pixel 7 emulator (Android 14), installs the app and drives its WebView with Playwright. It runs the same checks plus Android-only ones: cold start time, the system Back button, location ("Near me"), crashes in logcat.
- Both share `checks.mjs`: map and list load, the "Fully enclosed" filter only lists fully enclosed places, search suggests "Battersea Park" and sorts by distance, place details open and close, a layout audit (tap targets, overflow), and no JavaScript errors.

Results go to the run page summary and to the **test-report** release (`summary.md`, JSON results, screenshots).

Run locally:

```sh
(cd android-app && npm ci && node prepare-www.mjs)
cd tests && npm ci && npx playwright install chromium
npx playwright test                 # website
node android-smoke.mjs path/to.apk  # with an emulator running or a phone plugged in (adb devices)
```
