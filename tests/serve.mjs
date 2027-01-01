// Static server for the tests. Two ports:
//   PORT (default 4173)   the files packed into the Android app, android-app/www (Leaflet bundled)
//   PORT + 1              the website itself, straight from the repo root (the tests supply Leaflet, see lib/fixtures.mjs)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const repo = path.resolve(import.meta.dirname, '..');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain' };
const port = Number(process.env.PORT || 4173);
const serve = (root, at) => http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (p !== root && !p.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  if (fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) {
    if (!p.endsWith(path.sep)) { res.writeHead(301, { location: req.url.split('?')[0] + '/' }); return res.end(); }
    p = path.join(p, 'index.html');
  }
  fs.readFile(p, (err, body) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  });
}).listen(at, () => console.log(`serving ${root} on http://localhost:${at}`));
serve(repo, port + 1);
serve(path.join(repo, 'android-app', 'www'), port);
