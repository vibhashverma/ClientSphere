import fs from 'node:fs';
import path from 'node:path';

// Minimal .env loader (repo root). Real environment variables win.
const envFile = path.resolve(process.cwd(), '../../.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const isProd = process.env.NODE_ENV === 'production';
function need(name: string, devDefault: string): string {
  const v = process.env[name];
  if (v) return v;
  if (isProd) throw new Error(`Missing required env var ${name}`);
  return devDefault;
}
export const config = {
  isProd,
  port: Number(process.env.API_PORT ?? 4200),
  // Dev-only fallbacks point at the project-local cluster; production must set real values.
  databaseUrl: need('DATABASE_URL', 'postgres://clientsphere:clientsphere_dev_pw@127.0.0.1:5460/clientsphere'),
  jwtSecret: need('JWT_ACCESS_SECRET', 'dev-only-access-secret-change-me-0000'),
  accessTtlSeconds: 15 * 60,
  refreshTtlDays: 14,
};
