// Runs the same checks as the website tests inside the real Android app on an emulator (or a phone plugged in with USB debugging),
// plus Android-only checks: launch time, the system Back button, crashes, and native screenshots.
// Usage: node android-smoke.mjs [path/to/app.apk]
import { _android as android } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import * as c from './checks.mjs';

const PKG = 'io.github.sotnix.londondogparks';
const OUT = 'results/android';
fs.mkdirSync(OUT, { recursive: true });
// the whole system log can pass Node's default 1 MB limit for command output (ENOBUFS)
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).trim();
const report = { device: {}, steps: [], suggestions: [], errors: [] };
let failed = 0;

async function step(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    report.steps.push({ name, ok: true, ms: Date.now() - t, detail });
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    report.steps.push({ name, ok: false, ms: Date.now() - t, error: String(e.message || e).split('\n').slice(0, 6).join('\n') });
    console.log(`  ✗ ${name}\n${e.message}`);
    if (page && page.isClosed()) await reattach(name);
  }
  try { await device.screenshot({ path: `${OUT}/${String(report.steps.length).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png` }); } catch {}
}

const [device] = await android.devices();
if (!device) { console.error('No Android device or emulator found (adb devices is empty).'); process.exit(2); }
report.device = { model: device.model(), serial: device.serial(), sdk: adb('shell', 'getprop', 'ro.build.version.sdk'), webview: adb('shell', 'dumpsys', 'webviewupdate').match(/Current WebView package \(name, version\): \(([^)]*)\)/)?.[1] };
console.log('Device:', report.device);

const apk = process.argv[2];
if (apk) adb('install', '-r', '-g', apk);
adb('logcat', '-c');
try { adb('shell', 'pm', 'grant', PKG, 'android.permission.ACCESS_FINE_LOCATION'); } catch {}
adb('shell', 'am', 'force-stop', PKG);

// The emulator's own apps sometimes hang while it boots, and Android then shows "Pixel Launcher isn't responding" on top of the app.
// That dialog takes the real key presses (Back) although the page underneath still works, so switch such dialogs off and, if one is
// already up, answer "Wait". A dialog about OUR app is never dismissed: it fails the run.
try { adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1'); } catch {}
const focusedWindow = () => adb('shell', 'dumpsys', 'window').match(/mCurrentFocus=(.*)/)?.[1] || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function tapDialogButton(text) {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
  const b = adb('shell', 'cat', '/sdcard/ui.xml').match(new RegExp(`text="${text}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`));
  if (b) adb('shell', 'input', 'tap', String((+b[1] + +b[3]) / 2 | 0), String((+b[2] + +b[4]) / 2 | 0));
  return !!b;
}
async function appHasFocus(ms = 20_000) {
  const end = Date.now() + ms;
  let w = '';
  while (Date.now() < end) {
    w = focusedWindow();
    if (w.includes('Not Responding') && w.includes(PKG)) throw new Error('The app itself is not responding: ' + w);
    if (w.includes('Not Responding')) { try { tapDialogButton('Wait'); } catch {} } else if (w.includes(PKG)) return;
    await sleep(300);
  }
  throw new Error(`The app's window does not have the focus, so a key press would go elsewhere. Focused: ${w || 'nothing'}`);
}
const keyboardShown = () => /mInputShown=true/.test(adb('shell', 'dumpsys', 'input_method'));
async function pressBack() {
  await appHasFocus();
  // with the on-screen keyboard up, the first Back only closes the keyboard
  await page.evaluate(() => document.activeElement?.blur?.());
  for (let i = 0; i < 20 && keyboardShown(); i++) await sleep(200);
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
}

let page;
const watch = (p) => {
  p.on('pageerror', (e) => report.errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !c.ignorable(m.text())) report.errors.push(m.text()); });
};
// If the app or its WebView dies, record what Android logged and start it again so the remaining checks still run.
async function reattach(after) {
  const log = adb('logcat', '-d', '-v', 'brief', '*:W');
  const lines = log.split('\n').filter((l) => /londondogparks|chromium|webview|FATAL|AndroidRuntime|ActivityManager|lowmemorykiller|Renderer/i.test(l)).slice(-40);
  const crash = adb('logcat', '-d', '-b', 'crash');
  report.suggestions.push(`The app's WebView closed during "${after}". Android log:\n    ${[...crash.split('\n').slice(0, 10), ...lines].join('\n    ')}`);
  console.log(`--- Android log after "${after}" ---\n${crash}\n${lines.join('\n')}\n---`);
  adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`);
  page = await (await device.webView({ pkg: PKG }, { timeout: 60_000 })).page();
  watch(page);
  await c.loads(page);
}
await step('app launches', async () => {
  const out = adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  const ms = Number(out.match(/TotalTime: (\d+)/)?.[1]);
  const webview = await device.webView({ pkg: PKG }, { timeout: 60_000 });
  page = await webview.page();
  watch(page);
  // time from the WebView starting to load the page until the app's scripts have run and filled the list (the part the app's own code controls)
  await page.waitForFunction(() => /\d+ dog areas/.test(document.getElementById('stats')?.textContent || ''), null, { timeout: 30_000 });
  const contentMs = await page.evaluate(() => Math.round(performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd || performance.now()));
  if (ms > 3000) report.suggestions.push(`Cold start took ${ms} ms on the emulator (page ready ${contentMs} ms after the WebView started loading it). Emulators run without a GPU, so a real phone is usually 2 to 3 times faster.`);
  return { coldStartMs: ms, pageReadyMs: contentMs };
});
if (!page) { finish(); }

await step('map and list load', () => c.loads(page));
await step('fully enclosed filter', () => c.fullyEnclosedFilter(page));
await step('search by place name', () => c.searchPlace(page));
await step('place details open and close', () => c.openDetails(page));

await step('Back button closes details instead of leaving the app', async () => {
  await c.openResultsIfPhone(page);
  await page.locator('#list li.it').first().click();
  await page.locator('#sheet').waitFor({ state: 'visible' });
  await pressBack();
  await page.locator('#sheet').waitFor({ state: 'hidden', timeout: 10_000 });
  if (!focusedWindow().includes(PKG)) throw new Error('App is no longer on screen after one Back press');
});

await step('Near me with location', async () => {
  try { adb('emu', 'geo', 'fix', '-0.1527', '51.4791'); } catch {}
  await c.locateButton(page).click();
  // the app waits up to 7 s for a fix; give it 15 s, nudging the emulator's GPS meanwhile
  for (let i = 0; i < 15; i++) {
    if (/km|near/i.test(await page.locator('#stats').innerText())) break;
    if (i % 3 === 2) { try { adb('emu', 'geo', 'fix', '-0.1527', '51.4791'); } catch {} }
    await page.waitForTimeout(1000);
  }
  const stats = await page.locator('#stats').innerText();
  const toast = await page.locator('#toast').innerText().catch(() => '');
  if (!/km|near/i.test(stats)) report.suggestions.push(`"Near me" did not sort by distance on Android (stats: "${stats}"${toast ? `, message: "${toast}"` : ''}).`);
  return { stats, toast };
});

await step('layout audit', async () => { const issues = await c.layoutAudit(page); report.suggestions.push(...issues); return issues; });

await step('no crashes or JavaScript errors', async () => {
  const crash = adb('logcat', '-d', '-b', 'crash');
  let anr = '';
  try { adb('shell', 'pidof', PKG); } catch { anr = 'process gone'; }
  if (adb('logcat', '-d', '-v', 'brief').includes('ANR in ' + PKG)) throw new Error('The app stopped responding (ANR) during the run');
  if (crash.includes(PKG)) throw new Error('App crashed:\n' + crash.split('\n').slice(0, 15).join('\n'));
  if (anr) throw new Error('App process is not running at the end of the run');
  if (report.errors.length) throw new Error('JavaScript errors:\n' + report.errors.slice(0, 5).join('\n'));
});

finish();

function finish() {
  try { fs.writeFileSync(`${OUT}/logcat.txt`, adb('logcat', '-d', '-v', 'time')); } catch {}
  fs.writeFileSync(`${OUT}/android-results.json`, JSON.stringify(report, null, 1));
  console.log(failed ? `${failed} Android checks failed` : 'All Android checks passed');
  process.exit(failed ? 1 : 0);
}
