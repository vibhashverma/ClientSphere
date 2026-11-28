// Incident 5 (slow reporting): measures the analytics input query with EXPLAIN ANALYZE before/after the fix.
// Runs inside a transaction that is ROLLED BACK, against the test database. Output: evidence/assessment-15/slow-report-explain-before-after.txt
import pg from 'pg';
import fs from 'node:fs';
const url = process.env.TEST_DATABASE_URL ?? 'postgres://clientsphere:clientsphere_dev_pw@127.0.0.1:5460/clientsphere_test';
const c = new pg.Client({ connectionString: url });
await c.connect();
const out = [];
const log = (s) => { out.push(s); console.log(s); };
const explain = async (label, sql, params) => {
  const r = await c.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ' + sql, params);
  const lines = r.rows.map((x) => x['QUERY PLAN']);
  log(`\n=== ${label} ===`); lines.forEach((l) => log(l));
  const t = lines.find((l) => l.startsWith('Execution Time'));
  return t;
};
try {
  await c.query('BEGIN');
  const org = (await c.query(`INSERT INTO organizations(name, slug) VALUES ('perf','perf') RETURNING id`)).rows[0].id;
  const u = (await c.query(`INSERT INTO users(organization_id,email,full_name,password_hash,role) VALUES ($1,'p@p.test','P','x','admin') RETURNING id`, [org])).rows[0].id;
  const pl = (await c.query(`INSERT INTO pipelines(organization_id,name) VALUES ($1,'P') RETURNING id`, [org])).rows[0].id;
  const st = [];
  for (let i = 1; i <= 6; i++) st.push((await c.query(`INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability,is_won,is_lost) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [org, pl, 'S' + i, i, i * 15, i === 5, i === 6])).rows[0].id);
  const N = 6000;
  await c.query(`INSERT INTO opportunities(organization_id,owner_id,name,pipeline_id,stage_id,amount,expected_close_date)
    SELECT $1,$2,'o'||g,$3,($4::uuid[])[1 + (g % 6)], (g % 9000) + 0.50, current_date + (g % 90) FROM generate_series(1,$5) g`, [org, u, pl, st, N]);
  await c.query(`INSERT INTO opportunity_stage_history(organization_id,opportunity_id,from_stage_id,to_stage_id,changed_by)
    SELECT o.organization_id,o.id,NULL,o.stage_id,$2 FROM opportunities o WHERE o.organization_id=$1`, [org, u]);
  await c.query(`INSERT INTO opportunity_stage_history(organization_id,opportunity_id,from_stage_id,to_stage_id,changed_by)
    SELECT o.organization_id,o.id,o.stage_id,o.stage_id,$2 FROM opportunities o WHERE o.organization_id=$1`, [org, u]);
  // NO ANALYZE on purpose: freshly loaded tables have stale statistics, exactly the production incident condition
  log(`Dataset: ${N} opportunities, ${2 * N} history rows (synthetic, rolled back afterwards)`);

  const before = `SELECT o.id, o.stage_id, o.amount, o.created_at, o.expected_close_date, s.is_won, s.is_lost, s.position,
    (SELECT max(ps.position) FROM opportunity_stage_history h JOIN pipeline_stages ps ON ps.id=h.to_stage_id WHERE h.opportunity_id=o.id) AS max_position,
    (SELECT max(h.changed_at) FROM opportunity_stage_history h WHERE h.opportunity_id=o.id) AS last_change
  FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id WHERE o.pipeline_id=$1 AND o.organization_id=$2`;
  const t1 = await explain('BEFORE: two correlated subqueries per opportunity', before, [pl, org]);

  // attempt 2 (first "fix"): aggregate history once and join. Fragile: with stale statistics the planner can pick a nested loop over the aggregate.
  const attempt2 = `SELECT o.id, o.stage_id, o.amount, o.created_at, o.expected_close_date, s.is_won, s.is_lost, s.position, h.max_position, h.last_change
  FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id
  LEFT JOIN (SELECT h.opportunity_id, max(ps.position) AS max_position, max(h.changed_at) AS last_change
             FROM opportunity_stage_history h JOIN pipeline_stages ps ON ps.id=h.to_stage_id WHERE h.organization_id=$2 GROUP BY h.opportunity_id) h ON h.opportunity_id=o.id
  WHERE o.pipeline_id=$1 AND o.organization_id=$2`;
  const t2 = await explain('ATTEMPT 2 (rejected): aggregate-and-join, still stale statistics', attempt2, [pl, org]);
  // final fix: trigger-maintained summary columns on opportunities (migration 003); no history access at report time
  await c.query(`UPDATE opportunities o SET max_stage_position=(SELECT max(ps.position) FROM opportunity_stage_history h JOIN pipeline_stages ps ON ps.id=h.to_stage_id WHERE h.opportunity_id=o.id), stage_changed_at=(SELECT max(changed_at) FROM opportunity_stage_history h WHERE h.opportunity_id=o.id) WHERE o.organization_id=$1`, [org]);
  const after = `SELECT o.id, o.stage_id, o.amount, o.created_at, o.expected_close_date, s.is_won, s.is_lost, s.position, o.max_stage_position AS max_position, o.stage_changed_at AS last_change
  FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id WHERE o.pipeline_id=$1 AND o.organization_id=$2`;
  const t3 = await explain('AFTER (shipped): summary columns, no history join', after, [pl, org]);
  const eq = (await c.query(`SELECT count(*) FROM (${before.replace('$1', "'" + pl + "'").replace('$2', "'" + org + "'")} EXCEPT ${after.replaceAll('$1', "'" + pl + "'").replaceAll('$2', "'" + org + "'")}) d`)).rows[0].count;
  log(`\nResult equivalence check (rows in BEFORE not in AFTER): ${eq}`);
  log(`\nSUMMARY: before ${t1}; attempt2 ${t2}; shipped fix ${t3}`);
} finally {
  await c.query('ROLLBACK');
  await c.end();
}
fs.mkdirSync('evidence/assessment-15', { recursive: true });
fs.writeFileSync('evidence/assessment-15/slow-report-explain-before-after.txt', out.join('\n'));



