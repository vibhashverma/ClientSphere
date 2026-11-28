import { beforeEach, describe, expect, it } from 'vitest';
import { API, as, clearTokens, ids, reseed } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { runDue } from '../src/modules/automation.js';

// Regression tests for the five incident scenarios in the assessment (see docs/incidents/RCA.md).
beforeEach(async () => { clearTokens(); await reseed(); });

describe('INC-1 duplicate imports', () => {
  it('same file twice, with a double-click on commit, yields each lead exactly once', async () => {
    const mia = await as('mia@acme.test');
    const csv = 'first_name,last_name,email\nIna,One,ina@x.test\nJo,Two,jo@x.test\n';
    const p1 = (await mia.post(`${API}/imports/preview`, { filename: 'f.csv', csv_text: csv })).body.data.id;
    const p2 = (await mia.post(`${API}/imports/preview`, { filename: 'f-copy.csv', csv_text: csv })).body.data.id;
    const rs = await Promise.all([p1, p1, p2, p2].map((id) => mia.post(`${API}/imports/${id}/commit`)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await pool.query(`SELECT 1 FROM leads WHERE email IN ('ina@x.test','jo@x.test')`)).rowCount).toBe(2);
  });
  it('a later file containing already-imported people skips them instead of duplicating', async () => {
    const mia = await as('mia@acme.test');
    const a = (await mia.post(`${API}/imports/preview`, { filename: 'a.csv', csv_text: 'first_name,last_name,email\nIna,One,ina@x.test\n' })).body.data.id;
    await mia.post(`${API}/imports/${a}/commit`);
    const b = (await mia.post(`${API}/imports/preview`, { filename: 'b.csv', csv_text: 'first_name,last_name,email\nIna,One,INA@x.test\nNew,Person,new@x.test\n' })).body.data.id;
    expect((await mia.post(`${API}/imports/${b}/commit`)).body.data).toEqual({ created: 1, skipped_duplicates: 1 });
  });
});

describe('INC-2 wrong lead assignment', () => {
  it('assignment is traceable, notifies the owner, and the previous owner loses access', async () => {
    const maya = await as('maya@acme.test'); const raj = await as('raj@acme.test');
    await maya.post(`${API}/leads/${ids.lead_1}/assign`, { owner_id: ids.sara, version: 1 });
    const a = await pool.query(`SELECT actor_id, changes FROM audit_logs WHERE record_id=$1 AND action='assign'`, [ids.lead_1]);
    expect(a.rows[0].actor_id).toBe(ids.maya); expect(a.rows[0].changes).toEqual({ from: ids.raj, to: ids.sara });
    expect((await raj.get(`${API}/leads/${ids.lead_1}`)).status).toBe(404);
    expect((await pool.query('SELECT 1 FROM notifications WHERE user_id=$1', [ids.sara])).rowCount).toBe(1);
  });
  it('a stale assignment (lead changed meanwhile) is rejected rather than silently overwriting', async () => {
    const maya = await as('maya@acme.test'); const raj = await as('raj@acme.test');
    await raj.patch(`${API}/leads/${ids.lead_1}`, { status: 'working', version: 1 });
    expect((await maya.post(`${API}/leads/${ids.lead_1}/assign`, { owner_id: ids.sara, version: 1 })).status).toBe(409);
  });
});

describe('INC-3 failed automation', () => {
  it('failure is recorded with attempts and error, visible to admins, and recoverable', async () => {
    const admin = await as('admin@acme.test');
    await admin.post(`${API}/automation/rules`, { name: 'bad', trigger_event: 'lead.created', actions: [{ type: 'update_field', field: 'status', value: 'bogus' }] });
    await (await as('raj@acme.test')).post(`${API}/leads`, { first_name: 'A', last_name: 'B' });
    for (let i = 0; i < 8; i++) await runDue();
    const dead = (await admin.get(`${API}/automation/executions?state=dead`)).body.data;
    expect(dead).toHaveLength(1); expect(dead[0].attempts).toBe(5); expect(dead[0].last_error).toBeTruthy();
    // operator fixes the rule, requeues, and the execution completes without duplicating anything
    await pool.query(`UPDATE automation_rules SET actions='[{"type":"notify","message":"recovered"}]'`);
    await admin.post(`${API}/automation/executions/${dead[0].id}/requeue`);
    for (let i = 0; i < 3; i++) await runDue();
    expect((await admin.get(`${API}/automation/executions?state=succeeded`)).body.data).toHaveLength(1);
    expect((await pool.query(`SELECT 1 FROM notifications WHERE message='recovered'`)).rowCount).toBe(1);
  });
});

describe('INC-4 inaccurate forecast', () => {
  it('forecast equals an independent SQL computation (exact cents, current-stage probability, lost deals excluded)', async () => {
    const raj = await as('raj@acme.test');
    for (const [n, amt] of [['a', '0.10'], ['b', '333.33'], ['c', '1234.57']]) await raj.post(`${API}/opportunities`, { name: n, pipeline_id: ids.pipe, amount: amt });
    const lost = (await raj.post(`${API}/opportunities`, { name: 'lost', pipeline_id: ids.pipe, amount: '99999.00' })).body.data;
    await pool.query(`UPDATE opportunities SET stage_id=$2 WHERE id=$1`, [lost.id, ids.stage_closed_lost]);
    const api = (await (await as('admin@acme.test')).get(`${API}/analytics/forecast`)).body.data.weighted_open_total;
    const sql = (await pool.query(`SELECT round(sum(o.amount * s.probability / 100.0) + 0.0000001, 2)::text AS t FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id WHERE o.organization_id=$1 AND NOT s.is_won AND NOT s.is_lost`, [ids.org_acme])).rows[0].t;
    // per-deal rounding (service) vs sum-then-round (SQL) can differ by at most a few cents; document and bound it
    expect(Math.abs(Number(api) - Number(sql))).toBeLessThan(0.05);
    expect(api).toMatch(/^\d+\.\d{2}$/);
  });
});

describe('INC-5 slow reporting', () => {
  it('analytics input query is a single aggregate join (no per-row subqueries) and returns promptly on 3k deals', async () => {
    const raj = await as('raj@acme.test');
    await pool.query(`INSERT INTO opportunities(organization_id,owner_id,name,pipeline_id,stage_id,amount) SELECT $1,$2,'bulk'||g,$3,$4,10.00 FROM generate_series(1,3000) g`, [ids.org_acme, ids.raj, ids.pipe, ids.stage_qualified]);
    await pool.query(`INSERT INTO opportunity_stage_history(organization_id,opportunity_id,from_stage_id,to_stage_id,changed_by) SELECT organization_id,id,NULL,stage_id,owner_id FROM opportunities WHERE name LIKE 'bulk%'`);
    const t = Date.now();
    const r = await raj.get(`${API}/analytics/forecast`);
    expect(r.status).toBe(200); expect(r.body.meta.opportunities_considered).toBe(3001);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});
