import pg from 'pg';
import { config } from '../config.js';

// numeric -> string (exact decimals, never float)
pg.types.setTypeParser(1700, (v) => v);
export const pool = new pg.Pool({ connectionString: process.env.TEST_DB ?? config.databaseUrl, max: 10 });
export type Db = pg.Pool | pg.PoolClient;

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
