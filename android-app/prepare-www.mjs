// Copies the website into www/ for the Android app, with Leaflet bundled so the map works offline.
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const site = path.resolve(here, '..');
const www = path.join(here, 'www');
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'vendor'), { recursive: true });
for (const f of ['data.js', 'places.js', 'reports-config.js', 'reports.js', 'community.js']) fs.copyFileSync(path.join(site, f), path.join(www, f));
// Newer files: copied when present. The check at the end fails if a page needs one that is missing.
const PAGES = ['terms.html', 'privacy.html', 'delete-account.html'];
for (const f of ['outlines.js', 'usage.js', ...PAGES]) if (fs.existsSync(path.join(site, f))) fs.copyFileSync(path.join(site, f), path.join(www, f));
fs.cpSync(path.join(site, 't'), path.join(www, 't'), { recursive: true });
fs.cpSync(path.join(site, 'vendor'), path.join(www, 'vendor'), { recursive: true });
const lf = path.join(here, 'node_modules', 'leaflet', 'dist');
fs.copyFileSync(path.join(lf, 'leaflet.js'), path.join(www, 'vendor', 'leaflet.js'));
fs.copyFileSync(path.join(lf, 'leaflet.css'), path.join(www, 'vendor', 'leaflet.css'));
fs.cpSync(path.join(lf, 'images'), path.join(www, 'vendor', 'images'), { recursive: true });
const mc = path.join(here, 'node_modules', 'leaflet.markercluster', 'dist');
fs.copyFileSync(path.join(mc, 'leaflet.markercluster.js'), path.join(www, 'vendor', 'leaflet.markercluster.js'));
fs.copyFileSync(path.join(mc, 'MarkerCluster.css'), path.join(www, 'vendor', 'MarkerCluster.css'));
let html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
const before = html;
html = html.replace(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/leaflet\/1\.9\.4\/leaflet\.min\.css/g, 'vendor/leaflet.css')
           .replace(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/leaflet\/1\.9\.4\/leaflet\.min\.js/g, 'vendor/leaflet.js')
           .replace(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/leaflet\.markercluster\/1\.5\.3\/MarkerCluster\.css/g, 'vendor/MarkerCluster.css')
           .replace(/https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/leaflet\.markercluster\/1\.5\.3\/leaflet\.markercluster\.js/g, 'vendor/leaflet.markercluster.js')
           .replace(/\s(integrity|crossorigin)="[^"]*"/g, '');
if (html === before || /cdnjs\.cloudflare\.com/.test(html)) throw new Error('Leaflet CDN links not found or not replaced in index.html');
html = html.replace('<head>', '<head>\n<script>window.IS_APP=true</script>');
fs.writeFileSync(path.join(www, 'index.html'), html);

// Links inside the app: terms, privacy and account deletion open the bundled copies, so they work offline.
// Place and borough pages are not bundled, so links to those go to the website.
const SITE = 'https://sotnix.github.io/london-dog-parks/';
const text = fs.readdirSync(www).filter(f => /\.(html|js)$/.test(f));
for (const f of text) {
  const file = path.join(www, f), old = fs.readFileSync(file, 'utf8');
  const now = old.replace(/https:\/\/sotnix\.github\.io\/london-dog-parks\/(terms|privacy|delete-account)\.html/g, '$1.html')
    .replace(/(\shref=\\?["'])(?:\.\/)?((?:place|borough)\/)/g, `$1${SITE}$2`);
  if (now !== old) fs.writeFileSync(file, now);
}

// Every script, stylesheet and page that a bundled page asks for must be in www.
const problems = [];
for (const f of text.filter(f => f.endsWith('.html'))) {
  const page = fs.readFileSync(path.join(www, f), 'utf8');
  const need = [...page.matchAll(/<script\b[^>]*?\ssrc=["']([^"']+)["']/gi), ...page.matchAll(/<link\b(?=[^>]*rel=["']stylesheet["'])[^>]*?\shref=["']([^"']+)["']/gi)].map(m => m[1]);
  for (const src of need) {
    if (/^(https?:)?\/\//.test(src)) { if (/\.js(\?|$)/.test(src)) problems.push(`${f} loads ${src} from the internet, so it would fail offline`); continue; }
    if (!fs.existsSync(path.join(www, src.split(/[?#]/)[0]))) problems.push(`${f} needs ${src}, which is not in www`);
  }
}
for (const f of text) for (const p of PAGES) {
  if (fs.readFileSync(path.join(www, f), 'utf8').includes(p) && !fs.existsSync(path.join(www, p))) problems.push(`${f} links to ${p}, which is not in www`);
}
if (problems.length) throw new Error('The app would be missing files:\n  ' + [...new Set(problems)].join('\n  ') + '\nAdd them to the site, or to the copy list in android-app/prepare-www.mjs.');
console.log('www ready:', fs.readdirSync(www).join(', '));
