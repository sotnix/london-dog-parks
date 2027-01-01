// Fixtures for testing the database rules directly in SQL, as the same roles the live site uses.
import { test as base, expect } from '@playwright/test';
import { createDb, resetDb, addUser, as, hasVisits, runSetup } from './backend.mjs';
export { expect, hasVisits, runSetup };
export const test = base.extend({
  wdb: [async ({}, use) => { const db = await createDb(); await use(db); await db.close(); }, { scope: 'worker' }],
  db: async ({ wdb }, use) => { await resetDb(wdb); await use(wdb); },
  who: async ({ db }, use) => use({ anon: null, A: await addUser(db, 'ann@example.com'), B: await addUser(db, 'bob@example.com'), C: await addUser(db, 'cat@example.com'), admin: await addUser(db, 'boss@example.com', { admin: true }), ghost: await addUser(db, null, { is_anonymous: true }) }),
  // run(user, sql, params) -> {ok, rows, n, error}: what happens when that person tries it. Every call is its own transaction.
  run: async ({ db }, use) => { let ip = 0; await use(async (u, sql, params = [], o = {}) => { try { const r = await as(db, u, (tx) => tx.query(sql, params), { ip: o.ip || `10.0.${ip >> 8}.${ip++ & 255}` }); return { ok: true, rows: r.rows, n: r.rows.length || r.affectedRows || 0 }; } catch (e) { return { ok: false, rows: [], n: 0, error: e.message }; } }); },
  // set-up data, bypassing rules and triggers (to choose dates and approval)
  raw: async ({ db }, use) => use(async (sql, params) => { await db.exec('set session_replication_role = replica'); try { return (await db.query(sql, params)).rows; } finally { await db.exec('set session_replication_role = origin'); } }),
});
