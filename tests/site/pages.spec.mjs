// Spec section 4 in a browser. @feature
import { test, expect, details, isPhone } from '../lib/fixtures.mjs';
import { PLACES, byId, exists } from '../lib/site-data.mjs';
test.beforeEach(() => expect(exists('place'), 'place pages exist').toBe(true));
const P = byId.P009;
for (const scheme of ['light', 'dark']) test.describe(scheme, () => {
  test.use({ colorScheme: scheme });
  test('a place page looks right and leads to the map', async ({ page }) => {
    await page.goto(`/place/${P.slug}/`); await expect(page.locator('h1')).toContainText(P.name); await expect(page.locator('body')).toContainText('86');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'fits the screen').toBe(true); const dark = await page.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(document.body).backgroundColor; c.fillRect(0, 0, 1, 1); return c.getImageData(0, 0, 1, 1).data[0] < 90; }); expect(dark).toBe(scheme === 'dark');
    await page.getByRole('link', { name: /open on the map/i }).first().click(); await expect(details(page)).toContainText(P.name);
  });
});
test.describe('without JavaScript', () => { test.use({ javaScriptEnabled: false }); test('place and borough pages can still be read', async ({ page }) => { await page.goto(`/place/${P.slug}/`); await expect(page.getByText(P.name).first()).toBeVisible(); await expect(page.getByRole('link', { name: /directions/i }).first()).toBeVisible(); await page.goto('/borough/'); await page.getByRole('link', { name: 'Camden' }).first().click(); await expect(page.locator('h1')).toContainText('Camden'); await page.getByRole('link', { name: P.name }).first().click(); await expect(page.locator('h1')).toContainText(P.name); }); });
