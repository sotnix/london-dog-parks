// Who may do what, for the tables that exist today. anon = signed out, ghost = the old invisible accounts, A and B = visitors.
import { test, expect } from '../lib/db.mjs';
import { as } from '../lib/backend.mjs';
const REPORT = `insert into public.reports (place_id,status,comment,nickname) values ('P001','fenced',$1,'Ann') returning id`;
const PLACE = `insert into public.user_places (name,lat,lng) values ($1,51.5,-0.1) returning id`;
const denied = (r) => { expect(r.ok && r.n > 0, 'should be refused, got ' + JSON.stringify(r)).toBe(false); };
const allowed = (r) => { expect(r.error).toBeUndefined(); expect(r.n).toBeGreaterThan(0); return r; };

test('reports: reading', async ({ who, run, raw }) => {
  allowed(await run(who.A, REPORT, ['visible'])); allowed(await run(who.A, REPORT, ['gone']));
  await raw(`update public.reports set hidden=true where comment='gone'`);
  const q = 'select comment from public.reports order by id';
  for (const p of ['anon', 'A', 'B', 'ghost']) expect((await run(who[p], q)).rows.map((r) => r.comment), p).toEqual(['visible']);
  expect((await run(who.admin, q)).n).toBe(2);
  for (const p of ['anon', 'A', 'admin']) for (const t of ['reports', 'photos', 'user_places']) { denied(await run(who[p], `select ip_hash from public.${t}`)); expect((await run(who[p], `select ip_hash from public.${t}`)).error).toMatch(/permission denied/); }
});
test('reports: posting needs a real account and the owner cannot be faked', async ({ who, run }) => {
  denied(await run(who.anon, REPORT, ['x'])); denied(await run(who.ghost, REPORT, ['x']));
  const { rows: [r] } = allowed(await run(who.A, REPORT, ['mine']));
  expect((await run(who.anon, 'select user_id, hidden from public.reports where id=$1', [r.id])).rows[0]).toEqual({ user_id: who.A.id, hidden: false });
  denied(await run(who.A, `insert into public.reports (place_id,status,user_id) values ('P001','fenced',$1)`, [who.B.id]));
  denied(await run(who.A, `insert into public.reports (place_id,status,hidden) values ('P001','fenced',true)`));
  denied(await run(who.A, `insert into public.reports (place_id,status,created_at) values ('P001','fenced',now()-interval '1 year')`));
});
test('reports: bad values, links, length and posting speed', async ({ who, run }) => {
  for (const [p, s, c] of [['P001', 'nonsense', null], ['bad id!', 'fenced', null], ['P001', 'fenced', 'x'.repeat(501)], ['P001', 'fenced', 'go to http://a.b'], ['P001', 'fenced', 'www.spam.com']]) denied(await run(who.A, 'insert into public.reports (place_id,status,comment) values ($1,$2,$3)', [p, s, c]));
  for (let i = 0; i < 5; i++) allowed(await run(who.A, REPORT, ['n' + i], { ip: '9.9.9.9' }));
  const r = await run(who.A, REPORT, ['too many'], { ip: '9.9.9.9' }); denied(r); expect(r.error).toContain('Too many');
  allowed(await run(who.B, REPORT, ['another person'], { ip: '8.8.8.8' }));
});
test('reports: editing and deleting', async ({ who, run, raw }) => {
  const id = (await run(who.A, REPORT, ['one'])).rows[0].id, U = 'update public.reports set comment=$1 where id=$2', D = 'delete from public.reports where id=$1';
  for (const p of ['anon', 'B', 'ghost']) { denied(await run(who[p], U, ['hacked', id])); denied(await run(who[p], D, [id])); }
  allowed(await run(who.A, U, ['two', id]));
  await run(who.A, 'update public.reports set hidden=true where id=$1', [id]);
  const see = async () => (await run(who.admin, 'select comment,hidden,user_id,place_id,updated_at from public.reports where id=$1', [id])).rows[0];
  expect(await see()).toMatchObject({ comment: 'two', hidden: false, user_id: who.A.id }); expect((await see()).updated_at).toBeTruthy();
  denied(await run(who.A, 'update public.reports set user_id=$1 where id=$2', [who.B.id, id])); denied(await run(who.A, `update public.reports set place_id='P002' where id=$1`, [id]));
  allowed(await run(who.admin, 'update public.reports set hidden=true where id=$1', [id]));
  await run(who.A, 'update public.reports set hidden=false where id=$1', [id]); expect((await see()).hidden, 'the writer cannot unhide').toBe(true);
  await raw('update public.reports set hidden=false'); allowed(await run(who.A, D, [id]));
  const b = (await run(who.B, REPORT, ['b'])).rows[0].id; allowed(await run(who.admin, D, [b]));
  const [g] = await raw(`insert into public.reports (place_id,status,user_id) values ('P001','fenced',$1) returning id`, [who.ghost.id]);
  denied(await run(who.ghost, U, ['x', g.id])); allowed(await run(who.ghost, D, [g.id]));
});
test('visitor places: wait for approval, only the owner and admins see or change them', async ({ who, run }) => {
  denied(await run(who.anon, PLACE, ['Place'])); denied(await run(who.ghost, PLACE, ['Place']));
  const id = allowed(await run(who.A, PLACE, ['Ann Field'])).rows[0].id, S = 'select name,approved,hidden from public.user_places where id=$1', U = 'update public.user_places set name=$1 where id=$2';
  for (const [p, n] of [['anon', 0], ['B', 0], ['ghost', 0], ['A', 1], ['admin', 1]]) expect((await run(who[p], S, [id])).n, p).toBe(n);
  await run(who.A, 'update public.user_places set approved=true where id=$1', [id]); expect((await run(who.A, S, [id])).rows[0].approved, 'no approving your own').toBe(false);
  for (const p of ['anon', 'B', 'ghost']) { denied(await run(who[p], U, ['Hacked', id])); denied(await run(who[p], 'delete from public.user_places where id=$1', [id])); }
  allowed(await run(who.admin, 'update public.user_places set approved=true where id=$1', [id])); expect((await run(who.anon, S, [id])).n).toBe(1);
  allowed(await run(who.A, U, ['Ann Field 2', id])); expect((await run(who.anon, S, [id])).n, 'an edit goes back for approval').toBe(0);
  for (const sql of [`values ('Out',50,-0.1)`, `values ('X',51.5,-0.1)`, `values ('see www.x.com',51.5,-0.1)`]) denied(await run(who.A, `insert into public.user_places (name,lat,lng) ${sql}`));
  for (let i = 0; i < 4; i++) allowed(await run(who.A, PLACE, ['Extra ' + i])); expect((await run(who.A, PLACE, ['Sixth'])).error).toContain('5 places today');
  allowed(await run(who.A, 'delete from public.user_places where id=$1', [id]));
});
test('photos and photo files: only into your own folder, only after upload, only yours to delete', async ({ db, who, run }) => {
  const f = (u, n = 1) => `${u.id}/00000000-0000-4000-8000-00000000000${n}.jpg`, FILE = `insert into storage.objects (bucket_id,name,owner_id) values ('photos',$1,$2) returning id`, ROW = `insert into public.photos (place_id,path) values ('P001',$1) returning id`;
  denied(await run(who.anon, FILE, [f(who.A), null])); denied(await run(who.ghost, FILE, [f(who.ghost), who.ghost.id])); denied(await run(who.B, FILE, [f(who.A), who.B.id]));
  expect((await run(who.A, ROW, [f(who.A)])).error).toContain('did not finish');
  allowed(await run(who.A, FILE, [f(who.A), who.A.id])); denied(await run(who.B, ROW, [f(who.A)]));
  const id = allowed(await run(who.A, ROW, [f(who.A)])).rows[0].id, S = 'select approved from public.photos where id=$1';
  await run(who.A, 'update public.photos set approved=true where id=$1', [id]); expect((await run(who.A, S, [id])).rows[0].approved).toBe(false);
  expect((await run(who.anon, S, [id])).n).toBe(0); expect((await run(who.B, S, [id])).n).toBe(0);
  for (const p of ['anon', 'B', 'ghost']) denied(await run(who[p], 'delete from public.photos where id=$1', [id]));
  expect((await run(who.B, `select name from storage.objects`)).n, 'no listing other people\'s files').toBe(0); expect((await run(who.anon, `select name from storage.objects`)).n).toBe(0);
  const delFile = (u) => as(db, u, async (tx) => { await tx.exec(`set local storage.allow_delete_query='true'`); return (await tx.query('delete from storage.objects where name=$1 returning id', [f(who.A)])).rows.length; }, { commit: false });
  expect([await delFile(who.anon), await delFile(who.B), await delFile(who.A), await delFile(who.admin)], 'deleting the file: signed out, B, its owner, admin').toEqual([0, 0, 1, 1]);
  allowed(await run(who.admin, 'update public.photos set approved=true where id=$1', [id])); expect((await run(who.anon, S, [id])).n).toBe(1);
  allowed(await run(who.A, 'delete from public.photos where id=$1', [id]));
});
test('admins: nobody can read the list or join it', async ({ who, run }) => {
  for (const p of ['anon', 'A', 'ghost', 'admin']) { expect((await run(who[p], 'select * from public.admins')).error, p).toMatch(/permission denied/); expect((await run(who[p], 'insert into public.admins (user_id) values ($1)', [who.A.id])).error).toMatch(/permission denied/); }
  for (const [p, v] of [['anon', false], ['A', false], ['ghost', false], ['admin', true]]) expect((await run(who[p], 'select public.is_admin() v')).rows[0].v, p).toBe(v);
  for (const [p, v] of [['anon', false], ['A', true], ['ghost', false]]) expect((await run(who[p], 'select public.is_signed_in() v')).rows[0].v, p).toBe(v);
  for (const p of ['anon', 'A']) { expect((await run(who[p], 'select email from auth.users')).error, p).toMatch(/permission denied/); expect((await run(who[p], 'select public.request_ip_hash()')).error, p).toMatch(/permission denied/); }
});
test('every public table has row level security, and signed-out visitors can write to none of them (except flags)', async ({ db }) => {
  const { rows } = await db.query(`select c.relname t, c.relrowsecurity rls, array(select p from unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) p where has_any_column_privilege('anon',c.oid,replace(replace(p,'DELETE','SELECT'),'TRUNCATE','SELECT')) and case when p in ('DELETE','TRUNCATE') then has_table_privilege('anon',c.oid,p) else true end) w,
    has_table_privilege('authenticated',c.oid,'TRUNCATE') trunc from pg_class c where relnamespace='public'::regnamespace and relkind in ('r','p')`);
  for (const r of rows) { expect(r.rls, r.t + ' row level security').toBe(true); expect(r.w, r.t + ': what signed-out visitors may do').toEqual(r.t === 'content_flags' ? ['INSERT'] : []); expect(r.trunc, r.t + ' truncate').toBe(false); }
});
test('views, if any, respect row level security', async ({ db }) => {
  const { rows } = await db.query(`select relname, reloptions from pg_class where relnamespace='public'::regnamespace and relkind='v'`);
  for (const r of rows) expect(String(r.reloptions), r.relname).toContain('security_invoker');
});
