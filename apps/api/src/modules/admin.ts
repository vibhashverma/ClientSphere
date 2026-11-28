import { Router } from 'express';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { badRequest, notFound } from '../http/errors.js';
import { requireRole } from '../http/middleware.js';
import { getRecord, audit, wrap, mapDbError } from './records.js';
import type { Entity } from '../policies/visibility.js';

export const adminRouter = Router();
const page = z.object({ page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(200).default(50) });

adminRouter.get('/audit-logs', requireRole('admin'), wrap(async (req, res) => {
  const q = page.extend({ entity: z.string().optional(), record_id: z.string().uuid().optional() }).parse(req.query);
  const r = await pool.query(`SELECT * FROM audit_logs WHERE organization_id=$1 AND ($2::text IS NULL OR entity=$2) AND ($3::uuid IS NULL OR record_id=$3) ORDER BY id DESC LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`, [req.actor.orgId, q.entity ?? null, q.record_id ?? null]);
  res.json({ data: r.rows });
}));

adminRouter.get('/sensitive-access-logs', requireRole('admin'), wrap(async (req, res) => {
  const q = page.parse(req.query);
  const r = await pool.query(`SELECT l.*, u.full_name AS actor_name FROM sensitive_access_logs l JOIN users u ON u.id=l.actor_id WHERE l.organization_id=$1 ORDER BY l.id DESC LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`, [req.actor.orgId]);
  res.json({ data: r.rows });
}));

adminRouter.get('/users', requireRole('admin', 'sales_manager'), wrap(async (req, res) => {
  const r = await pool.query('SELECT id, email, full_name, role, is_active FROM users WHERE organization_id=$1 ORDER BY full_name', [req.actor.orgId]);
  res.json({ data: r.rows });
}));

// ----- field restrictions -----
const frBody = z.object({ entity: z.enum(['lead', 'contact', 'company', 'opportunity']), field: z.string().regex(/^[a-z_]{1,40}$/), hidden_for_role: z.enum(['sales_rep', 'sales_manager', 'marketing', 'support']) }).strict();
adminRouter.get('/field-restrictions', requireRole('admin'), wrap(async (req, res) => {
  res.json({ data: (await pool.query('SELECT entity, field, hidden_for_role FROM field_restrictions WHERE organization_id=$1 ORDER BY entity, field', [req.actor.orgId])).rows });
}));
adminRouter.post('/field-restrictions', requireRole('admin'), wrap(async (req, res) => {
  const b = frBody.parse(req.body);
  await tx(async (c) => {
    await c.query('INSERT INTO field_restrictions(organization_id, entity, field, hidden_for_role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [req.actor.orgId, b.entity, b.field, b.hidden_for_role]);
    await audit(c, req.actor, 'field_restriction', null, 'create', b, req.id);
  });
  res.status(201).json({ data: b });
}));
adminRouter.delete('/field-restrictions', requireRole('admin'), wrap(async (req, res) => {
  const b = frBody.parse(req.body);
  await tx(async (c) => {
    await c.query('DELETE FROM field_restrictions WHERE organization_id=$1 AND entity=$2 AND field=$3 AND hidden_for_role=$4', [req.actor.orgId, b.entity, b.field, b.hidden_for_role]);
    await audit(c, req.actor, 'field_restriction', null, 'delete', b, req.id);
  });
  res.status(204).end();
}));

// ----- record sharing (admin, or a manager sharing records in their scope) -----
const shareBody = z.object({
  entity: z.enum(['lead', 'contact', 'company', 'opportunity']), record_id: z.string().uuid(),
  user_id: z.string().uuid().optional(), team_id: z.string().uuid().optional(), access: z.enum(['read', 'write']).default('read'),
}).strict().refine((v) => !!v.user_id !== !!v.team_id, 'Provide exactly one of user_id or team_id');

adminRouter.post('/shares', requireRole('admin', 'sales_manager'), wrap(async (req, res) => {
  const a = req.actor; const b = shareBody.parse(req.body);
  const row = await tx(async (c) => {
    await getRecord(c, a, b.entity as Entity, b.record_id, { write: true });
    const target = b.user_id
      ? await c.query('SELECT 1 FROM users WHERE id=$1 AND organization_id=$2 AND is_active', [b.user_id, a.orgId])
      : await c.query('SELECT 1 FROM teams WHERE id=$1 AND organization_id=$2', [b.team_id, a.orgId]);
    if (!target.rowCount) throw badRequest('Unknown share target');
    const r = await c.query('INSERT INTO record_shares(organization_id, entity, record_id, shared_with_user_id, shared_with_team_id, access, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
      [a.orgId, b.entity, b.record_id, b.user_id ?? null, b.team_id ?? null, b.access, a.id]).catch(mapDbError);
    await audit(c, a, b.entity, b.record_id, 'share_add', { user_id: b.user_id, team_id: b.team_id, access: b.access }, req.id);
    return r.rows[0];
  });
  res.status(201).json({ data: row });
}));

adminRouter.delete('/shares/:id', requireRole('admin', 'sales_manager'), wrap(async (req, res) => {
  const a = req.actor;
  await tx(async (c) => {
    const s = (await c.query('SELECT * FROM record_shares WHERE id=$1 AND organization_id=$2', [req.params.id, a.orgId])).rows[0];
    if (!s) throw notFound('Share');
    await getRecord(c, a, s.entity, s.record_id, { write: true });
    await c.query('DELETE FROM record_shares WHERE id=$1', [s.id]);
    await audit(c, a, s.entity, s.record_id, 'share_remove', { share_id: s.id }, req.id);
  });
  res.status(204).end();
}));
