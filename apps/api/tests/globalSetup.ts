import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

// Tests run against the dedicated clientsphere_test database (never the dev DB) and a real FastAPI process.
let py: ChildProcess | undefined;
export default async function setup() {
  process.env.TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://clientsphere:clientsphere_dev_pw@127.0.0.1:5460/clientsphere_test';
  process.env.LOG_HTTP = '0';
  const { migrate } = await import('../src/db/migrate.js');
  const { pool } = await import('../src/db/pool.js');
  await migrate();
  await pool.end();
  const port = process.env.TEST_INTELLIGENCE_PORT ?? '8299';
  py = spawn('python', ['-m', 'uvicorn', 'app.main:app', '--port', port, '--log-level', 'warning'], { cwd: path.resolve(process.cwd(), '../intelligence'), stdio: 'ignore' });
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return async () => { py?.kill(); };
}
