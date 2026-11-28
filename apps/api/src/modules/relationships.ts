import { Router } from 'express';
import crypto from 'node:crypto';
import { emitEvent } from './automation.js';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { conflict, forbidden, notFound, badRequest, HttpError } from '../http/errors.js';
import { Params, visible } from '../policies/visibility.js';
import { hiddenFields, strip } from '../policies/fields.js';
import { assertWriteRole, audit, getRecord, logSensitive, mapDbError, wrap } from './records.js';

const linkBody = z.object({
  company_id: z.string().uuid(), role_title: z.string().trim().max(120).nullish(), is_primary: z.boolean().default(false),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
}).strict();

/** /contacts/:id/companies — many-to-many contact <-> company links. */
export const contactCompanies = Router({ mergeParams: true });

contactCompanies.get('/', wrap(async (req, res) => {
  const a = req.actor;
  await getRecord(pool, a, 'contact', String(req.params.id));
  const p = new Params();
  const w = visible(a, 'company', 'co', p);
  const r = await pool.query(
    `SELECT co.*, cc.role_title, cc.is_primary, cc.start_date, cc.end_date FROM contact_companies cc JOIN companies co ON co.id=cc.company_id
     WHERE cc.contact_id=${p.add(req.params.id)} AND co.archived_at IS NULL AND ${w} ORDER BY cc.is_primary DESC, co.name`, p.values);
  res.json({ data: r.rows });
}));

contactCompanies.post('/', wrap(async (req, res) => {
  const a = req.actor; assertWriteRole(a, 'contact');
  const b = linkBody.parse(req.body);
  if (b.start_date && b.end_date && b.end_date < b.start_date) throw badRequest('end_date must not precede start_date');
  const link = await tx(async (c) => {
    // Locking the contact row serialises concurrent link/primary changes for this contact.
    const contact = await getRecord(c, a, 'contact', String(req.params.id), { write: true, lock: true });
    await getRecord(c, a, 'company', b.company_id).catch(() => { throw badRequest('Company not found'); });
    if (b.is_primary) await c.query('UPDATE contact_companies SET is_primary=false WHERE contact_id=$1 AND is_primary', [contact.id]);
    const r = await c.query(
      `INSERT INTO contact_companies(organization_id, contact_id, company_id, role_title, is_primary, start_date, end_date) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (contact_id, company_id) DO UPDATE SET role_title=EXCLUDED.role_title, is_primary=EXCLUDED.is_primary, start_date=EXCLUDED.start_date, end_date=EXCLUDED.end_date RETURNING *`,
      [a.orgId, contact.id, b.company_id, b.role_title ?? null, b.is_primary, b.start_date ?? null, b.end_date ?? null]).catch(mapDbError);
    await audit(c, a, 'contact', contact.id as string, 'link_company', { company_id: b.company_id, is_primary: b.is_primary }, req.id);
    return r.rows[0];
  });
  res.status(201).json({ data: link });
}));

contactCompanies.delete('/:companyId', wrap(async (req, res) => {
  const a = req.actor; assertWriteRole(a, 'contact');
  await tx(async (c) => {
    const contact = await getRecord(c, a, 'contact', String(req.params.id), { write: true, lock: true });
    const r = await c.query('DELETE FROM contact_companies WHERE contact_id=$1 AND company_id=$2', [contact.id, req.params.companyId]);
    if (!r.rowCount) throw notFound('Link');
    await audit(c, a, 'contact', contact.id as string, 'unlink_company', { company_id: req.params.companyId }, req.id);
  });
  res.status(204).end();
}));

/** /companies/:id/contacts */
export const companyContacts = Router({ mergeParams: true });
companyContacts.get('/', wrap(async (req, res) => {
  const a = req.actor;
  await getRecord(pool, a, 'company', String(req.params.id));
  const p = new Params();
  const w = visible(a, 'contact', 'c', p);
  const r = await pool.query(
    `SELECT c.*, cc.role_title, cc.is_primary FROM contact_companies cc JOIN contacts c ON c.id=cc.contact_id
     WHERE cc.company_id=${p.add(req.params.id)} AND c.archived_at IS NULL AND c.merged_into IS NULL AND ${w} ORDER BY c.last_name`, p.values);
  const hidden = await hiddenFields(pool, a, 'contact');
  await logSensitive(pool, a, 'contact', null, hidden, 'list', req.id, r.rowCount ?? 0);
  res.json({ data: r.rows.map((x) => strip(x, hidden)) });
}));

/** /opportunities/:id/team and /transition */
export const oppExtras = Router({ mergeParams: true });

oppExtras.get('/team', wrap(async (req, res) => {
  await getRecord(pool, req.actor, 'opportunity', String(req.params.id));
  const r = await pool.query(`SELECT m.user_id, u.full_name, m.team_role, m.split_percent, m.added_at FROM opportunity_team_members m JOIN users u ON u.id=m.user_id WHERE m.opportunity_id=$1 ORDER BY m.added_at`, [req.params.id]);
  res.json({ data: r.rows });
}));

async function assertCanManageTeam(c: Parameters<typeof getRecord>[0], a: import('../policies/visibility.js').Actor, oppId: string) {
  const opp = await getRecord(c, a, 'opportunity', oppId, { write: true, lock: true });
  if (a.role !== 'admin') {
    const ok = await c.query('SELECT 1 FROM cs_scope_users($1) u WHERE u = $2', [a.id, opp.owner_id]);
    if (!ok.rowCount || (a.role !== 'sales_manager' && opp.owner_id !== a.id)) throw forbidden('Only the owner, their manager or an admin can manage the opportunity team');
  }
  return opp;
}

oppExtras.post('/team', wrap(async (req, res) => {
  const a = req.actor;
  const b = z.object({ user_id: z.string().uuid(), team_role: z.string().trim().min(1).max(40).default('collaborator'), split_percent: z.number().min(0).max(100).nullish() }).strict().parse(req.body);
  const row = await tx(async (c) => {
    const opp = await assertCanManageTeam(c, a, String(req.params.id));
    if (b.user_id === opp.owner_id) throw conflict('already_owner', 'The owner is already on the opportunity');
    const u = await c.query('SELECT 1 FROM users WHERE id=$1 AND organization_id=$2 AND is_active', [b.user_id, a.orgId]);
    if (!u.rowCount) throw badRequest('Unknown user');
    const r = await c.query('INSERT INTO opportunity_team_members(organization_id, opportunity_id, user_id, team_role, split_percent) VALUES ($1,$2,$3,$4,$5) RETURNING *', [a.orgId, opp.id, b.user_id, b.team_role, b.split_percent ?? null]).catch(mapDbError);
    await audit(c, a, 'opportunity', opp.id as string, 'team_add', { user_id: b.user_id }, req.id);
    return r.rows[0];
  });
  res.status(201).json({ data: row });
}));

oppExtras.delete('/team/:userId', wrap(async (req, res) => {
  const a = req.actor;
  await tx(async (c) => {
    const opp = await assertCanManageTeam(c, a, String(req.params.id));
    const r = await c.query('DELETE FROM opportunity_team_members WHERE opportunity_id=$1 AND user_id=$2', [opp.id, req.params.userId]);
    if (!r.rowCount) throw notFound('Team member');
    await audit(c, a, 'opportunity', opp.id as string, 'team_remove', { user_id: req.params.userId }, req.id);
  });
  res.status(204).end();
}));

oppExtras.post('/transition', wrap(async (req, res) => {
  const a = req.actor;
  const b = z.object({ to_stage_id: z.string().uuid(), version: z.number().int() }).strict().parse(req.body);
  const row = await tx(async (c) => {
    const opp = await getRecord(c, a, 'opportunity', String(req.params.id), { write: true, lock: true });
    if (opp.version !== b.version) throw conflict('version_conflict', 'Opportunity was changed by someone else. Reload and retry.');
    const ok = await c.query('SELECT 1 FROM stage_transitions WHERE pipeline_id=$1 AND from_stage_id=$2 AND to_stage_id=$3', [opp.pipeline_id, opp.stage_id, b.to_stage_id]);
    if (!ok.rowCount) throw new HttpError(422, 'invalid_transition', 'This stage change is not allowed by the pipeline');
    const u = await c.query('UPDATE opportunities SET stage_id=$2, version=version+1, updated_at=now() WHERE id=$1 RETURNING *', [opp.id, b.to_stage_id]);
    await c.query('INSERT INTO opportunity_stage_history(organization_id, opportunity_id, from_stage_id, to_stage_id, changed_by) VALUES ($1,$2,$3,$4,$5)', [a.orgId, opp.id, opp.stage_id, b.to_stage_id, a.id]);
    await audit(c, a, 'opportunity', opp.id as string, 'stage_change', { from: opp.stage_id, to: b.to_stage_id }, req.id);
    await emitEvent(c, a.orgId, 'opportunity.stage_changed', 'opportunity', opp.id as string, crypto.randomUUID(), 0);
    return u.rows[0];
  });
  const hidden = await hiddenFields(pool, a, 'opportunity');
  res.json({ data: strip(row, hidden) });
}));

oppExtras.get('/history', wrap(async (req, res) => {
  await getRecord(pool, req.actor, 'opportunity', String(req.params.id));
  const r = await pool.query(`SELECT h.*, f.name AS from_stage, t.name AS to_stage, u.full_name AS changed_by_name FROM opportunity_stage_history h LEFT JOIN pipeline_stages f ON f.id=h.from_stage_id JOIN pipeline_stages t ON t.id=h.to_stage_id JOIN users u ON u.id=h.changed_by WHERE h.opportunity_id=$1 ORDER BY h.changed_at, h.id`, [req.params.id]);
  res.json({ data: r.rows });
}));
