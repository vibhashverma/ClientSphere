import { beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { API, app, as, clearTokens, ids, reseed } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { emitEvent, runDue } from '../src/modules/automation.js';
import { resetRateLimits } from '../src/modules/integrations.js';

beforeEach(async () => { clearTokens(); resetRateLimits(); await reseed(); });

describe('lead assignment and conversion', () => {
  it('reps cannot assign; manager assigns within scope and the new owner is notified', async () => {
    expect((await (await as('raj@acme.test')).post(`${API}/leads/${ids.lead_1}/assign`, { owner_id: ids.sara, version: 1 })).status).toBe(403);
    const maya = await as('maya@acme.test');
    expect((await maya.post(`${API}/leads/${ids.lead_1}/assign`, { owner_id: ids.tom, version: 1 })).status).toBe(403);
    expect((await maya.post(`${API}/leads/${ids.lead_1}/assign`, { owner_id: ids.mia, version: 1 })).status).toBe(403);
    const ok = await maya.post(`${API}/leads/${ids.lead_1}/assign`, { owner_id: ids.sara, version: 1 });
    expect(ok.status).toBe(200); expect(ok.body.data.owner_id).toBe(ids.sara);
    expect((await pool.query('SELECT 1 FROM notifications WHERE user_id=$1', [ids.sara])).rowCount).toBe(1);
    expect((await maya.post(`${API}/leads/${ids.lead_1}/assign`, { owner_id: ids.sara, version: 1 })).status).toBe(409);
  });
  it('convert creates contact+company+link+opportunity once; second attempt is rejected', async () => {
    const raj = await as('raj@acme.test');
    const r = await raj.post(`${API}/leads/${ids.lead_1}/convert`, { version: 1, opportunity: { name: 'Prospect deal', pipeline_id: ids.pipe, amount: '5000' } });
    expect(r.status).toBe(201);
    const { contact_id, company_id, opportunity_id } = r.body.data;
    expect((await pool.query('SELECT is_primary FROM contact_companies WHERE contact_id=$1 AND company_id=$2', [contact_id, company_id])).rows[0].is_primary).toBe(true);
    expect((await pool.query('SELECT stage_id FROM opportunities WHERE id=$1', [opportunity_id])).rowCount).toBe(1);
    expect((await raj.post(`${API}/leads/${ids.lead_1}/convert`, { version: 2 })).status).toBe(409);
    expect((await raj.del(`${API}/leads/${ids.lead_1}`)).status).toBe(409);
  });
  it('concurrent double-click convert creates exactly one contact', async () => {
    const raj = await as('raj@acme.test');
    const rs = await Promise.all([1, 2, 3, 4].map(() => raj.post(`${API}/leads/${ids.lead_1}/convert`, { version: 1 })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await pool.query(`SELECT 1 FROM contacts WHERE email='dana@prospect.test'`)).rowCount).toBe(1);
  });
  it('convert onto an existing contact the caller cannot see is refused without leaking it', async () => {
    await pool.query(`UPDATE leads SET email='bob@hooli.test' WHERE id=$1`, [ids.lead_1]);
    const r = await (await as('raj@acme.test')).post(`${API}/leads/${ids.lead_1}/convert`, { version: 1 });
    expect(r.status).toBe(409); expect(JSON.stringify(r.body)).not.toContain(ids.ct_bob);
  });
});

describe('merge', () => {
  it('merging contacts moves links/opportunities/activities with no duplicate or orphan rows and keeps one primary', async () => {
    const raj = await as('raj@acme.test');
    const dup = (await raj.post(`${API}/contacts`, { first_name: 'Ali', last_name: 'Nguyen', email: 'ali.n@other.test' })).body.data.id;
    await raj.post(`${API}/contacts/${dup}/companies`, { company_id: ids.co_initech, is_primary: true });
    await raj.post(`${API}/contacts/${dup}/companies`, { company_id: ids.co_umbrella });
    await raj.post(`${API}/activities`, { type: 'note', subject: 'on dup', related_type: 'contact', related_id: dup });
    await pool.query('UPDATE opportunities SET contact_id=$1 WHERE id=$2', [dup, ids.opp_initech]);
    expect((await raj.post(`${API}/contacts/${ids.ct_alice}/merge`, { merge_id: dup })).status).toBe(403);
    const maya = await as('maya@acme.test');
    const m = await maya.post(`${API}/contacts/${ids.ct_alice}/merge`, { merge_id: dup });
    expect(m.status).toBe(200);
    const links = await pool.query('SELECT company_id, is_primary FROM contact_companies WHERE contact_id=$1', [ids.ct_alice]);
    expect(links.rowCount).toBe(2); expect(links.rows.filter((l) => l.is_primary)).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM contact_companies WHERE contact_id=$1', [dup])).rowCount).toBe(0);
    expect((await pool.query('SELECT contact_id FROM opportunities WHERE id=$1', [ids.opp_initech])).rows[0].contact_id).toBe(ids.ct_alice);
    expect((await pool.query(`SELECT 1 FROM activities WHERE related_id=$1`, [ids.ct_alice])).rowCount).toBe(1);
    expect((await pool.query('SELECT merged_into FROM contacts WHERE id=$1', [dup])).rows[0].merged_into).toBe(ids.ct_alice);
    expect((await maya.post(`${API}/contacts/${ids.ct_alice}/merge`, { merge_id: dup })).status).toBe(409);
  });
  it('opposite concurrent merges (A<-B and B<-A) do not deadlock and leave exactly one survivor', async () => {
    const raj = await as('raj@acme.test'); const maya = await as('maya@acme.test');
    const b = (await raj.post(`${API}/contacts`, { first_name: 'Bee', last_name: 'Two' })).body.data.id;
    const rs = await Promise.all([maya.post(`${API}/contacts/${ids.ct_alice}/merge`, { merge_id: b }), maya.post(`${API}/contacts/${b}/merge`, { merge_id: ids.ct_alice })]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    const live = await pool.query('SELECT id FROM contacts WHERE id = ANY($1) AND merged_into IS NULL', [[ids.ct_alice, b]]);
    expect(live.rowCount).toBe(1);
  });
  it('cannot merge records the caller cannot write', async () => {
    const maya = await as('maya@acme.test');
    expect((await maya.post(`${API}/contacts/${ids.ct_alice}/merge`, { merge_id: ids.ct_bob })).status).toBe(404);
    expect((await maya.post(`${API}/contacts/${ids.ct_alice}/merge`, { merge_id: ids.ct_alice })).status).toBe(400);
  });
});

describe('imports (real FastAPI process)', () => {
  const csv = 'First Name,Last Name,E-mail,Company\nZed,Zimmer,zed@new.test,NewCo\nAlice,Nguyen,alice@initech.test,Initech\nBad,,x,\n';
  it('previews with line-numbered errors, flags existing duplicates, commits once', async () => {
    const mia = await as('mia@acme.test');
    const p = await mia.post(`${API}/imports/preview`, { filename: 'a.csv', csv_text: csv });
    expect(p.status).toBe(201);
    expect(p.body.data.errors.map((e: { line: number }) => e.line)).toContain(4);
    expect(p.body.data.rows.find((r: { email: string }) => r.email === 'alice@initech.test').duplicate_of_existing).toBe(true);
    expect(JSON.stringify(p.body)).not.toContain(ids.ct_alice);
    const c = await mia.post(`${API}/imports/${p.body.data.id}/commit`);
    expect(c.body.data).toEqual({ created: 1, skipped_duplicates: 1 });
    expect((await mia.post(`${API}/imports/${p.body.data.id}/commit`)).status).toBe(409);
    const p2 = await mia.post(`${API}/imports/preview`, { filename: 'a-again.csv', csv_text: csv });
    expect((await mia.post(`${API}/imports/${p2.body.data.id}/commit`)).status).toBe(409);
    expect((await pool.query(`SELECT 1 FROM leads WHERE email='zed@new.test'`)).rowCount).toBe(1);
  });
  it('concurrent commits of one import create rows once', async () => {
    const mia = await as('mia@acme.test');
    const p = await mia.post(`${API}/imports/preview`, { filename: 'b.csv', csv_text: 'first_name,last_name,email\nQ,R,q@r.test\n' });
    const rs = await Promise.all([1, 2, 3].map(() => mia.post(`${API}/imports/${p.body.data.id}/commit`)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await pool.query(`SELECT 1 FROM leads WHERE email='q@r.test'`)).rowCount).toBe(1);
  });
  it('rejects unusable files and non-import roles', async () => {
    const mia = await as('mia@acme.test');
    const bad = await mia.post(`${API}/imports/preview`, { filename: 'c.csv', csv_text: 'foo\nbar' });
    expect(bad.status).toBe(422); expect(bad.body.error.code).toBe('import_rejected');
    expect((await (await as('raj@acme.test')).post(`${API}/imports/preview`, { filename: 'a.csv', csv_text: csv })).status).toBe(403);
  });
});

describe('analytics applies visibility before calling FastAPI', () => {
  it('rep forecast only covers own/collaborated deals; manager sees team; support denied', async () => {
    const raj = await as('raj@acme.test');
    const r = await raj.get(`${API}/analytics/forecast`);
    expect(r.status).toBe(200); expect(r.body.meta.opportunities_considered).toBe(1);
    expect(r.body.data.weighted_open_total).toBe('12000.00');
    const tom = await (await as('tom@acme.test')).get(`${API}/analytics/forecast`);
    expect(tom.body.data.weighted_open_total).toBe('60000.25');
    const maya = await (await as('maya@acme.test')).get(`${API}/analytics/forecast`);
    expect(maya.body.meta.opportunities_considered).toBe(1);
    const admin = await (await as('admin@acme.test')).get(`${API}/analytics/forecast`);
    expect(admin.body.data.weighted_open_total).toBe('72000.25');
    expect((await (await as('sam@acme.test')).get(`${API}/analytics/forecast`)).status).toBe(403);
    expect((await raj.get(`${API}/analytics/conversion`)).status).toBe(200);
  });
});

async function rule(body: object) { return (await as('admin@acme.test')).post(`${API}/automation/rules`, body); }
const drain = async () => { for (let i = 0; i < 12; i++) if (!(await runDue())) break; };

describe('automation engine', () => {
  it('trigger + condition + actions run once and are recorded', async () => {
    await rule({ name: 'web leads', trigger_event: 'lead.created', conditions: [{ field: 'source', op: 'eq', value: 'web' }], actions: [{ type: 'create_task', subject: 'Call new lead', due_in_days: 1 }, { type: 'notify', message: 'New web lead' }] });
    const raj = await as('raj@acme.test');
    const web = await raj.post(`${API}/leads`, { first_name: 'W', last_name: 'L', source: 'web' });
    const other = await raj.post(`${API}/leads`, { first_name: 'O', last_name: 'L', source: 'event' });
    await drain();
    const ex = await pool.query('SELECT record_id, state FROM automation_executions ORDER BY created_at');
    expect(ex.rows.find((e) => e.record_id === web.body.data.id).state).toBe('succeeded');
    expect(ex.rows.find((e) => e.record_id === other.body.data.id).state).toBe('cancelled');
    expect((await pool.query(`SELECT 1 FROM activities WHERE related_id=$1 AND type='task'`, [web.body.data.id])).rowCount).toBe(1);
    await drain();
    expect((await pool.query(`SELECT 1 FROM activities WHERE related_id=$1 AND type='task'`, [web.body.data.id])).rowCount).toBe(1);
  });
  it('duplicate delivery of the same event creates one execution', async () => {
    const r = (await rule({ name: 'n', trigger_event: 'lead.created', actions: [{ type: 'notify', message: 'x' }] })).body.data;
    const ev = crypto.randomUUID();
    await emitEvent(pool, ids.org_acme, 'lead.created', 'lead', ids.lead_1, ev, 0);
    await emitEvent(pool, ids.org_acme, 'lead.created', 'lead', ids.lead_1, ev, 0);
    expect((await pool.query('SELECT 1 FROM automation_executions WHERE rule_id=$1', [r.id])).rowCount).toBe(1);
  });
  it('a rule that triggers itself is stopped by the loop guard', async () => {
    const r = (await rule({ name: 'self', trigger_event: 'lead.updated', actions: [{ type: 'update_field', field: 'company_name', value: 'Loop Co' }], max_depth: 5 })).body.data;
    const raj = await as('raj@acme.test');
    await raj.patch(`${API}/leads/${ids.lead_1}`, { source: 'x1', version: 1 });
    await drain();
    const ex = await pool.query('SELECT state, depth FROM automation_executions WHERE rule_id=$1 ORDER BY depth', [r.id]);
    expect(ex.rows).toEqual([{ state: 'succeeded', depth: 0 }, { state: 'skipped_loop', depth: 1 }]);
    expect((await pool.query('SELECT company_name FROM leads WHERE id=$1', [ids.lead_1])).rows[0].company_name).toBe('Loop Co');
  });
  it('two rules that trigger each other are cut by the cycle guard (bounded executions)', async () => {
    await rule({ name: 'A', trigger_event: 'lead.updated', conditions: [{ field: 'status', op: 'eq', value: 'new' }], actions: [{ type: 'update_field', field: 'status', value: 'working' }] });
    await rule({ name: 'B', trigger_event: 'lead.updated', conditions: [{ field: 'status', op: 'eq', value: 'working' }], actions: [{ type: 'update_field', field: 'status', value: 'new' }] });
    await (await as('raj@acme.test')).patch(`${API}/leads/${ids.lead_1}`, { source: 'kick', version: 1 });
    await drain();
    const n = (await pool.query('SELECT count(*)::int n FROM automation_executions')).rows[0].n;
    expect(n).toBeLessThanOrEqual(8);
    expect((await pool.query(`SELECT 1 FROM automation_executions WHERE state='skipped_loop'`)).rowCount).toBeGreaterThan(0);
    expect((await pool.query(`SELECT 1 FROM automation_executions WHERE state IN ('pending','running')`)).rowCount).toBe(0);
  });
  it('delayed follow-up waits, then resumes after its due time without repeating earlier steps', async () => {
    const r = (await rule({ name: 'delay', trigger_event: 'lead.created', actions: [{ type: 'notify', message: 'first' }, { type: 'wait', minutes: 60 }, { type: 'create_task', subject: 'Follow up', due_in_days: 0 }] })).body.data;
    await (await as('raj@acme.test')).post(`${API}/leads`, { first_name: 'D', last_name: 'L' });
    await drain();
    let ex = (await pool.query('SELECT id, state, run_at FROM automation_executions WHERE rule_id=$1', [r.id])).rows[0];
    expect(ex.state).toBe('pending'); expect(new Date(ex.run_at).getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect((await pool.query(`SELECT 1 FROM activities WHERE subject='Follow up'`)).rowCount).toBe(0);
    await pool.query('UPDATE automation_executions SET run_at=now() WHERE id=$1', [ex.id]);
    await drain();
    ex = (await pool.query('SELECT state FROM automation_executions WHERE rule_id=$1', [r.id])).rows[0];
    expect(ex.state).toBe('succeeded');
    expect((await pool.query(`SELECT 1 FROM activities WHERE subject='Follow up'`)).rowCount).toBe(1);
    expect((await pool.query(`SELECT 1 FROM notifications WHERE message='first'`)).rowCount).toBe(1);
  });
  it('failing actions retry with backoff, end as dead, and an admin can requeue', async () => {
    const r = (await rule({ name: 'bad', trigger_event: 'lead.created', actions: [{ type: 'update_field', field: 'status', value: 'bogus' }] })).body.data;
    await (await as('raj@acme.test')).post(`${API}/leads`, { first_name: 'F', last_name: 'L' });
    await drain();
    const ex = (await pool.query('SELECT id, state, attempts FROM automation_executions WHERE rule_id=$1', [r.id])).rows[0];
    expect(ex.state).toBe('dead'); expect(ex.attempts).toBe(5);
    const admin = await as('admin@acme.test');
    expect((await (await as('raj@acme.test')).post(`${API}/automation/executions/${ex.id}/requeue`)).status).toBe(403);
    expect((await admin.post(`${API}/automation/executions/${ex.id}/requeue`)).status).toBe(200);
    expect((await admin.get(`${API}/automation/executions?state=pending`)).body.data).toHaveLength(1);
    expect((await admin.post(`${API}/automation/executions/${ex.id}/requeue`)).status).toBe(404);
  });
  it('concurrent workers never double-run an execution', async () => {
    await rule({ name: 'conc', trigger_event: 'lead.created', actions: [{ type: 'create_task', subject: 'T', due_in_days: 1 }] });
    const raj = await as('raj@acme.test');
    for (let i = 0; i < 6; i++) await raj.post(`${API}/leads`, { first_name: 'C' + i, last_name: 'L' });
    await Promise.all([runDue(), runDue(), runDue(), runDue()]); await drain();
    expect((await pool.query(`SELECT 1 FROM activities WHERE subject='T'`)).rowCount).toBe(6);
  });
  it('recovers executions stranded by a crashed worker (expired lock)', async () => {
    await rule({ name: 'crash', trigger_event: 'lead.created', actions: [{ type: 'notify', message: 'after crash' }] });
    await (await as('raj@acme.test')).post(`${API}/leads`, { first_name: 'K', last_name: 'L' });
    await pool.query(`UPDATE automation_executions SET state='running', locked_until=now() - interval '1 minute', attempts=1`);
    await drain();
    expect((await pool.query(`SELECT state FROM automation_executions`)).rows[0].state).toBe('succeeded');
  });
  it('only admins manage rules; invalid actions are rejected', async () => {
    expect((await (await as('raj@acme.test')).get(`${API}/automation/rules`)).status).toBe(403);
    expect((await rule({ name: 'x', trigger_event: 'lead.created', actions: [{ type: 'drop_database' }] })).status).toBe(400);
  });
});

describe('integrations (sandbox/mock adapters)', () => {
  async function key() { return (await (await as('admin@acme.test')).post(`${API}/integrations/lead_capture/setup`)).body.data.secret as string; }
  const form = { first_name: 'Web', last_name: 'Visitor', email: 'visitor@site.test', consent_email: true };
  it('lead capture: auth, validation, idempotency, consent record, rate limit', async () => {
    const k = await key();
    const post = (b: object, h: Record<string, string> = {}) => request(app).post(`${API}/public/lead-capture`).set({ 'x-api-key': k, 'idempotency-key': 'abcdefgh-1', ...h }).send(b);
    expect((await request(app).post(`${API}/public/lead-capture`).send(form)).status).toBe(401);
    expect((await post(form, { 'x-api-key': 'wrong' })).status).toBe(401);
    expect((await post({ ...form, email: 'nope' })).status).toBe(400);
    expect((await post({ ...form, organization_id: ids.org_globex })).status).toBe(400);
    const a = await post(form); expect(a.status).toBe(201);
    const b = await post(form); expect(b.status).toBe(200); expect(b.body.data).toEqual({ lead_id: a.body.data.lead_id, duplicate: true });
    expect((await pool.query(`SELECT 1 FROM leads WHERE email='visitor@site.test'`)).rowCount).toBe(1);
    expect((await pool.query(`SELECT granted FROM consent_records WHERE email='visitor@site.test'`)).rows).toEqual([{ granted: true }]);
    const results: number[] = [];
    for (let i = 0; i < 32; i++) results.push((await post({ ...form, email: `v${i}@site.test` }, { 'idempotency-key': `key-number-${i}` })).status);
    expect(results).toContain(429);
  });
  it('a captured lead lands in the key owner organization only', async () => {
    const k = await key();
    const r = await request(app).post(`${API}/public/lead-capture`).set({ 'x-api-key': k, 'idempotency-key': 'abcdefgh-2' }).send(form);
    expect((await pool.query('SELECT organization_id FROM leads WHERE id=$1', [r.body.data.lead_id])).rows[0].organization_id).toBe(ids.org_acme);
  });
  describe('telephony webhook', () => {
    const send = (secret: string, body: object, over: { ts?: number; sig?: string } = {}) => {
      const raw = JSON.stringify(body); const ts = over.ts ?? Math.floor(Date.now() / 1000);
      const sig = over.sig ?? crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
      return request(app).post(`${API}/public/webhooks/telephony`).set({ 'content-type': 'application/json', 'x-org': 'acme', 'x-timestamp': String(ts), 'x-signature': sig }).send(raw);
    };
    const evt = (id: string) => ({ event_id: id, type: 'call.completed', from_number: '+1 555 123 0001', duration_seconds: 90, direction: 'inbound' });
    it('verifies signature + replay window, logs a call on the matching contact once', async () => {
      const secret = (await (await as('admin@acme.test')).post(`${API}/integrations/telephony_mock/setup`)).body.data.secret;
      expect((await send(secret, evt('evt-0001'), { sig: 'f'.repeat(64) })).status).toBe(401);
      expect((await send('wrong-secret', evt('evt-0001'))).status).toBe(401);
      expect((await send(secret, evt('evt-0001'), { ts: Math.floor(Date.now() / 1000) - 3600 })).body.error.code).toBe('stale_timestamp');
      const ok = await send(secret, evt('evt-0001')); expect(ok.status).toBe(202); expect(ok.body.data.matched_contact).toBe(true);
      expect((await send(secret, evt('evt-0001'))).body.data.duplicate).toBe(true);
      expect((await pool.query(`SELECT 1 FROM activities WHERE type='call' AND related_id=$1`, [ids.ct_alice])).rowCount).toBe(1);
      expect((await send(secret, { ...evt('evt-0002'), extra: 1 })).status).toBe(400);
    });
  });
  it('email sandbox honours consent and is idempotent; calendar rejects overlaps', async () => {
    const raj = await as('raj@acme.test');
    const msg = { contact_id: ids.ct_alice, subject: 'Hi', body: 'Hello', idempotency_key: 'send-key-0001' };
    expect((await raj.post(`${API}/integrations/email/send`, msg)).status).toBe(409);
    await raj.post(`${API}/integrations/consent`, { email: 'alice@initech.test', granted: true, source: 'phone_call' });
    const s = await raj.post(`${API}/integrations/email/send`, { ...msg, idempotency_key: 'send-key-0002' });
    expect(s.status).toBe(201); expect(s.body.data.sandbox).toBe(true);
    expect((await raj.post(`${API}/integrations/email/send`, { ...msg, idempotency_key: 'send-key-0002' })).body.data.duplicate).toBe(true);
    expect((await pool.query(`SELECT 1 FROM email_outbox WHERE status='sent'`)).rowCount).toBe(1);
    await raj.post(`${API}/integrations/consent`, { email: 'alice@initech.test', granted: false, source: 'unsubscribe' });
    expect((await raj.post(`${API}/integrations/email/send`, { ...msg, idempotency_key: 'send-key-0003' })).status).toBe(409);
    expect((await (await as('tom@acme.test')).post(`${API}/integrations/email/send`, { ...msg, idempotency_key: 'send-key-0004' })).status).toBe(404);
    const ev = { title: 'Demo', starts_at: '2026-12-01T10:00:00Z', ends_at: '2026-12-01T11:00:00Z' };
    expect((await raj.post(`${API}/integrations/calendar/events`, ev)).status).toBe(201);
    expect((await raj.post(`${API}/integrations/calendar/events`, { ...ev, starts_at: '2026-12-01T10:30:00Z', ends_at: '2026-12-01T11:30:00Z' })).status).toBe(409);
  });
  it('integration status is admin-only and flags mocks', async () => {
    await key();
    const r = await (await as('admin@acme.test')).get(`${API}/integrations`);
    expect(r.body.data[0]).toMatchObject({ kind: 'lead_capture', mock: false });
    expect((await (await as('raj@acme.test')).get(`${API}/integrations`)).status).toBe(403);
  });
});
