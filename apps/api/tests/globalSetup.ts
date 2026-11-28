// Tests run against the dedicated clientsphere_test database (never the dev DB).
export default async function setup() {
  process.env.TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://clientsphere:clientsphere_dev_pw@127.0.0.1:5460/clientsphere_test';
  process.env.LOG_HTTP = '0';
  const { migrate } = await import('../src/db/migrate.js');
  const { pool } = await import('../src/db/pool.js');
  await migrate();
  await pool.end();
}
