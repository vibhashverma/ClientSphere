import { defineConfig } from '@playwright/test';
// E2E against a deployed environment. No local re-seed: seed the target first (synthetic data only).
// Usage: E2E_BASE_URL=https://host E2E_SHOTS=evidence/assessment-14/live npx playwright test -c playwright.remote.config.ts
export default defineConfig({ testDir: 'e2e', timeout: 90_000, workers: 1, reporter: [['list']], use: { baseURL: process.env.E2E_BASE_URL } });
