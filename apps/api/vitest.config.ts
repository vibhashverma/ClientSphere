import { defineConfig } from 'vitest/config';
const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://clientsphere:clientsphere_dev_pw@127.0.0.1:5460/clientsphere_test';
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], fileParallelism: false, testTimeout: 20000, hookTimeout: 60000, globalSetup: ['tests/globalSetup.ts'], env: { TEST_DB, LOG_HTTP: '0' } } });
