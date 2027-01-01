// Builds results/summary.md from the website and Android results, for the GitHub run page and the test-report release.
import fs from 'node:fs';
const read = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const L = [];
const web = read('results/web-results.json');
L.push(`# App test report`, '', `Run: ${process.env.RUN_URL || 'local'} · commit ${(process.env.GITHUB_SHA || '').slice(0, 7)} · ${new Date().toISOString().slice(0, 16)}Z`, '');
if (web) {
  L.push('## Website (desktop and phone browser), data and database rules', '');
  const tests = [];
  const walk = (s) => { (s.suites || []).forEach(walk); (s.specs || []).forEach((sp) => sp.tests.forEach((t) => tests.push({ title: sp.title, file: sp.file, project: t.projectName, status: t.results.at(-1)?.status, error: t.results.at(-1)?.error?.message, notes: t.annotations }))); };
  web.suites.forEach(walk);
  // one line per file, then every failure in full
  const ok = (t) => t.status === 'passed' || t.status === 'skipped', files = new Map();
  for (const t of tests) { const k = `${t.project}: ${t.file}`; files.set(k, [...(files.get(k) || []), t]); }
  for (const [k, ts] of files) L.push(`- ${ts.every(ok) ? '✅' : '❌'} ${k}: ${ts.filter((t) => t.status === 'passed').length} passed${ts.some((t) => !ok(t)) ? `, ${ts.filter((t) => !ok(t)).length} failed` : ''}${ts.some((t) => t.status === 'skipped') ? `, ${ts.filter((t) => t.status === 'skipped').length} not for this screen size` : ''}`);
  const bad = tests.filter((t) => !ok(t));
  if (bad.length) L.push('', '### Failures', '', ...bad.map((t) => `- ❌ [${t.project}] ${t.title}${t.error ? `\n  \`${t.error.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 240)}\`` : ''}`));
  const tips = [...new Set(tests.flatMap((t) => (t.notes || []).filter((a) => a.type === 'suggestion').map((a) => `- [${t.project}] ${a.description}`)))];
  if (tips.length) L.push('', '### Suggestions', '', ...tips);
  L.push('');
} else L.push('## Website', '', 'No website results (job did not run or failed before tests).', '');
const and = read('results/android/android-results.json');
if (and) {
  L.push(`## Android app (${and.device.model}, Android SDK ${and.device.sdk}, WebView ${and.device.webview || '?'})`, '');
  for (const s of and.steps) L.push(`- ${s.ok ? '✅' : '❌'} ${s.name} (${(s.ms / 1000).toFixed(1)} s)${s.error ? `\n  \`${s.error.split('\n')[0].slice(0, 200)}\`` : ''}${s.detail?.coldStartMs ? ` · cold start ${s.detail.coldStartMs} ms, page ready ${s.detail.pageReadyMs} ms` : ''}`);
  if (and.suggestions.length) L.push('', '### Suggestions from the Android run', '', ...[...new Set(and.suggestions)].map((s) => `- ${s}`));
  L.push('');
} else L.push('## Android app', '', 'No Android results (emulator job did not run or failed before tests).', '');
L.push('Screenshots are attached to the `test-report` release next to this file.');
fs.writeFileSync('results/summary.md', L.join('\n'));
console.log(L.join('\n'));
