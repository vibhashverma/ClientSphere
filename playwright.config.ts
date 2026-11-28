import { defineConfig } from '@playwright/test';

// E2E runs against the locally running stack (web 3100, api 4200, intelligence 8200) and the DEV database,
// which is re-seeded with synthetic data first (see e2e/global-setup.ts).
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'evidence/assessment-01/e2e-results.json' }]],
  globalSetup: './e2e/global-setup.ts',
  use: { baseURL: 'http://127.0.0.1:3100', screenshot: 'only-on-failure', trace: 'off' },
});
