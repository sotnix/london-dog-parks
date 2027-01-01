import { defineConfig, devices } from '@playwright/test';
const PORT = Number(process.env.PORT || 4173);
const app = `http://localhost:${PORT}`, web = `http://localhost:${PORT + 1}`;
const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } }, phone = devices['Pixel 7'];
export default defineConfig({
  testDir: '.',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: Number(process.env.WORKERS || 4),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['json', { outputFile: 'results/web-results.json' }], ['html', { outputFolder: 'results/html', open: 'never' }]],
  use: { baseURL: web, trace: 'off', screenshot: 'only-on-failure', locale: 'en-GB', timezoneId: 'Europe/London', actionTimeout: 8_000 },
  outputDir: 'results/failures',
  webServer: { command: 'node serve.mjs', url: app, reuseExistingServer: true, env: { PORT: String(PORT) } },
  projects: [
    // no browser: the data files, and the database rules run on a real Postgres
    { name: 'data', testMatch: 'data/*.spec.mjs' },
    { name: 'database', testMatch: 'database/*.spec.mjs' },
    // web.spec.mjs is the short check of the files packed into the Android app; site/ is the full suite on the website
    { name: 'desktop', testMatch: ['web.spec.mjs', 'site/*.spec.mjs'], use: desktop },
    { name: 'phone', testMatch: ['web.spec.mjs', 'site/*.spec.mjs'], use: phone },
  ],
});
