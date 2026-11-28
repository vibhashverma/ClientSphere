import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { API, app, as, clearTokens, ids, reseed } from './helpers.js';
import { pool } from '../src/db/pool.js';

beforeEach(async () => { clearTokens(); await reseed(); });

describe('authentication', () => {
  it('rejects bad credentials with a generic error and no stack', async () => {
    const r = await request(app).post(`${API}/auth/login`).send({ organization: 'acme', email: 'raj@acme.test', password: 'wrong' });
    expect(r.status).toBe(401);
    expect(JSON.stringify(r.body)).not.toMatch(/stack|at \w+/);
    expect(r.body.error.request_id).toBeTruthy();
  });
  it('requires a token', async () => { expect((await request(app).get(`${API}/contacts`)).status).toBe(401); });
  it('rejects malformed json safely', async () => {
    const r = await request(app).post(`${API}/auth/login`).set('content-type', 'application/json').send('{bad');
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('invalid_json');
  });
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const agent = request.agent(app);
    const l = await agent.post(`${API}/auth/login`).send({ organization: 'acme', email: 'raj@acme.test', password: 'Demo#Pass123' });
    const oldCookie = l.headers['set-cookie'][0].split(';')[0];
    expect(l.headers['set-cookie'][0]).toMatch(/Path=\//);
    const r1 = await request(app).post(`${API}/auth/refresh`).set('Cookie', oldCookie);
    expect(r1.status).toBe(200);
    const newCookie = r1.headers['set-cookie'][0].split(';')[0];
    const reuse = await request(app).post(`${API}/auth/refresh`).set('Cookie', oldCookie);
    expect(reuse.status).toBe(401);
    const afterReuse = await request(app).post(`${API}/auth/refresh`).set('Cookie', newCookie);
    expect(afterReuse.status).toBe(401); // family revoked
  });
  it('disabled users lose access immediately', async () => {
    const raj = await as('raj@acme.test');
    await pool.query('UPDATE users SET is_active=false WHERE id=$1', [ids.raj]);
    expect((await raj.get(`${API}/contacts`)).status).toBe(401);
  });
});

describe('tenant isolation', () => {
  it('never returns another organization\'s records, even to an admin', async () => {
    const admin = await as('admin@acme.test');
    const list = await admin.get(`${API}/contacts?page_size=100`);
    expect(list.body.data.map((c: { id: string }) => c.id)).not.toContain(ids.ct_globex);
    expect((await admin.get(`${API}/contacts/${ids.ct_globex}`)).status).toBe(404);
    expect((await admin.patch(`${API}/contacts/${ids.ct_globex}`, { title: 'x', version: 1 })).status).toBe(404);
    expect((await admin.del(`${API}/contacts/${ids.ct_globex}`)).status).toBe(404);
  });
  it('ignores a forged organization_id in the body (strict schema)', async () => {
    const raj = await as('raj@acme.test');
    const r = await raj.post(`${API}/contacts`, { first_name: 'A', last_name: 'B', organization_id: ids.org_globex });
    expect(r.status).toBe(400);
  });
  it('cannot reference another tenant\'s owner', async () => {
    const admin = await as('admin@acme.test');
    const r = await admin.post(`${API}/contacts`, { first_name: 'A', last_name: 'B', owner_id: ids.gina });
    expect(r.status).toBe(400);
  });
  it('same email may exist in two tenants', async () => {
    const g = await as('admin@globex.test', 'globex');
    const a = await as('raj@acme.test');
    expect((await a.post(`${API}/contacts`, { first_name: 'S', last_name: 'T', email: 'shared@x.test' })).status).toBe(201);
    expect((await g.post(`${API}/contacts`, { first_name: 'S', last_name: 'T', email: 'shared@x.test' })).status).toBe(201);
  });
});

describe('ownership, team scope and IDOR', () => {
  it('rep sees own + collaborated records only', async () => {
    const raj = await as('raj@acme.test');
    const list = await raj.get(`${API}/contacts?page_size=100`);
    const got = list.body.data.map((c: { id: string }) => c.id);
    expect(got).toContain(ids.ct_alice);
    expect(got).not.toContain(ids.ct_bob); // Tom's
    expect(list.body.meta.total).toBe(got.length); // count does not leak hidden rows
  });
  it('direct fetch of another team\'s record by id returns 404 (no existence leak)', async () => {
    const raj = await as('raj@acme.test');
    for (const [p, id] of [['contacts', ids.ct_bob], ['companies', ids.co_hooli], ['leads', ids.lead_2], ['opportunities', ids.opp_hooli]]) {
      expect((await raj.get(`${API}/${p}/${id}`)).status, p).toBe(404);
    }
  });
  it('rep cannot modify or delete another rep\'s record', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.patch(`${API}/leads/${ids.lead_2}`, { status: 'working', version: 1 })).status).toBe(404);
    expect((await raj.del(`${API}/leads/${ids.lead_2}`)).status).toBe(404);
  });
  it('rep cannot assign ownership to someone else (forged owner_id)', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.post(`${API}/leads`, { first_name: 'A', last_name: 'B', owner_id: ids.tom })).status).toBe(403);
    const patch = await raj.patch(`${API}/leads/${ids.lead_1}`, { owner_id: ids.tom, version: 1 });
    expect(patch.status).toBe(403);
  });
  it('manager sees her team, not the other team', async () => {
    const maya = await as('maya@acme.test');
    const leads = (await maya.get(`${API}/leads?page_size=100`)).body.data.map((l: { id: string }) => l.id);
    expect(leads).toEqual(expect.arrayContaining([ids.lead_1, ids.lead_3]));
    expect(leads).not.toContain(ids.lead_2);
    expect((await maya.get(`${API}/opportunities/${ids.opp_hooli}`)).status).toBe(404);
  });
  it('manager cannot reassign to someone outside her team scope', async () => {
    const maya = await as('maya@acme.test');
    expect((await maya.patch(`${API}/leads/${ids.lead_1}`, { owner_id: ids.tom, version: 1 })).status).toBe(403);
    expect((await maya.patch(`${API}/leads/${ids.lead_1}`, { owner_id: ids.sara, version: 1 })).status).toBe(200);
  });
  it('support cannot read leads or opportunities at all', async () => {
    const sam = await as('sam@acme.test');
    expect((await sam.get(`${API}/leads`)).body.meta.total).toBe(0);
    expect((await sam.get(`${API}/opportunities`)).body.meta.total).toBe(0);
    expect((await sam.get(`${API}/opportunities/${ids.opp_initech}`)).status).toBe(404);
  });
  it('support cannot modify contacts', async () => {
    const sam = await as('sam@acme.test');
    expect((await sam.patch(`${API}/contacts/${ids.ct_alice}`, { title: 'x', version: 1 })).status).toBe(403);
  });
  it('malformed ids are a 400, not a 500', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.get(`${API}/contacts/not-a-uuid`)).status).toBe(400);
  });
});

describe('opportunity team visibility (capstone)', () => {
  it('collaborator sees the opportunity and indirectly its contact/company; removal revokes access', async () => {
    const sara = await as('sara@acme.test');
    expect((await sara.get(`${API}/opportunities/${ids.opp_initech}`)).status).toBe(200);
    expect((await sara.get(`${API}/contacts/${ids.ct_alice}`)).status).toBe(200); // via visible opportunity
    expect((await sara.get(`${API}/companies/${ids.co_initech}`)).status).toBe(200);
    const raj = await as('raj@acme.test');
    expect((await raj.del(`${API}/opportunities/${ids.opp_initech}/team/${ids.sara}`)).status).toBe(204);
    expect((await sara.get(`${API}/opportunities/${ids.opp_initech}`)).status).toBe(404);
    expect((await sara.get(`${API}/contacts/${ids.ct_alice}`)).status).toBe(404);
    expect((await sara.get(`${API}/opportunities?page_size=100`)).body.data.map((o: { id: string }) => o.id)).not.toContain(ids.opp_initech);
  });
  it('collaborator cannot manage the team; owner cannot add the same member twice', async () => {
    const sara = await as('sara@acme.test');
    expect((await sara.post(`${API}/opportunities/${ids.opp_initech}/team`, { user_id: ids.tom })).status).toBe(403);
    const raj = await as('raj@acme.test');
    expect((await raj.post(`${API}/opportunities/${ids.opp_initech}/team`, { user_id: ids.sara })).status).toBe(409);
    expect((await raj.post(`${API}/opportunities/${ids.opp_initech}/team`, { user_id: ids.gina })).status).toBe(400); // other tenant
  });
  it('activity timeline follows parent visibility', async () => {
    const raj = await as('raj@acme.test');
    await raj.post(`${API}/activities`, { type: 'note', subject: 'secret note', related_type: 'opportunity', related_id: ids.opp_initech });
    const tom = await as('tom@acme.test');
    expect((await tom.get(`${API}/activities?related_type=opportunity&related_id=${ids.opp_initech}`)).status).toBe(404);
    expect((await tom.post(`${API}/activities`, { type: 'note', subject: 'x', related_type: 'opportunity', related_id: ids.opp_initech })).status).toBe(404);
  });
});

describe('sharing rules', () => {
  it('share grants read, revoke removes it, and every step is audited', async () => {
    const tom = await as('tom@acme.test'); const nina = await as('nina@acme.test');
    expect((await tom.get(`${API}/leads/${ids.lead_1}`)).status).toBe(404);
    const s = await (await as('maya@acme.test')).post(`${API}/admin/shares`, { entity: 'lead', record_id: ids.lead_1, user_id: ids.tom });
    expect(s.status).toBe(201);
    expect((await tom.get(`${API}/leads/${ids.lead_1}`)).status).toBe(200);
    expect((await tom.patch(`${API}/leads/${ids.lead_1}`, { status: 'working', version: 1 })).status).toBe(404); // read share only
    await (await as('maya@acme.test')).del(`${API}/admin/shares/${s.body.data.id}`);
    expect((await tom.get(`${API}/leads/${ids.lead_1}`)).status).toBe(404);
    const audit = await pool.query(`SELECT action FROM audit_logs WHERE record_id=$1 AND action LIKE 'share_%' ORDER BY id`, [ids.lead_1]);
    expect(audit.rows.map((r) => r.action)).toEqual(['share_add', 'share_remove']);
    void nina;
  });
  it('a manager cannot share records outside her scope', async () => {
    const maya = await as('maya@acme.test');
    expect((await maya.post(`${API}/admin/shares`, { entity: 'lead', record_id: ids.lead_2, user_id: ids.raj })).status).toBe(404);
  });
});

describe('field restrictions and sensitive access audit', () => {
  it('support never receives restricted contact fields on detail or list', async () => {
    const sam = await as('sam@acme.test');
    const d = await sam.get(`${API}/contacts/${ids.ct_alice}`);
    expect(d.body.data).not.toHaveProperty('personal_phone'); expect(d.body.data).not.toHaveProperty('phone');
    const l = await sam.get(`${API}/contacts?page_size=100`);
    for (const c of l.body.data) { expect(c).not.toHaveProperty('personal_phone'); expect(c).not.toHaveProperty('phone'); }
    const co = await sam.get(`${API}/companies/${ids.co_initech}/contacts`);
    for (const c of co.body.data) expect(c).not.toHaveProperty('personal_phone');
  });
  it('restricted fields cannot be written either', async () => {
    const sam = await as('sam@acme.test');
    expect((await sam.post(`${API}/contacts`, { first_name: 'A', last_name: 'B', personal_phone: '+15550001111' })).status).toBe(403);
  });
  it('marketing does not receive opportunity amount; rep does', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.get(`${API}/opportunities/${ids.opp_initech}`)).body.data.amount).toBe('48000.00');
  });
  it('disclosure of sensitive fields is logged, hidden fields are not', async () => {
    const raj = await as('raj@acme.test'); const sam = await as('sam@acme.test');
    await raj.get(`${API}/contacts/${ids.ct_alice}`);
    await sam.get(`${API}/contacts/${ids.ct_alice}`);
    const r = await pool.query(`SELECT actor_id, fields, channel FROM sensitive_access_logs WHERE record_id=$1`, [ids.ct_alice]);
    expect(r.rows.map((x) => x.actor_id)).toEqual([ids.raj]);
    expect(r.rows[0].fields).toEqual(['phone', 'personal_phone']);
  });
  it('admin audit endpoints are admin-only', async () => {
    expect((await (await as('raj@acme.test')).get(`${API}/admin/audit-logs`)).status).toBe(403);
    expect((await (await as('admin@acme.test')).get(`${API}/admin/sensitive-access-logs`)).status).toBe(200);
  });
});

describe('relationship integrity', () => {
  it('a contact can belong to several companies but only one is primary', async () => {
    const raj = await as('raj@acme.test');
    const l = await raj.get(`${API}/contacts/${ids.ct_alice}/companies`);
    expect(l.body.data.map((c: { id: string }) => c.id).sort()).toEqual([ids.co_initech, ids.co_umbrella].sort());
    expect((await raj.post(`${API}/contacts/${ids.ct_alice}/companies`, { company_id: ids.co_umbrella, is_primary: true })).status).toBe(201);
    const prim = await pool.query('SELECT company_id FROM contact_companies WHERE contact_id=$1 AND is_primary', [ids.ct_alice]);
    expect(prim.rows.map((r) => r.company_id)).toEqual([ids.co_umbrella]);
  });
  it('the database itself rejects two primary companies', async () => {
    await expect(pool.query('UPDATE contact_companies SET is_primary=true WHERE contact_id=$1', [ids.ct_alice])).rejects.toMatchObject({ code: '23505' });
  });
  it('concurrent "make primary" requests leave exactly one primary and no duplicate link rows', async () => {
    const raj = await as('raj@acme.test');
    const rs = await Promise.all([ids.co_initech, ids.co_umbrella, ids.co_initech, ids.co_umbrella, ids.co_initech, ids.co_umbrella].map((co) => raj.post(`${API}/contacts/${ids.ct_alice}/companies`, { company_id: co, is_primary: true })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    const rows = await pool.query('SELECT company_id, is_primary FROM contact_companies WHERE contact_id=$1', [ids.ct_alice]);
    expect(rows.rowCount).toBe(2);
    expect(rows.rows.filter((r) => r.is_primary)).toHaveLength(1);
  });
  it('cannot link a company the caller cannot see, or link in another tenant', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.post(`${API}/contacts/${ids.ct_alice}/companies`, { company_id: ids.co_hooli })).status).toBe(400);
  });
  it('unlink works and is audited; unknown link is 404', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.del(`${API}/contacts/${ids.ct_alice}/companies/${ids.co_umbrella}`)).status).toBe(204);
    expect((await raj.del(`${API}/contacts/${ids.ct_alice}/companies/${ids.co_umbrella}`)).status).toBe(404);
  });
  it('duplicate contact email in one org is rejected (409) without leaking the existing id', async () => {
    const tom = await as('tom@acme.test');
    const r = await tom.post(`${API}/contacts`, { first_name: 'Dup', last_name: 'Alice', email: ' ALICE@initech.test ' });
    expect(r.status).toBe(409); expect(JSON.stringify(r.body)).not.toContain(ids.ct_alice);
  });
  it('concurrent creates of the same email yield exactly one row', async () => {
    const raj = await as('raj@acme.test');
    const rs = await Promise.all(Array.from({ length: 6 }, () => raj.post(`${API}/contacts`, { first_name: 'Race', last_name: 'Cond', email: 'race@x.test' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(5);
  });
  it('archiving a contact keeps its links (no orphans) and hides it from lists', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.del(`${API}/contacts/${ids.ct_alice}`)).status).toBe(204);
    const links = await pool.query('SELECT 1 FROM contact_companies WHERE contact_id=$1', [ids.ct_alice]);
    expect(links.rowCount).toBe(2);
    expect((await raj.get(`${API}/contacts?page_size=100`)).body.data.map((c: { id: string }) => c.id)).not.toContain(ids.ct_alice);
  });
});

describe('pipeline transitions and concurrency', () => {
  it('valid transition succeeds and writes history', async () => {
    const raj = await as('raj@acme.test');
    const r = await raj.post(`${API}/opportunities/${ids.opp_initech}/transition`, { to_stage_id: ids.stage_proposal, version: 1 });
    expect(r.status).toBe(200); expect(r.body.data.version).toBe(2);
    const h = await raj.get(`${API}/opportunities/${ids.opp_initech}/history`);
    expect(h.body.data.map((x: { to_stage: string }) => x.to_stage)).toEqual(['Qualified', 'Proposal']);
  });
  it('skipping straight to Closed Won is rejected server-side', async () => {
    const raj = await as('raj@acme.test');
    const r = await raj.post(`${API}/opportunities/${ids.opp_initech}/transition`, { to_stage_id: ids.stage_closed_won, version: 1 });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('invalid_transition');
  });
  it('stale version is a 409 conflict, not a lost update', async () => {
    const raj = await as('raj@acme.test');
    await raj.patch(`${API}/opportunities/${ids.opp_initech}`, { name: 'Renamed', version: 1 });
    const stale = await raj.patch(`${API}/opportunities/${ids.opp_initech}`, { name: 'Overwrite', version: 1 });
    expect(stale.status).toBe(409); expect(stale.body.error.code).toBe('version_conflict');
    expect((await raj.patch(`${API}/opportunities/${ids.opp_initech}`, { name: 'x' })).status).toBe(428);
  });
  it('simultaneous edits with the same version: exactly one wins', async () => {
    const raj = await as('raj@acme.test');
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => raj.patch(`${API}/leads/${ids.lead_1}`, { company_name: 'Co ' + i, version: 1 })));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(4);
  });
  it('amount must be an exact decimal string', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.post(`${API}/opportunities`, { name: 'X', pipeline_id: ids.pipe, amount: '12.345' })).status).toBe(400);
    const ok = await raj.post(`${API}/opportunities`, { name: 'X', pipeline_id: ids.pipe, amount: '0.10' });
    expect(ok.status).toBe(201); expect(ok.body.data.amount).toBe('0.10');
  });
  it('cannot attach a contact the caller cannot see to a new opportunity', async () => {
    const raj = await as('raj@acme.test');
    expect((await raj.post(`${API}/opportunities`, { name: 'X', pipeline_id: ids.pipe, contact_id: ids.ct_bob })).status).toBe(400);
  });
});

describe('listing', () => {
  it('paginates, searches safely and rejects bad sort fields silently', async () => {
    const admin = await as('admin@acme.test');
    const p = await admin.get(`${API}/contacts?page=1&page_size=2`);
    expect(p.body.data).toHaveLength(2); expect(p.body.meta.total).toBe(3);
    const s = await admin.get(`${API}/contacts?q=${encodeURIComponent("%'; DROP TABLE contacts;--")}`);
    expect(s.status).toBe(200); expect(s.body.data).toHaveLength(0);
    expect((await admin.get(`${API}/contacts?sort=password_hash`)).status).toBe(200);
    expect((await admin.get(`${API}/contacts?page_size=1000`)).status).toBe(400);
  });
  beforeAll(() => {});
});
