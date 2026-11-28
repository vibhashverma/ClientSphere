import { Router } from 'express';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { forbidden, notFound } from '../http/errors.js';
import { Params, type Entity } from '../policies/visibility.js';
import { audit, getRecord, wrap } from './records.js';

const createBody = z.object({
  type: z.enum(['task', 'call', 'email', 'meeting', 'note']), subject: z.string().trim().min(1).max(300), body: z.string().max(10_000).nullish(),
  due_at: z.string().datetime().nullish(), related_type: z.enum(['lead', 'contact', 'company', 'opportunity']), related_id: z.string().uuid(),
}).strict();

export const activitiesRouter = Router();

// Timeline: only for a parent record the caller can see (read path uses the same visibility rules).
activitiesRouter.get('/', wrap(async (req, res) => {
  const q = z.object({ related_type: z.enum(['lead', 'contact', 'company', 'opportunity']), related_id: z.string().uuid(), page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
  await getRecord(pool, req.actor, q.related_type as Entity, q.related_id);
  const p = new Params();
  const base = `a.organization_id=${p.add(req.actor.orgId)} AND a.related_type=${p.add(q.related_type)} AND a.related_id=${p.add(q.related_id)}`;
  const total = Number((await pool.query(`SELECT count(*) FROM activities a WHERE ${base}`, p.values)).rows[0].count);
  const rows = (await pool.query(`SELECT a.*, u.full_name AS owner_name FROM activities a JOIN users u ON u.id=a.owner_id WHERE ${base} ORDER BY a.created_at DESC, a.id LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`, p.values)).rows;
  res.json({ data: rows, meta: { page: q.page, page_size: q.page_size, total } });
}));

activitiesRouter.get('/mine', wrap(async (req, res) => {
  const r = await pool.query(`SELECT * FROM activities WHERE organization_id=$1 AND owner_id=$2 AND completed_at IS NULL AND type='task' ORDER BY due_at NULLS LAST LIMIT 100`, [req.actor.orgId, req.actor.id]);
  res.json({ data: r.rows });
}));

activitiesRouter.post('/', wrap(async (req, res) => {
  const a = req.actor;
  const b = createBody.parse(req.body);
  // Logging an activity needs read access to the parent (support users may log on contacts they can see).
  const row = await tx(async (c) => {
    const parent = await getRecord(c, a, b.related_type as Entity, b.related_id);
    const r = await c.query('INSERT INTO activities(organization_id, type, subject, body, owner_id, due_at, related_type, related_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
      [a.orgId, b.type, b.subject, b.body ?? null, a.id, b.due_at ?? null, b.related_type, parent.id]);
    await audit(c, a, 'activity', r.rows[0].id, 'create', { type: b.type, related_type: b.related_type }, req.id);
    return r.rows[0];
  });
  res.status(201).json({ data: row });
}));

activitiesRouter.post('/:id/complete', wrap(async (req, res) => {
  const a = req.actor;
  const r = await pool.query('SELECT * FROM activities WHERE id=$1 AND organization_id=$2', [req.params.id, a.orgId]);
  const act = r.rows[0];
  if (!act) throw notFound();
  if (act.owner_id !== a.id && a.role !== 'admin') {
    const s = await pool.query('SELECT 1 FROM cs_scope_users($1) u WHERE u=$2', [a.id, act.owner_id]);
    if (a.role !== 'sales_manager' || !s.rowCount) throw forbidden('Only the task owner or their manager can complete it');
  }
  const u = await pool.query('UPDATE activities SET completed_at = COALESCE(completed_at, now()) WHERE id=$1 RETURNING *', [act.id]);
  res.json({ data: u.rows[0] });
}));
