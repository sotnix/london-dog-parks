import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import * as c from './checks.mjs';

const notes = [];
test.beforeEach(async ({ page }, info) => {
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !c.ignorable(m.text())) page.errors.push(m.text()); });
  await page.route(/supabase\.co\//, (r) => r.abort()); // never the live database
  await page.goto(process.env.APP_URL || `http://localhost:${process.env.PORT || 4173}/`);
});
test.afterEach(async ({ page }, info) => {
  fs.mkdirSync('results/screens', { recursive: true });
  await page.screenshot({ path: `results/screens/${info.project.name}-${info.title.replace(/\W+/g, '-')}.png` });
  expect(page.errors, 'no JavaScript errors').toEqual([]);
});
test.afterAll(async ({}, info) => {
  fs.mkdirSync('results', { recursive: true });
  fs.writeFileSync(`results/notes-${info.project.name}.json`, JSON.stringify(notes, null, 1));
});

test('map and list load', async ({ page }) => { notes.push({ loads: await c.loads(page) }); });
test('fully enclosed filter', async ({ page }) => { await c.loads(page); notes.push({ enclosed: await c.fullyEnclosedFilter(page) }); });
test('search by place name', async ({ page }) => { await c.loads(page); notes.push({ search: await c.searchPlace(page) }); });
test('place details open and close', async ({ page }) => { await c.loads(page); notes.push({ details: await c.openDetails(page) }); });
test('layout audit', async ({ page }) => { await c.loads(page); const issues = await c.layoutAudit(page); notes.push({ layout: issues }); test.info().annotations.push(...issues.map((d) => ({ type: 'suggestion', description: d }))); });
