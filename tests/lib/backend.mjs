// A small local Supabase: the real SQL from setup/*.sql on PGlite (Postgres compiled to WebAssembly), behind an HTTP server
// that speaks the parts of PostgREST, Auth and Storage that vendor/supabase.js uses. Every request runs as the same
// database role, with the same JWT claims, as on the live project, so row level security, grants and triggers are the real ones.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { png } from './png.mjs';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
// the order the files are meant to be run in; visits is the new one
export const SETUP = ['supabase-reports', 'supabase-review-owners', 'supabase-community', 'supabase-require-sign-in', 'supabase-visits'];
export const hasVisits = () => fs.existsSync(path.join(ROOT, 'setup', 'supabase-visits.sql'));
const sqlFile = (n) => fs.readFileSync(path.join(ROOT, 'setup', n + '.sql'), 'utf8');

export async function createDb() {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(fs.readFileSync(path.join(import.meta.dirname, 'stub.sql'), 'utf8'));
  for (const f of SETUP) if (fs.existsSync(path.join(ROOT, 'setup', f + '.sql'))) await runSetup(db, f);
  return db;
}
export async function runSetup(db, name) {
  await db.exec('set role owner_role; set search_path = "$user", public, extensions;');
  try { await db.exec(sqlFile(name)); } catch (e) { await db.exec('rollback').catch(() => {}); e.message = `setup/${name}.sql: ${e.message}`; throw e; } finally { await db.exec('reset role; reset search_path;'); }
}

// Who is asking. null = signed out.
export const claimsOf = (u) => u ? { sub: u.id, role: 'authenticated', aud: 'authenticated', email: u.email || '', is_anonymous: !!u.is_anonymous } : { role: 'anon' };
// Run fn(tx) as that person, the way PostgREST does.
export async function as(db, user, fn, { ip = '203.0.113.1', commit = true } = {}) {
  const c = claimsOf(user), ROLL = {};
  let out;
  try {
    await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims',$1,true), set_config('request.headers',$2,true), set_config('search_path','public, extensions',true)`, [JSON.stringify(c), JSON.stringify({ 'x-forwarded-for': ip, 'cf-connecting-ip': ip })]);
      await tx.exec(`set local role ${c.role}`);
      out = await fn(tx);
      if (!commit) throw ROLL;
    });
  } catch (e) { if (e !== ROLL) throw e; }
  return out;
}
export async function addUser(db, email, { admin = false, is_anonymous = false } = {}) {
  const { rows: [u] } = await db.query('insert into auth.users (email, is_anonymous) values ($1,$2) on conflict (email) do update set updated_at = now() returning id, email, is_anonymous', [email, is_anonymous]);
  if (admin) await db.query('insert into public.admins (user_id) values ($1) on conflict do nothing', [u.id]);
  return u;
}
export async function resetDb(db) {
  const { rows } = await db.query(`select format('%I.%I', schemaname, tablename) t from pg_tables where schemaname in ('public','auth')`);
  await db.exec(`set storage.allow_delete_query = 'true'; delete from storage.objects; reset storage.allow_delete_query; truncate ${rows.map((r) => r.t).join(',')} restart identity cascade;`);
}

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const SECRET = 'local-test-secret';
const sign = (p) => { const h = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(p); return h + '.' + crypto.createHmac('sha256', SECRET).update(h).digest('base64url'); };
const verify = (t) => { const [h, p, s] = String(t).split('.'); if (!s || crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url') !== s) return null; return JSON.parse(Buffer.from(p, 'base64url')); };
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new HttpErr(400, 'PGRST100', `unsupported in the test backend: column "${s}"`); return `"${s}"`; };
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
class HttpErr extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const PHOTO = png(60, 40);

export async function startBackend() {
  const db = await createDb();
  const files = new Map(); // storage contents
  const B = { db, files, log: [], down: false, codes: new Map(), passwords: new Map(), googleUser: 'google.visitor@example.com', ip: '203.0.113.1', onRequest: null };

  const sessionFor = async (u) => {
    const now = Math.floor(Date.now() / 1000), refresh_token = crypto.randomUUID();
    await db.query('insert into auth.refresh_tokens (token, user_id) values ($1,$2)', [refresh_token, u.id]);
    const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, is_anonymous: u.is_anonymous, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() };
    return { access_token: sign({ ...claimsOf(u), iat: now, exp: now + 3600, session_id: crypto.randomUUID() }), token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token, user };
  };
  B.sessionFor = sessionFor;
  B.user = (email, o) => addUser(db, email, o);
  B.reset = async () => { await resetDb(db); files.clear(); B.log.length = 0; B.down = false; B.codes.clear(); B.passwords.clear(); B.onRequest = null; };
  B.sql = async (q, p) => (await db.query(q, p)).rows;
  B.as = (u, fn, o) => as(db, u, fn, o);

  const userFrom = async (req) => {
    const t = (req.headers.authorization || '').replace(/^Bearer /i, '');
    if (!t.includes('.')) return null; // the publishable key
    const c = verify(t);
    if (!c || c.exp < Date.now() / 1000) throw new HttpErr(401, 'PGRST301', 'JWT expired');
    return { id: c.sub, email: c.email, is_anonymous: c.is_anonymous, role: c.role };
  };

  // ---------- PostgREST ----------
  const colTypes = async (table) => Object.fromEntries((await db.query(`select a.attname n, format_type(a.atttypid,a.atttypmod) t from pg_attribute a where a.attrelid = to_regclass($1) and a.attnum > 0 and not attisdropped`, [`public."${table}"`])).rows.map((r) => [r.n, r.t]));
  function cond(col, expr) {
    const c = ident(col);
    let m = /^(not\.)?([a-z]+)(?:\([a-z]+\))?\.([\s\S]*)$/.exec(expr);
    if (!m) throw new HttpErr(400, 'PGRST100', `cannot parse filter ${expr}`);
    const [, not, op, v] = m, OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike', cs: '@>', cd: '<@', ov: '&&' };
    let s;
    if (op === 'is') { if (!/^(null|true|false|not_null|unknown)$/i.test(v)) throw new HttpErr(400, 'PGRST100', 'bad is filter'); s = `${c} is ${v.replace('_', ' ')}`; }
    else if (op === 'in') { const items = v.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) || []; s = items.length ? `${c} in (${items.map((x) => lit(x[0] === '"' ? JSON.parse(x) : x)).join(',')})` : 'false'; }
    else if (OPS[op]) s = `${c} ${OPS[op]} ${lit(/like/.test(op) ? v.replace(/\*/g, '%') : v)}`;
    else throw new HttpErr(400, 'PGRST100', `unsupported in the test backend: ${op}`);
    return not ? `not (${s})` : s;
  }
  function logic(str, join) { // (a.eq.1,and(b.gt.2,c.is.null))
    const inner = str.replace(/^\(|\)$/g, ''), parts = []; let d = 0, q = false, cur = '';
    for (const ch of inner) { if (ch === '"') q = !q; if (!q && ch === '(') d++; if (!q && ch === ')') d--; if (ch === ',' && !d && !q) { parts.push(cur); cur = ''; } else cur += ch; }
    if (cur) parts.push(cur);
    return '(' + parts.map((p) => { const g = /^(and|or)(\(.*\))$/.exec(p); if (g) return logic(g[2], g[1]); const i = p.indexOf('.'); return cond(p.slice(0, i), p.slice(i + 1)); }).join(` ${join} `) + ')';
  }
  const SPECIAL = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or', 'and', 'apikey']);
  const where = (q) => { const w = []; for (const [k, v] of q) { if (k === 'or' || k === 'and') w.push(logic(v, k)); else if (!SPECIAL.has(k)) w.push(cond(k, v)); } return w.length ? ' where ' + w.join(' and ') : ''; };
  const cols = (s) => !s || s === '*' ? '*' : s.split(',').map((c) => { const m = /^(?:([a-z0-9_]+):)?([a-z0-9_]+|\*)$/i.exec(c.trim()); if (!m) throw new HttpErr(400, 'PGRST100', `unsupported in the test backend: select=${c}`); return m[2] === '*' ? '*' : ident(m[2]) + (m[1] ? ' as ' + ident(m[1]) : ''); }).join(',');
  const order = (q) => q.get('order') ? ' order by ' + q.get('order').split(',').map((o) => { const [c, ...r] = o.split('.'); return ident(c) + (r.includes('desc') ? ' desc' : ' asc') + (r.includes('nullsfirst') ? ' nulls first' : r.includes('nullslast') ? ' nulls last' : ''); }).join(',') : '';
  const page = (q, req) => { let l = q.get('limit'), o = q.get('offset'); const r = /^(\d+)-(\d+)$/.exec(req.headers.range || ''); if (r && !l) { o = r[1]; l = r[2] - r[1] + 1; } return (l ? ` limit ${Math.min(+l, 1000)}` : ' limit 1000') + (o ? ` offset ${+o}` : ''); };

  async function rest(req, url, body) {
    const user = await userFrom(req), q = url.searchParams, prefer = req.headers.prefer || '', name = decodeURIComponent(url.pathname.slice('/rest/v1/'.length));
    const single = /pgrst\.object/.test(req.headers.accept || ''), ret = /return=representation/.test(prefer);
    const ip = req.headers['x-test-ip'] || B.ip;
    if (name.startsWith('rpc/')) {
      const fn = name.slice(4); ident(fn);
      const { rows: [f] } = await db.query(`select p.proretset rset, t.typname, t.typtype, coalesce(p.proargnames[1:p.pronargs],'{}') args, array(select format_type(x,null) from unnest(p.proargtypes::oid[]) x) types from pg_proc p join pg_type t on t.oid=p.prorettype where p.proname=$1 and p.pronamespace='public'::regnamespace`, [fn]);
      const args = req.method === 'GET' || req.method === 'HEAD' ? Object.fromEntries([...q].filter(([k]) => !SPECIAL.has(k))) : (body.length ? JSON.parse(body) : {});
      const bad = f && Object.keys(args).find((k) => !f.args.includes(k));
      if (!f || bad) throw new HttpErr(404, 'PGRST202', `Could not find the function public.${fn}(${Object.keys(args).join(', ')}) in the schema cache`);
      const names = Object.keys(args), isRow = f.rset || f.typtype === 'c' || f.typname === 'record', composite = f.typtype === 'c' || f.typname === 'record';
      return await as(db, user, async (tx) => {
        const call = names.length ? `from json_to_record($1::json) as _a(${names.map((n) => `${ident(n)} ${f.types[f.args.indexOf(n)]}`).join(',')}), lateral "${fn}"(${names.map((n) => `${ident(n)} := _a.${ident(n)}`).join(',')}) as _f` : `from "${fn}"() as _f`;
        const params = names.length ? [JSON.stringify(args)] : [];
        if (f.typname === 'void') { await tx.query(`select 1 ${call}`, params); return { status: 204 }; }
        if (isRow && composite) {
          const { rows: [r] } = await tx.query(`select coalesce(json_agg(r),'[]')::text j from (select ${cols(q.get('select')) === '*' ? '_f.*' : cols(q.get('select'))} ${call}${where(req.method === 'POST' ? q : new URLSearchParams())}${order(q)}${page(q, req)}) r`, params);
          const a = JSON.parse(r.j); return one(a, single || !f.rset);
        }
        const { rows } = await tx.query(`select to_json(_f) v ${call}`, params);
        return { status: 200, body: f.rset ? rows.map((r) => r.v) : rows[0]?.v ?? null };
      }, { ip });
    }
    const types = await colTypes(name);
    if (!Object.keys(types).length) throw new HttpErr(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`);
    const T = `public."${name}"`;
    return await as(db, user, async (tx) => {
      let sql, params = [];
      if (req.method === 'GET' || req.method === 'HEAD') {
        const { rows: [r] } = await tx.query(`select coalesce(json_agg(r),'[]')::text j from (select ${cols(q.get('select'))} from ${T}${where(q)}${order(q)}${page(q, req)}) r`);
        const a = JSON.parse(r.j), res = one(a, single);
        if (/count=/.test(prefer)) { const { rows: [n] } = await tx.query(`select count(*)::int n from ${T}${where(q)}`); res.headers = { 'content-range': `${a.length ? '0-' + (a.length - 1) : '*'}/${n.n}` }; }
        return res;
      }
      const returning = ret ? ` returning ${cols(q.get('select'))}` : '';
      if (req.method === 'POST') {
        const parsed = JSON.parse(body), list = Array.isArray(parsed) ? parsed : [parsed];
        if (!list.length) return { status: 201, body: ret ? [] : undefined };
        const keys = q.get('columns') ? q.get('columns').split(',').map((c) => c.replace(/"/g, '')) : Object.keys(list[0]);
        const miss = keys.find((k) => !types[k]);
        if (miss) throw new HttpErr(400, 'PGRST204', `Could not find the '${miss}' column of '${name}' in the schema cache`);
        const k = keys.map(ident).join(',');
        sql = `insert into ${T} (${k}) select ${k} from json_to_recordset($1::json) as _(${keys.map((c) => `${ident(c)} ${types[c]}`).join(',')})`;
        params = [JSON.stringify(list)];
        const dup = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1];
        if (dup) {
          const on = q.get('on_conflict')?.split(',') || (await tx.query(`select a.attname n from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=$1::regclass and i.indisprimary`, [T])).rows.map((r) => r.n);
          sql += ` on conflict (${on.map(ident).join(',')}) do ` + (dup === 'ignore' ? 'nothing' : `update set ${keys.map((c) => `${ident(c)}=excluded.${ident(c)}`).join(',')}`);
        }
      } else if (req.method === 'PATCH') {
        const v = JSON.parse(body), keys = Object.keys(v), miss = keys.find((k) => !types[k]);
        if (miss) throw new HttpErr(400, 'PGRST204', `Could not find the '${miss}' column of '${name}' in the schema cache`);
        sql = `update ${T} set ${keys.map((c) => `${ident(c)} = (select _b.${ident(c)} from json_to_record($1::json) as _b(${ident(c)} ${types[c]}))`).join(',')}${where(q)}`;
        params = [JSON.stringify(v)];
      } else if (req.method === 'DELETE') sql = `delete from ${T}${where(q)}`;
      else throw new HttpErr(405, '', 'method');
      const r = await tx.query(sql + returning, params);
      if (!ret) return { status: req.method === 'POST' ? 201 : 204 };
      const o = one(r.rows, single); if (req.method === 'POST') o.status = 201; return o;
    }, { ip });
  }
  function one(a, single) {
    if (!single) return { status: 200, body: a };
    if (a.length !== 1) throw new HttpErr(406, 'PGRST116', `JSON object requested, multiple (or no) rows returned (${a.length})`);
    return { status: 200, body: a[0] };
  }

  // ---------- Auth ----------
  async function auth(req, url, body) {
    const p = url.pathname.slice('/auth/v1'.length), j = body.length ? JSON.parse(body) : {};
    const find = async (email) => (await db.query('select id,email,is_anonymous from auth.users where email=$1', [String(email).toLowerCase()])).rows[0];
    const bad = (s, code, msg) => ({ status: s, body: { code: s, error_code: code, msg } });
    if (p === '/settings') return { status: 200, body: { external: { google: true, email: true, anonymous_users: false }, disable_signup: false } };
    if (p === '/otp') { const c = '123456'; B.codes.set(j.email, c); return { status: 200, body: {} }; }
    if (p === '/verify') { if (B.codes.get(j.email) !== j.token) return bad(403, 'otp_expired', 'Token has expired or is invalid'); B.codes.delete(j.email); return { status: 200, body: await sessionFor(await find(j.email) || await addUser(db, j.email)) }; }
    if (p === '/token') {
      const g = url.searchParams.get('grant_type');
      if (g === 'password') { const u = await find(j.email); if (!u || B.passwords.get(j.email) !== j.password) return bad(400, 'invalid_credentials', 'Invalid login credentials'); return { status: 200, body: await sessionFor(u) }; }
      if (g === 'refresh_token') { const { rows: [u] } = await db.query('select u.id,u.email,u.is_anonymous from auth.refresh_tokens r join auth.users u on u.id::text=r.user_id where r.token=$1', [j.refresh_token]); return u ? { status: 200, body: await sessionFor(u) } : bad(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found'); }
    }
    if (p === '/authorize') { // Google, straight back with a session in the address, like the implicit flow
      const s = await sessionFor(await find(B.googleUser) || await addUser(db, B.googleUser));
      const to = url.searchParams.get('redirect_to');
      const h = new URLSearchParams({ access_token: s.access_token, expires_at: s.expires_at, expires_in: 3600, refresh_token: s.refresh_token, token_type: 'bearer' });
      return { status: 302, headers: { location: `${to}#${h}` } };
    }
    if (p === '/user') { const u = await userFrom(req); const r = u && (await db.query('select id,email,is_anonymous from auth.users where id=$1', [u.id])).rows[0]; return r ? { status: 200, body: { ...r, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } } : bad(403, 'user_not_found', 'User from sub claim in JWT does not exist'); }
    if (p === '/logout') return { status: 204 };
    return bad(404, 'not_found', 'unsupported in the test backend: auth' + p);
  }

  // ---------- Storage ----------
  const sErr = (s, error, message) => ({ status: 400, body: { statusCode: String(s), error, message } });
  async function storage(req, url, body) {
    const p = decodeURIComponent(url.pathname.slice('/storage/v1/'.length));
    let m;
    if ((m = /^object\/public\/([^/]+)\/(.+)$/.exec(p)) || (m = /^render\/image\/public\/([^/]+)\/(.+)$/.exec(p))) {
      const f = files.get(m[1] + '/' + m[2]);
      return f ? { status: 200, raw: f.body, headers: { 'content-type': f.type } } : sErr(404, 'not_found', 'Object not found');
    }
    const user = await userFrom(req);
    if (req.method === 'POST' && (m = /^object\/list\/([^/]+)$/.exec(p))) {
      const { prefix = '', limit = 100 } = JSON.parse(body), pre = prefix ? prefix.replace(/\/$/, '') + '/' : '';
      const rows = await as(db, user, async (tx) => (await tx.query(`select id, substr(name, length($2)+1) as name, metadata, created_at from storage.objects where bucket_id=$1 and starts_with(name,$2) order by name limit $3`, [m[1], pre, limit])).rows);
      return { status: 200, body: rows };
    }
    if (req.method === 'DELETE' && (m = /^object\/([^/]+)$/.exec(p))) {
      const { prefixes } = JSON.parse(body);
      const rows = await as(db, user, async (tx) => { await tx.exec(`set local storage.allow_delete_query = 'true'`); return (await tx.query('delete from storage.objects where bucket_id=$1 and name = any($2) returning id, bucket_id, name', [m[1], prefixes])).rows; });
      rows.forEach((r) => files.delete(r.bucket_id + '/' + r.name));
      return { status: 200, body: rows };
    }
    if (req.method === 'POST' && (m = /^object\/([^/]+)\/(.+)$/.exec(p))) {
      let data = body, type = req.headers['content-type'] || '';
      if (/^multipart/.test(type)) { const fd = await new Response(body, { headers: { 'content-type': type } }).formData(); for (const v of fd.values()) if (typeof v !== 'string') { data = Buffer.from(await v.arrayBuffer()); type = v.type; } }
      const { rows: [b] } = await db.query('select * from storage.buckets where id=$1', [m[1]]);
      if (!b) return sErr(404, 'Bucket not found', 'Bucket not found');
      if (b.allowed_mime_types && !b.allowed_mime_types.includes(type)) return sErr(415, 'invalid_mime_type', `mime type ${type} is not supported`);
      if (b.file_size_limit && data.length > b.file_size_limit) return sErr(413, 'Payload too large', 'The object exceeded the maximum allowed size');
      try { await as(db, user, (tx) => tx.query('insert into storage.objects (bucket_id,name,owner,owner_id,metadata) values ($1,$2,$3::uuid,$3::text,$4)', [m[1], m[2], user?.id ?? null, { size: data.length, mimetype: type }])); } catch (e) { return e.code === '23505' ? sErr(409, 'Duplicate', 'The resource already exists') : sErr(403, 'Unauthorized', e.message); }
      files.set(m[1] + '/' + m[2], { body: data, type });
      return { status: 200, body: { Key: m[1] + '/' + m[2], Id: crypto.randomUUID() } };
    }
    return sErr(404, 'not_found', 'unsupported in the test backend: storage ' + req.method + ' ' + p);
  }

  const server = http.createServer(async (req, res) => {
    if (B.down) return req.socket.destroy();
    const cors = { 'access-control-allow-origin': req.headers.origin || '*', 'access-control-allow-headers': req.headers['access-control-request-headers'] || '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'content-range' };
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS', 'access-control-max-age': '600' }); return res.end(); }
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks), url = new URL(req.url, 'http://x');
    let r;
    try {
      r = B.onRequest?.(req.method, url, body) ||
        (url.pathname.startsWith('/rest/v1/') ? await rest(req, url, body) : url.pathname.startsWith('/auth/v1') ? await auth(req, url, body) : url.pathname.startsWith('/storage/v1/') ? await storage(req, url, body) : { status: 404 });
    } catch (e) {
      const anon = !(req.headers.authorization || '').includes('.');
      const st = e.status || ({ 42501: anon ? 401 : 403, 23505: 409, 23503: 409, 42883: 404, '42P01': 404 })[e.code] || (/^(P0001|2|42)/.test(e.code || '') ? 400 : 500);
      r = { status: st, body: { code: e.code || 'XX000', message: e.message, details: e.detail ?? null, hint: e.hint ?? null } };
    }
    B.log.push({ method: req.method, path: url.pathname, query: url.search, status: r.status, body: body.length < 5000 ? body.toString() : `<${body.length} bytes>`, error: r.status >= 400 ? r.body : undefined });
    const raw = r.raw ?? (r.body === undefined ? '' : JSON.stringify(r.body));
    res.writeHead(r.status, { 'content-type': 'application/json', ...cors, ...r.headers });
    res.end(req.method === 'HEAD' ? undefined : raw);
  });
  await new Promise((r) => server.listen(Number(process.env.BACKEND_PORT || 0), '127.0.0.1', r));
  B.url = `http://127.0.0.1:${server.address().port}`;
  B.photo = PHOTO;
  B.addPhoto = async (user, place_id, o = {}) => { // a photo already uploaded and approved
    const f = `${user.id}/${crypto.randomUUID()}.jpg`;
    for (const n of [f, f.replace('.jpg', '.t.jpg')]) { await db.query('insert into storage.objects (bucket_id,name,owner,owner_id) values ($1,$2,$3::uuid,$3::text)', ['photos', n, user.id]); files.set('photos/' + n, { body: PHOTO, type: 'image/jpeg' }); }
    const [p] = await B.as(user, async (tx) => (await tx.query('insert into public.photos (place_id,path,caption,nickname) values ($1,$2,$3,$4) returning id,path', [place_id, f, o.caption ?? null, o.nickname ?? null])).rows, { ip: o.ip || '198.51.100.7' });
    if (o.approved !== false) await B.asAdminSql('update public.photos set approved=true where id=$1', [p.id]);
    return p;
  };
  // triggers reset approved/hidden for anyone but admins, so switch them off for set-up data
  B.asAdminSql = async (q, p) => { await db.exec('set session_replication_role = replica'); try { return (await db.query(q, p)).rows; } finally { await db.exec('set session_replication_role = origin'); } };
  B.close = async () => { server.closeAllConnections(); server.close(); await db.close(); };
  return B;
}
