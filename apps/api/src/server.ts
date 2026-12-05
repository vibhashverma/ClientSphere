import { config } from './config.js';
import { pool } from './db/pool.js';
import { createApp } from './app.js';

const server = createApp().listen(config.port, process.env.HOST ?? '127.0.0.1', () =>
  console.log(JSON.stringify({ level: 'info', msg: 'api listening', port: config.port })));

// Graceful shutdown: stop accepting, drain, close pool.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    server.close(async () => { await pool.end(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
