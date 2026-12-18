// Copies the website into www/ for the Android app, with Leaflet bundled so the map works offline.
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const site = path.resolve(here, '..');
const www = path.join(here, 'www');
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(path.join(www, 'vendor'), { recursive: true });
for (const f of ['data.js', 'places.js', 'reports-config.js', 'reports.js', 'community.js']) fs.copyFileSync(path.join(site, f), path.join(www, f));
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
console.log('www ready:', fs.readdirSync(www).join(', '));
