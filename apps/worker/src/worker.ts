// Automation worker: polls Postgres for due executions (see apps/api/src/modules/automation.ts).
// Several workers may run at once; FOR UPDATE SKIP LOCKED prevents double processing.
import { runDue } from '../../api/src/modules/automation.js';
import { pool } from '../../api/src/db/pool.js';

let stopping = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stopping = true; });

console.log(JSON.stringify({ level: 'info', msg: 'worker started' }));
while (!stopping) {
  try { const n = await runDue(20); if (n === 0) await sleep(2000); }
  catch (e) { console.error(JSON.stringify({ level: 'error', msg: 'worker loop error', error: (e as Error).message })); await sleep(5000); }
}
await pool.end();
console.log(JSON.stringify({ level: 'info', msg: 'worker stopped gracefully' }));
