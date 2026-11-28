import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../http/errors.js';
import { requireRole } from '../http/middleware.js';
import { Params, visible } from '../policies/visibility.js';
import { assertWriteRole, audit, getRecord, mapDbError, normDomain, wrap } from './records.js';
import { callIntelligence } from './intelligence.js';
import { emitEvent } from './automation.js';

// ---------------- pipelines ----------------
export const pipelinesRouter = Router();
pipelinesRouter.get('/', wrap(async (req, res) => {
  const o = req.actor.orgId;
  const [p, s, t] = await Promise.all([
    pool.query('SELECT id, name FROM pipelines WHERE organization_id=$1 ORDER BY name', [o]),
    pool.query('SELECT id, pipeline_id, name, position, probability, is_won, is_lost FROM pipeline_stages WHERE organization_id=$1 ORDER BY position', [o]),
    pool.query('SELECT t.pipeline_id, t.from_stage_id, t.to_stage_id FROM stage_transitions t JOIN pipelines p ON p.id=t.pipeline_id WHERE p.organization_id=$1', [o]),
  ]);
  res.json({ data: p.rows.map((x) => ({ ...x, stages: s.rows.filter((y) => y.pipeline_id === x.id), transitions: t.rows.filter((y) => y.pipeline_id === x.id) })) });
}));

const pipeBody = z.object({
  name: z.string().trim().min(1).max(100),
  stages: z.array(z.object({ name: z.string().trim().min(1).max(60), probability: z.number().int().min(0).max(100), is_won: z.boolean().default(false), is_lost: z.boolean().default(false) }).strict()).min(2).max(20),
  transitions: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).max(200),
}).strict();
pipelinesRouter.post('/', requireRole('admin'), wrap(async (req, res) => {
  const a = req.actor; const b = pipeBody.parse(req.body);
  if (b.transitions.some(([f, t]) => f === t || f >= b.stages.length || t >= b.stages.length)) throw badRequest('Invalid transition indexes');
  const out = await tx(async (c) => {
    const p = (await c.query('INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id', [a.orgId, b.name]).catch(mapDbError)).rows[0];
    const ids: string[] = [];
    for (const [i, s] of b.stages.entries()) ids.push((await c.query('INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability,is_won,is_lost) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [a.orgId, p.id, s.name, i + 1, s.probability, s.is_won, s.is_lost]).catch(mapDbError)).rows[0].id);
    for (const [f, t] of b.transitions) await c.query('INSERT INTO stage_transitions(pipeline_id,from_stage_id,to_stage_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.id, ids[f], ids[t]]);
    await audit(c, a, 'pipeline', p.id, 'create', { name: b.name }, req.id);
    return { id: p.id, stage_ids: ids };
  });
  res.status(201).json({ data: out });
}));

// ---------------- lead assign / convert ----------------
export const leadActions = Router({ mergeParams: true });

leadActions.post('/assign', wrap(async (req, res) => {
  const a = req.actor; assertWriteRole(a, 'lead');
  if (a.role === 'sales_rep') throw forbidden('Only managers and admins can assign leads');
  const b = z.object({ owner_id: z.string().uuid(), version: z.number().int() }).strict().parse(req.body);
  const row = await tx(async (c) => {
    const lead = await getRecord(c, a, 'lead', String(req.params.id), { write: true, lock: true });
    if (lead.version !== b.version) throw conflict('version_conflict', 'Lead was changed by someone else. Reload and retry.');
    if (a.role === 'sales_manager') { const s = await c.query('SELECT 1 FROM cs_scope_users($1) u WHERE u=$2', [a.id, b.owner_id]); if (!s.rowCount) throw forbidden('Owner is outside your team scope'); }
    const u = await c.query(`SELECT 1 FROM users WHERE id=$1 AND organization_id=$2 AND is_active AND role IN ('sales_rep','sales_manager')`, [b.owner_id, a.orgId]);
    if (!u.rowCount) throw badRequest('Leads can only be assigned to active sales users');
    const r = await c.query('UPDATE leads SET owner_id=$2, version=version+1, updated_at=now() WHERE id=$1 RETURNING *', [lead.id, b.owner_id]);
    await audit(c, a, 'lead', lead.id as string, 'assign', { from: lead.owner_id, to: b.owner_id }, req.id);
    await c.query('INSERT INTO notifications(organization_id,user_id,message,related_type,related_id) VALUES ($1,$2,$3,$4,$5)', [a.orgId, b.owner_id, `Lead ${lead.first_name} ${lead.last_name} was assigned to you`, 'lead', lead.id]);
    return r.rows[0];
  });
  res.json({ data: row });
}));

leadActions.post('/convert', wrap(async (req, res) => {
  const a = req.actor; assertWriteRole(a, 'lead');
  const b = z.object({ version: z.number().int(), opportunity: z.object({ name: z.string().trim().min(1).max(300), pipeline_id: z.string().uuid(), amount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).default('0') }).strict().optional() }).strict().parse(req.body);
  const out = await tx(async (c) => {
    const lead = await getRecord(c, a, 'lead', String(req.params.id), { write: true, lock: true });
    if (lead.status === 'converted') throw conflict('already_converted', 'Lead is already converted'); // idempotent guard against double-click / retry
    if (lead.version !== b.version) throw conflict('version_conflict', 'Lead was changed by someone else. Reload and retry.');
    const owner = lead.owner_id as string;
    let contactId: string;
    if (lead.email) {
      const ex = await c.query('SELECT id FROM contacts WHERE organization_id=$1 AND email=$2 AND archived_at IS NULL AND merged_into IS NULL', [a.orgId, lead.email]);
      if (ex.rowCount) {
        const vis = new Params(); const w = visible(a, 'contact', 't', vis);
        const seen = await c.query(`SELECT 1 FROM contacts t WHERE t.id=${vis.add(ex.rows[0].id)} AND ${w}`, vis.values);
        if (!seen.rowCount) throw conflict('duplicate_contact', 'A contact with this email already exists and is not visible to you; ask an admin to merge');
        contactId = ex.rows[0].id;
      } else contactId = (await c.query('INSERT INTO contacts(organization_id,owner_id,first_name,last_name,email,phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [a.orgId, owner, lead.first_name, lead.last_name, lead.email, lead.phone]).catch(mapDbError)).rows[0].id;
    } else contactId = (await c.query('INSERT INTO contacts(organization_id,owner_id,first_name,last_name,phone) VALUES ($1,$2,$3,$4,$5) RETURNING id', [a.orgId, owner, lead.first_name, lead.last_name, lead.phone])).rows[0].id;
    let companyId: string | null = null;
    if (lead.company_name) {
      const ex = await c.query('SELECT id FROM companies WHERE organization_id=$1 AND lower(name)=lower($2) AND owner_id=$3 AND archived_at IS NULL AND merged_into IS NULL LIMIT 1', [a.orgId, lead.company_name, owner]);
      companyId = ex.rowCount ? ex.rows[0].id : (await c.query('INSERT INTO companies(organization_id,owner_id,name) VALUES ($1,$2,$3) RETURNING id', [a.orgId, owner, lead.company_name])).rows[0].id;
      const hasPrimary = await c.query('SELECT 1 FROM contact_companies WHERE contact_id=$1 AND is_primary', [contactId]);
      await c.query('INSERT INTO contact_companies(organization_id,contact_id,company_id,is_primary) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [a.orgId, contactId, companyId, !hasPrimary.rowCount]);
    }
    let oppId: string | null = null;
    if (b.opportunity) {
      const st = await c.query('SELECT id FROM pipeline_stages WHERE pipeline_id=$1 AND organization_id=$2 ORDER BY position LIMIT 1', [b.opportunity.pipeline_id, a.orgId]);
      if (!st.rowCount) throw badRequest('Unknown pipeline');
      oppId = (await c.query('INSERT INTO opportunities(organization_id,owner_id,name,pipeline_id,stage_id,amount,contact_id,company_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [a.orgId, owner, b.opportunity.name, b.opportunity.pipeline_id, st.rows[0].id, b.opportunity.amount, contactId, companyId])).rows[0].id;
      await c.query('INSERT INTO opportunity_stage_history(organization_id,opportunity_id,from_stage_id,to_stage_id,changed_by) VALUES ($1,$2,NULL,$3,$4)', [a.orgId, oppId, st.rows[0].id, a.id]);
      await emitEvent(c, a.orgId, 'opportunity.created', 'opportunity', oppId!, crypto.randomUUID(), 0, {});
    }
    await c.query(`UPDATE leads SET status='converted', converted_contact_id=$2, converted_opportunity_id=$3, version=version+1, updated_at=now() WHERE id=$1`, [lead.id, contactId, oppId]);
    await audit(c, a, 'lead', lead.id as string, 'convert', { contact_id: contactId, company_id: companyId, opportunity_id: oppId }, req.id);
    return { contact_id: contactId, company_id: companyId, opportunity_id: oppId };
  });
  res.status(201).json({ data: out });
}));

// ---------------- merge (contacts, companies) ----------------
export function mergeRouter(entity: 'contact' | 'company') {
  const r = Router({ mergeParams: true });
  r.post('/', wrap(async (req, res) => {
    const a = req.actor; assertWriteRole(a, entity);
    if (a.role === 'sales_rep') throw forbidden('Only managers and admins can merge records');
    const b = z.object({ merge_id: z.string().uuid() }).strict().parse(req.body);
    const survivorId = String(req.params.id);
    if (b.merge_id === survivorId) throw badRequest('Cannot merge a record into itself');
    const table = entity === 'contact' ? 'contacts' : 'companies';
    const moved = await tx(async (c) => {
      // lock in a stable order so concurrent merges (A<-B and B<-A) cannot deadlock
      for (const id of [survivorId, b.merge_id].sort()) await getRecord(c, a, entity, id, { write: true, lock: true });
      const rows = (await c.query(`SELECT id, merged_into, archived_at FROM ${table} WHERE id = ANY($1)`, [[survivorId, b.merge_id]])).rows;
      if (rows.some((x) => x.merged_into || x.archived_at)) throw conflict('already_merged', 'One of the records was already merged or archived');
      const m: Record<string, number> = {};
      const cnt = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rowCount ?? 0;
      if (entity === 'contact') {
        // links: add missing ones to survivor, drop the loser's rows (no duplicates, primary of survivor kept)
        m.links = await cnt(`INSERT INTO contact_companies(organization_id,contact_id,company_id,role_title,is_primary,start_date,end_date)
          SELECT organization_id,$1,company_id,role_title,false,start_date,end_date FROM contact_companies WHERE contact_id=$2 ON CONFLICT DO NOTHING`, [survivorId, b.merge_id]);
        await c.query('DELETE FROM contact_companies WHERE contact_id=$1', [b.merge_id]);
        const hasPrimary = await c.query('SELECT 1 FROM contact_companies WHERE contact_id=$1 AND is_primary', [survivorId]);
        if (!hasPrimary.rowCount) await c.query('UPDATE contact_companies SET is_primary=true WHERE contact_id=$1 AND company_id=(SELECT company_id FROM contact_companies WHERE contact_id=$1 ORDER BY created_at LIMIT 1)', [survivorId]);
        m.opportunities = await cnt('UPDATE opportunities SET contact_id=$1, version=version+1 WHERE contact_id=$2', [survivorId, b.merge_id]);
        await c.query('UPDATE leads SET converted_contact_id=$1 WHERE converted_contact_id=$2', [survivorId, b.merge_id]);
        await c.query(`UPDATE contacts s SET email=COALESCE(s.email,l.email), phone=COALESCE(s.phone,l.phone), personal_phone=COALESCE(s.personal_phone,l.personal_phone), title=COALESCE(s.title,l.title) FROM contacts l WHERE s.id=$1 AND l.id=$2`, [survivorId, b.merge_id]).catch(() => { /* survivor adopting loser's email may collide; keep survivor's data */ });
      } else {
        m.links = await cnt(`INSERT INTO contact_companies(organization_id,contact_id,company_id,role_title,is_primary,start_date,end_date)
          SELECT organization_id,contact_id,$1,role_title,false,start_date,end_date FROM contact_companies WHERE company_id=$2 ON CONFLICT DO NOTHING`, [survivorId, b.merge_id]);
        await c.query('DELETE FROM contact_companies WHERE company_id=$1', [b.merge_id]);
        m.opportunities = await cnt('UPDATE opportunities SET company_id=$1, version=version+1 WHERE company_id=$2', [survivorId, b.merge_id]);
      }
      m.activities = await cnt('UPDATE activities SET related_id=$1 WHERE organization_id=$2 AND related_type=$3 AND related_id=$4', [survivorId, a.orgId, entity, b.merge_id]);
      m.shares = await cnt(`UPDATE record_shares s SET record_id=$1 WHERE organization_id=$2 AND entity=$3 AND record_id=$4 AND NOT EXISTS (SELECT 1 FROM record_shares x WHERE x.entity=s.entity AND x.record_id=$1 AND x.shared_with_user_id IS NOT DISTINCT FROM s.shared_with_user_id AND x.shared_with_team_id IS NOT DISTINCT FROM s.shared_with_team_id)`, [survivorId, a.orgId, entity, b.merge_id]);
      await c.query(`UPDATE ${table} SET merged_into=$1, archived_at=now(), version=version+1 WHERE id=$2`, [survivorId, b.merge_id]);
      await c.query(`UPDATE ${table} SET version=version+1, updated_at=now() WHERE id=$1`, [survivorId]);
      await c.query('INSERT INTO merge_history(organization_id,entity,survivor_id,merged_id,actor_id,moved) VALUES ($1,$2,$3,$4,$5,$6)', [a.orgId, entity, survivorId, b.merge_id, a.id, JSON.stringify(m)]);
      await audit(c, a, entity, survivorId, 'merge', { merged_id: b.merge_id, moved: m }, req.id);
      return m;
    });
    res.json({ data: { survivor_id: survivorId, merged_id: b.merge_id, moved } });
  }));
  return r;
}

// ---------------- analytics (visibility first, then FastAPI) ----------------
export const analyticsRouter = Router();
analyticsRouter.use(requireRole('admin', 'sales_manager', 'sales_rep'));

async function pipelineInput(req: import('express').Request) {
  const a = req.actor;
  const pipelineId = z.string().uuid().optional().parse(req.query.pipeline_id);
  const pl = (await pool.query('SELECT id FROM pipelines WHERE organization_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY name LIMIT 1', [a.orgId, pipelineId ?? null])).rows[0];
  if (!pl) throw notFound('Pipeline');
  const stages = (await pool.query('SELECT id, name, position, probability, is_won, is_lost FROM pipeline_stages WHERE pipeline_id=$1 ORDER BY position', [pl.id])).rows;
  const p = new Params(); const w = visible(a, 'opportunity', 'o', p);
  const rows = (await pool.query(
    `SELECT o.id, o.stage_id, o.amount, o.created_at, o.expected_close_date, s.is_won, s.is_lost, s.position,
       (SELECT max(ps.position) FROM opportunity_stage_history h JOIN pipeline_stages ps ON ps.id=h.to_stage_id WHERE h.opportunity_id=o.id) AS max_position,
       (SELECT max(h.changed_at) FROM opportunity_stage_history h WHERE h.opportunity_id=o.id) AS last_change
     FROM opportunities o JOIN pipeline_stages s ON s.id=o.stage_id WHERE o.pipeline_id=${p.add(pl.id)} AND ${w}`, p.values)).rows;
  return {
    stages,
    opportunities: rows.map((o) => ({ id: o.id, stage_id: o.stage_id, amount: o.amount, status: o.is_won ? 'won' : o.is_lost ? 'lost' : 'open', max_position: o.max_position ?? o.position,
      created_at: o.created_at.toISOString(), closed_at: o.is_won || o.is_lost ? o.last_change?.toISOString() : null, expected_close_date: o.expected_close_date ? o.expected_close_date.toISOString().slice(0, 10) : null })),
  };
}
for (const ep of ['conversion', 'velocity', 'forecast'] as const) {
  analyticsRouter.get(`/${ep}`, wrap(async (req, res) => {
    const body = await pipelineInput(req);
    res.json({ data: await callIntelligence(`/v1/analytics/${ep}`, body, req.id), meta: { opportunities_considered: body.opportunities.length } });
  }));
}

// ---------------- imports ----------------
export const importsRouter = Router();
importsRouter.use(requireRole('admin', 'sales_manager', 'marketing'));
importsRouter.post('/preview', wrap(async (req, res) => {
  const a = req.actor;
  const b = z.object({ filename: z.string().trim().min(1).max(200), csv_text: z.string().min(1).max(5_000_000), mapping: z.record(z.string().nullable()).optional() }).strict().parse(req.body);
  const result = await callIntelligence<{ summary: unknown; errors: { line: number; field: string; message: string }[]; duplicates_in_file: unknown[]; valid: (Record<string, unknown> & { line: number; first_name: string; last_name: string; email: string | null; score: number })[] }>('/v1/import/preview', { csv_text: b.csv_text, mapping: b.mapping }, req.id);
  const sha = crypto.createHash('sha256').update(b.csv_text).digest('hex');
  const emails = result.valid.map((v) => v.email).filter(Boolean) as string[];
  // Compare to ALL org emails server-side but expose only a boolean per line (no record ids leak).
  const known = new Set((await pool.query('SELECT lower(email::text) e FROM contacts WHERE organization_id=$1 AND email = ANY($2) AND archived_at IS NULL UNION SELECT lower(email::text) FROM leads WHERE organization_id=$1 AND email = ANY($2)', [a.orgId, emails])).rows.map((r) => r.e));
  const rows = result.valid.map((v) => ({ ...v, duplicate_of_existing: !!v.email && known.has(String(v.email)) }));
  const imp = await tx(async (c) => {
    const i = (await c.query('INSERT INTO imports(organization_id,created_by,filename,file_sha256,summary) VALUES ($1,$2,$3,$4,$5) RETURNING id', [a.orgId, a.id, b.filename, sha, JSON.stringify(result.summary)])).rows[0];
    for (const r of rows) await c.query('INSERT INTO import_rows(import_id,line,data) VALUES ($1,$2,$3)', [i.id, r.line, JSON.stringify(r)]);
    for (const e of result.errors) await c.query('INSERT INTO import_errors(import_id,line,field,message) VALUES ($1,$2,$3,$4)', [i.id, e.line, e.field, e.message]);
    return i;
  });
  res.status(201).json({ data: { id: imp.id, summary: result.summary, errors: result.errors, duplicates_in_file: result.duplicates_in_file, rows: rows.map((r) => ({ line: r.line, first_name: r.first_name, last_name: r.last_name, email: r.email, score: r.score, duplicate_of_existing: r.duplicate_of_existing })) } });
}));

importsRouter.post('/:id/commit', wrap(async (req, res) => {
  const a = req.actor;
  const out = await tx(async (c) => {
    const imp = (await c.query('SELECT * FROM imports WHERE id=$1 AND organization_id=$2 AND created_by=$3 FOR UPDATE', [req.params.id, a.orgId, a.id])).rows[0];
    if (!imp) throw notFound('Import');
    if (imp.status === 'committed') throw conflict('already_committed', 'This import was already committed');
    const rows = (await c.query('SELECT line, data FROM import_rows WHERE import_id=$1 ORDER BY line', [imp.id])).rows;
    let created = 0, skipped = 0;
    for (const r of rows) {
      const d = r.data as Record<string, string | number | boolean | null>;
      if (d.duplicate_of_existing) { skipped++; await c.query(`UPDATE import_rows SET outcome='skipped_duplicate' WHERE import_id=$1 AND line=$2`, [imp.id, r.line]); continue; }
      const lead = (await c.query('INSERT INTO leads(organization_id,owner_id,first_name,last_name,email,phone,company_name,source,score) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id', [a.orgId, a.id, d.first_name, d.last_name, d.email, d.phone, d.company, d.source ?? 'import', d.score ?? 0])).rows[0];
      await c.query(`UPDATE import_rows SET outcome='created', lead_id=$3 WHERE import_id=$1 AND line=$2`, [imp.id, r.line, lead.id]);
      created++;
    }
    // unique partial index (org, file hash) WHERE committed blocks a re-upload of the same file
    await c.query(`UPDATE imports SET status='committed', committed_at=now() WHERE id=$1`, [imp.id]).catch((e) => { if (e.code === '23505') throw conflict('duplicate_file', 'An identical file was already imported'); throw e; });
    await audit(c, a, 'import', imp.id, 'commit', { created, skipped }, req.id);
    return { created, skipped_duplicates: skipped };
  });
  res.json({ data: out });
}));

importsRouter.get('/:id', wrap(async (req, res) => {
  const i = (await pool.query('SELECT id, filename, status, summary, committed_at FROM imports WHERE id=$1 AND organization_id=$2 AND created_by=$3', [req.params.id, req.actor.orgId, req.actor.id])).rows[0];
  if (!i) throw notFound('Import');
  res.json({ data: i });
}));

export { HttpError, normDomain };
