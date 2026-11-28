import { defineConfig } from 'vitest/config';
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://clientsphere:clientsphere_dev_pw@127.0.0.1:5460/clientsphere_test';
const PY_PORT = process.env.TEST_INTELLIGENCE_PORT ?? '8299';
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'], fileParallelism: false, testTimeout: 30000, hookTimeout: 60000, globalSetup: ['tests/globalSetup.ts'],
    env: { TEST_DB, LOG_HTTP: '0', INTELLIGENCE_URL: `http://127.0.0.1:${PY_PORT}`, AUTOMATION_BACKOFF_BASE_S: '0' },
  },
});
