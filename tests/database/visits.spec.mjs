// Spec section 3, database: setup/supabase-visits.sql. Visits, fact checks, flags, hiding people, saved places, usage counts,
// the numbers behind each place, and deleting an account.
import { test, expect, hasVisits, runSetup } from '../lib/db.mjs';
test.beforeEach(() => { expect(hasVisits(), 'setup/supabase-visits.sql exists').toBe(true); });
const denied = (r, why = '') => expect(r.ok && r.n > 0, `${why} should be refused, got ${JSON.stringify(r)}`).toBe(false);
const allowed = (r, why = '') => { expect(r.error, why).toBeUndefined(); expect(r.n, why).toBeGreaterThan(0); return r; };
const worked = (r, why = '') => { expect(r.error, why).toBeUndefined(); return r; };

test.describe('visits in reports', () => {
  const V = (o) => { const k = Object.keys(o); return [`insert into public.reports (place_id,${k.join(',')}) values ('P001',${k.map((_, i) => '$' + (i + 1)).join(',')}) returning id`, Object.values(o)]; };
  test('the app installed today still posts and reads', async ({ who, run }) => {
    allowed(await run(who.A, `insert into public.reports (place_id,status,comment,nickname) values ('P001','comment','hi',null) returning id,status,comment,nickname,created_at,updated_at,user_id`));
    allowed(await run(who.anon, `select id,status,comment,nickname,created_at,updated_at,user_id from public.reports where place_id='P001' order by created_at desc limit 30`));
  });
  test('stars, secure, tags and the new kinds', async ({ who, run }) => {
    allowed(await run(who.A, ...V({ status: 'visit', stars: 5, secure: 1, tags: ['secure', 'bin'] })));
    allowed(await run(who.A, ...V({ status: 'visit', stars: 1, tags: ['secure', 'fence_gap', 'gate_broken', 'muddy', 'busy'] })));
    allowed(await run(who.A, ...V({ status: 'visit', stars: 3, tags: ['quiet', 'bin', 'water', 'lit', 'seating'] })));
    allowed(await run(who.A, ...V({ status: 'fixed' })));
    for (const bad of [{ stars: 0 }, { stars: 6 }, { secure: 0 }, { secure: 6 }, { tags: ['nonsense'] }, { tags: ['bin', '<script>'] }]) denied(await run(who.B, ...V({ status: 'visit', ...bad })), JSON.stringify(bad));
    for (const p of ['anon', 'ghost']) denied(await run(who[p], ...V({ status: 'visit', stars: 5 })), p);
    // the order of tags carries no meaning
    expect((await run(who.anon, `select stars,secure,tags from public.reports where status='visit' and secure is not null`)).rows.map((r) => ({ ...r, tags: [...r.tags].sort() }))).toEqual([{ stars: 5, secure: 1, tags: ['bin', 'secure'] }]);
  });
  test('only the writer changes their rating', async ({ who, run }) => {
    const { rows: [{ id }] } = await run(who.A, ...V({ status: 'visit', stars: 5 }));
    denied(await run(who.B, 'update public.reports set stars=1 where id=$1', [id]), 'B'); allowed(await run(who.A, 'update public.reports set stars=2, secure=3 where id=$1', [id]));
    expect((await run(who.anon, 'select stars from public.reports')).rows[0].stars).toBe(2);
  });
});

test.describe('fact checks', () => {
  const F = `insert into public.fact_checks (place_id, answer) values ($1,$2)`, UP = F + ` on conflict (user_id, place_id) do update set answer=excluded.answer`;
  const all = (raw) => raw('select place_id,answer,user_id from public.fact_checks order by 1,3');
  test('signed-in only, one current answer per person and place', async ({ who, run, raw }) => {
    for (const p of ['anon', 'ghost']) denied(await run(who[p], F + ' returning 1', ['P001', 'yes']), p);
    expect(await all(raw)).toEqual([]);
    for (const a of ['yes', 'no', 'unsure']) worked(await run(who.A, UP, ['P001', a]), a);
    expect(await all(raw)).toEqual([{ place_id: 'P001', answer: 'unsure', user_id: who.A.id }]);
    worked(await run(who.B, UP, ['P001', 'yes']));
    expect((await all(raw)).length).toBe(2);
    for (const bad of [['P001', 'maybe'], ['bad id!', 'yes'], ['P001', null]]) expect((await run(who.C, F, bad)).ok, String(bad)).toBe(false);
  });
  test('nobody answers for someone else or changes their answer', async ({ who, run, raw }) => {
    await run(who.A, F, ['P001', 'yes']);
    await run(who.B, `insert into public.fact_checks (place_id,answer,user_id) values ('P002','no',$1)`, [who.A.id]);
    await run(who.B, `update public.fact_checks set answer='no' where user_id=$1`, [who.A.id]); await run(who.B, `delete from public.fact_checks where user_id=$1`, [who.A.id]);
    await run(who.anon, `update public.fact_checks set answer='no'`); await run(who.anon, `delete from public.fact_checks`);
    expect((await all(raw)).filter((r) => r.user_id === who.A.id)).toEqual([{ place_id: 'P001', answer: 'yes', user_id: who.A.id }]);
    await run(who.A, `update public.fact_checks set created_at = now() + interval '5 years'`);
    expect((await raw(`select count(*)::int n from public.fact_checks where created_at > now() + interval '1 day'`))[0].n, 'no dates in the future').toBe(0);
  });
});

test.describe('private lists: own rows only', () => {
  for (const [t, mk, other] of [
    ['blocked_users', (w) => ({ blocked_id: w.C.id }), (w) => ({ blocked_id: w.admin.id })],
    ['terms_accepted', () => ({ version: '2027-01' }), () => ({ version: '2099-01' })],
    ['saved_places', () => ({ list: 'fav', place_id: 'P001' }), () => ({ list: 'want', place_id: 'P002' })]]) {
    test(t, async ({ who, run, raw, db }) => {
      const canSet = (await db.query(`select has_column_privilege('authenticated',$1,'user_id','INSERT') v`, ['public.' + t])).rows[0].v;
      const ins = (u, v, as = u) => { const o = canSet || as !== u ? { user_id: as.id, ...v } : v, k = Object.keys(o); return run(u, `insert into public.${t} (${k.join(',')}) values (${k.map((_, i) => '$' + (i + 1)).join(',')})`, Object.values(o)); };
      const rows = (id) => raw(`select * from public.${t} where user_id=$1`, [id]);
      worked(await ins(who.A, mk(who)), 'A adds'); worked(await ins(who.B, mk(who)), 'B adds');
      const mine = await rows(who.A.id); expect(mine.length).toBe(1);
      await ins(who.B, other(who), who.A); expect(await rows(who.A.id), 'B cannot add for A').toEqual(mine);
      expect((await run(who.A, `select * from public.${t}`)).rows.map((r) => r.user_id)).toEqual([who.A.id]);
      expect((await run(who.B, `select 1 from public.${t} where user_id=$1`, [who.A.id])).n, 'B reads A').toBe(0);
      expect((await run(who.anon, `select 1 from public.${t}`)).n, 'signed out reads').toBe(0);
      const k = Object.keys(mk(who)).at(-1);
      for (const p of ['anon', 'B']) { await run(who[p], `delete from public.${t} where user_id=$1`, [who.A.id]); await run(who[p], `update public.${t} set ${k}=$2 where user_id=$1`, [who.A.id, Object.values(other(who)).at(-1)]); }
      expect(await rows(who.A.id), 'others cannot change or delete').toEqual(mine);
      if (t !== 'terms_accepted') { allowed(await run(who.A, `delete from public.${t} where user_id=$1 returning 1`, [who.A.id]), 'A removes their own'); }
    });
  }
  test('saved places: only the three lists, and place ids only', async ({ who, run, raw }) => {
    await run(who.A, `insert into public.saved_places (list,place_id,user_id) values ('secret','P001',$1)`, [who.A.id]); await run(who.A, `insert into public.saved_places (list,place_id,user_id) values ('fav','<script>',$1)`, [who.A.id]);
    await run(who.A, `insert into public.saved_places (list,place_id) values ('secret','P001')`); await run(who.A, `insert into public.saved_places (list,place_id) values ('fav','<script>')`);
    expect(await raw('select * from public.saved_places')).toEqual([]);
  });
});

test.describe('reporting content', () => {
  const reasonOf = async (db) => { const { rows } = await db.query(`select pg_get_constraintdef(oid) d from pg_constraint where conrelid='public.content_flags'::regclass and contype='c'`); return rows.map((r) => r.d).find((d) => /reason/.test(d) && /'[a-z_]+'/.test(d))?.match(/'([a-z_ ]+)'/)?.[1] || 'spam'; };
  const F = 'insert into public.content_flags (kind,item_id,reason,note) values ($1,$2,$3,$4)';
  test('anyone may flag; only admins read and resolve', async ({ who, run, raw, db }) => {
    const why = await reasonOf(db);
    // a flag has to point at something that is there
    const [{ id: report }] = await raw(`insert into public.reports (place_id,status,comment,user_id) values ('P001','comment','x',$1) returning id`, [who.C.id]);
    const [{ id: photo }] = await raw(`insert into public.photos (place_id,path,user_id,approved) values ('P001',$1,$2,true) returning id`, [`${who.C.id}/00000000-0000-4000-8000-000000000009.jpg`, who.C.id]);
    worked(await run(who.anon, F, ['report', String(report), why, null])); worked(await run(who.A, F, ['photo', String(photo), why, 'rude'])); worked(await run(who.B, F, ['place', 'P003', why, null]));
    expect((await raw('select 1 from public.content_flags')).length).toBe(3);
    for (const p of ['anon', 'A', 'B', 'ghost']) { expect((await run(who[p], 'select id from public.content_flags')).n, p + ' reads').toBe(0); await run(who[p], 'delete from public.content_flags'); }
    expect((await raw('select 1 from public.content_flags')).length, 'others cannot remove flags').toBe(3);
    const seen = await run(who.admin, 'select id, kind, item_id::text, reason, note from public.content_flags order by id'); expect(seen.rows.map((r) => r.kind)).toEqual(['report', 'photo', 'place']);
    const gone = await run(who.admin, 'delete from public.content_flags where id=$1 returning id', [seen.rows[0].id]);
    if (!gone.n) { const c = (await db.query(`select attname from pg_attribute where attrelid='public.content_flags'::regclass and attname ~ 'resolv|dismiss|status|handled'`)).rows[0]?.attname; expect(c, 'an admin can resolve a flag').toBeTruthy(); }
    expect((await run(who.admin, 'select * from public.content_flags')).error ?? '', 'IP hashes stay hidden from everyone').not.toBe('');
    for (const bad of [['user', '1', why, null], ['report', String(report), why, 'x'.repeat(5000)], ['report', '999999', why, null]]) expect((await run(who.anon, F, bad)).ok, bad[0]).toBe(false);
  });
  test('flags are limited per address, not for everybody', async ({ who, run, db }) => {
    const why = await reasonOf(db); let n = 0, stop;
    for (; n < 120; n++) { stop = await run(who.anon, F, ['place', 'P' + (n + 1), why, null], { ip: '7.7.7.7' }); if (!stop.ok) break; }
    expect(stop.ok, 'one address is stopped within 120 flags').toBe(false); expect(n).toBeGreaterThan(2);
    worked(await run(who.anon, F, ['place', 'P500', why, null], { ip: '6.6.6.6' }), 'someone else can still flag');
  });
});

test.describe('usage counts', () => {
  const total = async (raw) => (await raw('select kind,key,n::int from public.usage_daily order by 1,2'));
  test('only through count_event, only known kinds and tidy keys; only admins read', async ({ who, run, raw }) => {
    for (const p of ['anon', 'A', 'admin']) { expect((await run(who[p], `insert into public.usage_daily (day,kind,key,n) values (current_date,'open','P001',999)`)).ok, p + ' writes directly').toBe(false); }
    worked(await run(who.anon, `select public.count_event('open','P001')`)); worked(await run(who.A, `select public.count_event('open','P001')`)); worked(await run(who.anon, `select public.count_event('near_me',null)`));
    for (const k of ['search_ok', 'search_empty', 'directions', 'share', 'filter', 'save']) worked(await run(who.anon, `select public.count_event($1,$2)`, [k, { directions: 'P001', share: 'P001', filter: 'f_gap', save: 'fav' }[k] ?? null]), k);
    const t = await total(raw); expect(t.find((r) => r.kind === 'open')).toEqual({ kind: 'open', key: 'P001', n: 2 }); expect(new Set(t.map((r) => r.kind)).size).toBe(8);
    const sum = t.reduce((a, r) => a + r.n, 0);
    for (const [k, v] of [['made_up', 'x'], ['open', '<script>alert(1)</script>'], ['open', 'ann@example.com'], ['open', 'x'.repeat(300)], ['filter', 'two words here']]) await run(who.anon, `select public.count_event($1,$2)`, [k, v]);
    await run(who.anon, `select public.count_event('search_empty','my home address 12')`);
    const after = await total(raw);
    expect(JSON.stringify(after)).not.toMatch(/made_up|script|@|xxxx|two words|home/); expect(after.filter((r) => r.kind !== 'search_empty').reduce((a, r) => a + r.n, 0)).toBeLessThanOrEqual(sum);
    for (const p of ['anon', 'A', 'B', 'ghost']) { expect((await run(who[p], 'select kind from public.usage_daily')).n, p + ' reads').toBe(0); await run(who[p], 'delete from public.usage_daily'); await run(who[p], 'update public.usage_daily set n=0'); }
    expect(await total(raw)).toEqual(after); expect((await run(who.admin, 'select day,kind,key,n from public.usage_daily')).n).toBe(after.length);
  });
});

test.describe('place_stats()', () => {
  const stat = async (run, id = 'P001') => { const r = await run(null, 'select * from public.place_stats()'); worked(r); const row = r.rows.find((x) => (x.place_id ?? x.id) === id) || {}; return { ...row, warning: row.warning || null, reviews: Number(row.reviews || 0), confirms: Number(row.confirms || 0), stars: row.stars == null ? null : Number(row.stars), secure: row.secure == null ? null : Number(row.secure) }; };
  const report = (raw, who, status, daysAgo, o = {}) => raw(`insert into public.reports (place_id,status,user_id,created_at,hidden,tags,stars,secure) values ('P001',$1,$2,now()-make_interval(days=>$3),$4,$5,$6,$7) returning id`, [status, (o.by || who.A).id, daysAgo, !!o.hidden, o.tags || [], o.stars ?? null, o.secure ?? null]);
  const answer = (raw, u, a, daysAgo) => raw(`insert into public.fact_checks (place_id,answer,user_id,created_at) values ('P001',$1,$2,now()-make_interval(days=>$3))`, [a, u.id, daysAgo]);
  const clear = (raw, daysAgo) => raw(`insert into public.warning_clears (place_id,cleared_at) values ('P001',now()-make_interval(days=>$1))`, [daysAgo]);

  for (const [name, set, warn] of [
    ['gate broken', (r, w) => report(r, w, 'gate_broken', 3), true], ['not fenced', (r, w) => report(r, w, 'not_fenced', 3), true], ['closed', (r, w) => report(r, w, 'closed', 3), true],
    ['visit tagged gate_broken', (r, w) => report(r, w, 'visit', 3, { tags: ['gate_broken'], stars: 4 }), true], ['visit tagged fence_gap', (r, w) => report(r, w, 'visit', 3, { tags: ['fence_gap'] }), true],
    ['visit tagged muddy only', (r, w) => report(r, w, 'visit', 3, { tags: ['muddy'] }), false], ['answer "no"', (r, w) => answer(r, w.A, 'no', 3), true], ['answer "unsure"', (r, w) => answer(r, w.A, 'unsure', 3), false],
    ['89 days old', (r, w) => report(r, w, 'gate_broken', 89), true], ['91 days old', (r, w) => report(r, w, 'gate_broken', 91), false], ['"no" 91 days old', (r, w) => answer(r, w.A, 'no', 91), false],
    ['hidden report', (r, w) => report(r, w, 'gate_broken', 3, { hidden: true }), false],
    ['fixed later', async (r, w) => { await report(r, w, 'gate_broken', 5); await report(r, w, 'fixed', 2, { by: w.B }); }, false], ['fenced later', async (r, w) => { await report(r, w, 'not_fenced', 5); await report(r, w, 'fenced', 2, { by: w.B }); }, false],
    ['fixed earlier', async (r, w) => { await report(r, w, 'fixed', 5); await report(r, w, 'gate_broken', 2); }, true], ['a hidden "fixed" does not count', async (r, w) => { await report(r, w, 'gate_broken', 5); await report(r, w, 'fixed', 2, { hidden: true }); }, true],
    ['"yes" later', async (r, w) => { await report(r, w, 'gate_broken', 5); await answer(r, w.B, 'yes', 2); }, false], ['"yes" earlier', async (r, w) => { await answer(r, w.B, 'yes', 5); await report(r, w, 'gate_broken', 2); }, true],
    ['"unsure" later changes nothing', async (r, w) => { await report(r, w, 'gate_broken', 5); await answer(r, w.B, 'unsure', 2); }, true],
    ['cleared by an admin', async (r, w) => { await report(r, w, 'gate_broken', 5); await clear(r, 2); }, false], ['reported again after the clear', async (r, w) => { await report(r, w, 'gate_broken', 5); await clear(r, 3); await report(r, w, 'gate_broken', 1); }, true],
  ]) test(`warning: ${name} -> ${warn ? 'yes' : 'no'}`, async ({ who, run, raw }) => {
    await set(raw, who); const s = await stat(run);
    if (warn) { expect(s.warning).toBeTruthy(); expect(s.warning_at).toBeTruthy(); } else expect(s.warning).toBeNull();
  });
  test('the newest problem is the one shown', async ({ who, run, raw }) => {
    await report(raw, who, 'gate_broken', 20); const a = await stat(run); await report(raw, who, 'closed', 2); const b = await stat(run);
    expect(b.warning).not.toBe(a.warning); expect(new Date(b.warning_at) - new Date(a.warning_at)).toBeGreaterThan(17 * 864e5);
  });
  test('averages only from 3 ratings; hidden posts never count', async ({ who, run, raw }) => {
    await report(raw, who, 'visit', 3, { stars: 5, secure: 4 }); await report(raw, who, 'visit', 2, { stars: 4, by: who.B }); await report(raw, who, 'visit', 2, { stars: 1, secure: 1, by: who.ghost, hidden: true });
    let s = await stat(run); expect([s.stars, s.secure]).toEqual([null, null]);
    await report(raw, who, 'visit', 1, { stars: 3, by: who.C }); s = await stat(run); expect(s.stars).toBeCloseTo(4, 1); expect(s.secure, 'only one secure rating').toBeNull();
    expect(s.reviews).toBe(3);
  });
  test('confirmed by people who said yes, with the last date', async ({ who, run, raw }) => {
    await answer(raw, who.A, 'yes', 30); await answer(raw, who.B, 'yes', 10); await answer(raw, who.C, 'unsure', 1);
    const s = await stat(run); expect(s.confirms).toBe(2); expect(Math.round((Date.now() - new Date(s.last_confirmed)) / 864e5)).toBeGreaterThanOrEqual(9); expect(Math.round((Date.now() - new Date(s.last_confirmed)) / 864e5)).toBeLessThanOrEqual(11);
  });
  test('photo: only an approved, visible one', async ({ who, run, raw }) => {
    const add = (n, ok, hid) => raw(`insert into public.photos (place_id,path,user_id,approved,hidden) values ('P001',$1,$2,$3,$4)`, [`${who.A.id}/00000000-0000-4000-8000-00000000000${n}.jpg`, who.A.id, ok, hid]);
    await add(1, false, false); await add(2, true, true); expect((await stat(run)).photo ?? null).toBeNull();
    await add(3, true, false); expect((await stat(run)).photo).toContain('000000000003');
  });
  test('gives away no person', async ({ who, run, raw }) => {
    await report(raw, who, 'visit', 3, { stars: 5 }); await answer(raw, who.A, 'yes', 2);
    const r = await run(null, 'select * from public.place_stats()'); expect(r.n).toBe(1); expect(JSON.stringify(r.rows)).not.toContain(who.A.id); expect(JSON.stringify(r.rows)).not.toMatch(/@|ip_hash|user_id/);
  });
  test('clearing warnings is for admins only', async ({ who, run, raw }) => {
    await report(raw, who, 'gate_broken', 3);
    for (const p of ['anon', 'A', 'ghost']) { await run(who[p], `insert into public.warning_clears (place_id) values ('P001')`); expect((await stat(run)).warning, p).toBeTruthy(); }
    worked(await run(who.admin, `insert into public.warning_clears (place_id) values ('P001')`)); expect((await stat(run)).warning).toBeNull();
  });
});

test('contributor_stats: places checked and first to confirm, nothing personal', async ({ who, run, raw }) => {
  for (const [u, p, d] of [[who.A, 'P001', 9], [who.A, 'P002', 8], [who.B, 'P001', 5]]) await raw(`insert into public.fact_checks (place_id,answer,user_id,created_at,first_yes_at) values ($1,'yes',$2,now()-make_interval(days=>$3),now()-make_interval(days=>$3))`, [p, u.id, d]);
  const r = allowed(await run(who.anon, 'select * from public.contributor_stats($1::uuid[])', [[who.A.id, who.B.id]]));
  const of = (u) => { const row = r.rows.find((x) => Object.values(x).includes(u.id)); const k = Object.keys(row); return [Number(row[k.find((x) => /check|places/.test(x))]), Number(row[k.find((x) => /first/.test(x))])]; };
  expect(of(who.A)).toEqual([2, 2]); expect(of(who.B)).toEqual([1, 0]); expect(JSON.stringify(r.rows)).not.toMatch(/@|hash/);
  expect(r.rows.length, 'only the people asked about').toBe(2);
});

test.describe('deleting an account', () => {
  const fill = async (raw, u, n) => {
    await raw(`insert into public.reports (place_id,status,comment,user_id) values ('P001','visit','by ' || $2::text,$1)`, [u.id, u.email]); await raw(`insert into public.fact_checks (place_id,answer,user_id) values ('P001','yes',$1)`, [u.id]);
    await raw(`insert into public.user_places (name,lat,lng,user_id) values ('Field',51.5,-0.1,$1)`, [u.id]); await raw(`insert into public.photos (place_id,path,user_id) values ('P001',$1,$2)`, [`${u.id}/00000000-0000-4000-8000-00000000000${n}.jpg`, u.id]);
    await raw(`insert into public.saved_places (user_id,list,place_id) values ($1,'fav','P001')`, [u.id]); await raw(`insert into public.terms_accepted (user_id,version) values ($1,'1')`, [u.id]);
  };
  const TABLES = ['reports', 'fact_checks', 'user_places', 'photos', 'saved_places', 'terms_accepted', 'blocked_users'];
  const left = async (raw, u) => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await raw(`select 1 from public.${t} where user_id=$1`, [u.id])).length])));
  test('removes everything of mine, nothing of anyone else', async ({ who, run, raw }) => {
    await fill(raw, who.A, 1); await fill(raw, who.B, 2); await raw('insert into public.blocked_users (user_id,blocked_id) values ($1,$2),($2,$1)', [who.A.id, who.B.id]);
    worked(await run(who.A, 'select public.delete_my_account()'));
    expect(await left(raw, who.A)).toEqual(Object.fromEntries(TABLES.map((t) => [t, 0]))); expect((await raw('select 1 from auth.users where id=$1', [who.A.id])).length, 'the login is gone').toBe(0);
    for (const t of ['reports', 'photos', 'user_places']) expect((await raw(`select 1 from public.${t} where user_id is null`)).length, `no ownerless ${t} left behind`).toBe(0);
    expect(await left(raw, who.B)).toMatchObject({ reports: 1, fact_checks: 1, user_places: 1, photos: 1, saved_places: 1, terms_accepted: 1 }); expect((await raw('select 1 from auth.users where id=$1', [who.B.id])).length).toBe(1);
  });
  test('refused for admins and signed-out visitors', async ({ who, run, raw }) => {
    await fill(raw, who.admin, 3);
    for (const p of ['anon', 'admin']) expect((await run(who[p], 'select public.delete_my_account()')).ok, p).toBe(false);
    expect((await left(raw, who.admin)).reports).toBe(1); expect((await raw('select 1 from auth.users')).length).toBe(5);
  });
  test('an old login token is useless afterwards', async ({ who, run, raw }) => {
    await run(who.A, 'select public.delete_my_account()');
    await run(who.A, `insert into public.reports (place_id,status,comment) values ('P001','comment','ghost post')`); await run(who.A, `insert into public.fact_checks (place_id,answer) values ('P001','no')`);
    expect([(await raw('select 1 from public.reports')).length, (await raw('select 1 from public.fact_checks')).length]).toEqual([0, 0]);
  });
});

test.describe('the file as a whole', () => {
  test('can be run twice without losing data', async ({ db, who, run, raw }) => {
    await run(who.A, `insert into public.reports (place_id,status,stars) values ('P001','visit',5)`); await run(who.A, `insert into public.fact_checks (place_id,answer) values ('P001','yes')`);
    await runSetup(db, 'supabase-visits'); expect((await raw('select stars from public.reports')).length + (await raw('select 1 from public.fact_checks')).length).toBe(2);
    allowed(await run(who.anon, 'select * from public.place_stats()'));
  });
  test('every function has a fixed search_path, and signed-out visitors can call only the public ones', async ({ db }) => {
    const { rows } = await db.query(`select p.proname f, p.prosecdef sd, p.prorettype='trigger'::regtype trg, exists(select 1 from unnest(p.proconfig) c where c like 'search_path=%') fixed, has_function_privilege('anon',p.oid,'EXECUTE') anon from pg_proc p where pronamespace='public'::regnamespace`);
    expect(rows.filter((r) => !r.fixed).map((r) => r.f), 'functions with no fixed search_path').toEqual([]);
    expect(rows.filter((r) => r.sd && r.anon && !r.trg).map((r) => r.f).filter((f) => !['is_admin', 'is_signed_in', 'place_stats', 'contributor_stats', 'count_event'].includes(f)), 'privileged functions open to signed-out visitors').toEqual([]);
  });
  test('no address hash can be read by any visitor', async ({ db }) => {
    const { rows } = await db.query(`select c.relname||'.'||a.attname x from pg_class c join pg_attribute a on a.attrelid=c.oid where relnamespace='public'::regnamespace and attname ~ 'ip' and attname !~ 'description' and attnum>0 and (has_column_privilege('anon',c.oid,a.attnum,'SELECT') or has_column_privilege('authenticated',c.oid,a.attnum,'SELECT'))`);
    expect(rows).toEqual([]);
  });
});
