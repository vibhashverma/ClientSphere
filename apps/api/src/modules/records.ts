import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, tx, type Db } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound, HttpError } from '../http/errors.js';
import { Params, TABLE, visible, reassignRule, WRITE_ROLES, type Actor, type Entity } from '../policies/visibility.js';
import { hiddenFields, sensitiveShown, strip, SENSITIVE } from '../policies/fields.js';

type Handler = (req: Request, res: Response) => Promise<unknown>;
export const wrap = (fn: Handler): RequestHandler => (req, res, next) => { fn(req, res).catch(next); };

// ---------- normalization (deterministic; mirrors the Python lead-processing rules) ----------
export const normEmail = (v: string) => v.trim().toLowerCase();
export const normPhone = (v: string) => { const t = v.trim(); const d = t.replace(/[^\d]/g, ''); return d ? (t.startsWith('+') ? '+' + d : d) : ''; };
export const normDomain = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');

const optStr = (max = 200) => z.string().trim().max(max).nullish().transform((v) => (v === '' ? null : v ?? null));
const email = z.string().trim().max(254).email().transform(normEmail);
const phone = z.string().trim().max(40).regex(/^[+\d\s().-]{5,40}$/, 'Invalid phone').transform(normPhone);
const uuid = z.string().uuid();
const money = z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Amount must be a non-negative decimal with at most 2 places'));

interface EntityDef {
  entity: Entity;
  create: z.ZodObject<z.ZodRawShape>;
  update: z.ZodObject<z.ZodRawShape>;
  searchCols: string[];
  filters: string[];
  sortable: string[];
  archivable: boolean;
}

const contactShape = {
  first_name: z.string().trim().min(1).max(100), last_name: z.string().trim().min(1).max(100),
  email: email.nullish(), phone: phone.nullish(), personal_phone: phone.nullish(), title: optStr(120), owner_id: uuid.optional(),
};
const companyShape = {
  name: z.string().trim().min(1).max(300), domain: z.string().trim().max(253).transform(normDomain).nullish(),
  industry: optStr(100), annual_revenue: money.nullish(), owner_id: uuid.optional(),
};
const leadShape = {
  first_name: z.string().trim().min(1).max(100), last_name: z.string().trim().min(1).max(100),
  email: email.nullish(), phone: phone.nullish(), company_name: optStr(300), source: z.string().trim().min(1).max(60).default('manual'),
  status: z.enum(['new', 'working', 'qualified', 'disqualified']).optional(), owner_id: uuid.optional(),
};
const oppShape = {
  name: z.string().trim().min(1).max(300), pipeline_id: uuid, stage_id: uuid.optional(), amount: money.optional(),
  expected_close_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), contact_id: uuid.nullish(), company_id: uuid.nullish(), owner_id: uuid.optional(),
};
const upd = <T extends z.ZodRawShape>(s: T) => z.object(s).partial().strict();

export const DEFS: Record<Entity, EntityDef> = {
  contact: { entity: 'contact', create: z.object(contactShape).strict(), update: upd(contactShape), searchCols: ['first_name', 'last_name', 'email'], filters: ['owner_id'], sortable: ['created_at', 'last_name', 'updated_at'], archivable: true },
  company: { entity: 'company', create: z.object(companyShape).strict(), update: upd(companyShape), searchCols: ['name', 'domain'], filters: ['owner_id', 'industry'], sortable: ['created_at', 'name', 'updated_at'], archivable: true },
  lead: { entity: 'lead', create: z.object(leadShape).strict(), update: upd(leadShape), searchCols: ['first_name', 'last_name', 'email', 'company_name'], filters: ['owner_id', 'status', 'source'], sortable: ['created_at', 'score', 'last_name', 'updated_at'], archivable: false },
  opportunity: { entity: 'opportunity', create: z.object(oppShape).strict(), update: upd({ ...oppShape, pipeline_id: uuid }).omit({ pipeline_id: true, stage_id: true }), searchCols: ['name'], filters: ['owner_id', 'pipeline_id', 'stage_id'], sortable: ['created_at', 'amount', 'expected_close_date', 'updated_at'], archivable: false },
};

// ---------- shared helpers ----------
export async function audit(c: Db, a: Actor, entity: string, recordId: string | null, action: string, changes: unknown, reqId: string) {
  await c.query('INSERT INTO audit_logs(organization_id, actor_id, entity, record_id, action, changes, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [a.orgId, a.id, entity, recordId, action, changes ? JSON.stringify(changes) : null, reqId]);
}

export async function logSensitive(c: Db, a: Actor, entity: Entity, recordId: string | null, hidden: Set<string>, channel: string, reqId: string, rowCount = 1) {
  const fields = sensitiveShown(entity, hidden);
  if (!fields.length || rowCount === 0) return;
  await c.query('INSERT INTO sensitive_access_logs(organization_id, actor_id, entity, record_id, fields, channel, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [a.orgId, a.id, entity, recordId, fields, channel, reqId]);
}

export function assertWriteRole(a: Actor, entity: Entity) {
  if (!WRITE_ROLES[entity].includes(a.role)) throw forbidden('Your role cannot modify this record type');
}

async function assertOwner(c: Db, a: Actor, ownerId: string) {
  const rule = reassignRule(a);
  if (rule === 'self' && ownerId !== a.id) throw forbidden('You can only assign records to yourself');
  if (rule === 'scope') {
    const r = await c.query('SELECT 1 FROM cs_scope_users($1) u WHERE u = $2', [a.id, ownerId]);
    if (!r.rowCount) throw forbidden('Owner is outside your team scope');
  }
  const u = await c.query('SELECT 1 FROM users WHERE id=$1 AND organization_id=$2 AND is_active', [ownerId, a.orgId]);
  if (!u.rowCount) throw badRequest('Unknown owner');
}

async function assertRefVisible(c: Db, a: Actor, entity: Entity, id: string | null | undefined) {
  if (!id) return;
  const p = new Params();
  const w = visible(a, entity, 't', p);
  const r = await c.query(`SELECT 1 FROM ${TABLE[entity]} t WHERE t.id = ${p.add(id)} AND ${w}`, p.values);
  if (!r.rowCount) throw badRequest(`Referenced ${entity} not found`);
}

export function mapDbError(e: unknown): never {
  const err = e as { code?: string; constraint?: string };
  if (err.code === '23505') {
    if (err.constraint === 'contacts_email_uq') throw conflict('duplicate_contact', 'A contact with this email already exists');
    if (err.constraint === 'companies_domain_uq') throw conflict('duplicate_company', 'A company with this domain already exists');
    throw conflict('duplicate', 'Record already exists');
  }
  if (err.code === '23503') throw badRequest('Referenced record does not exist');
  if (err.code === '23514') throw badRequest('Value violates a data rule');
  throw e;
}

function escapeLike(s: string) { return s.replace(/[\\%_]/g, (m) => '\\' + m); }

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(), sort: z.string().optional(), order: z.enum(['asc', 'desc']).default('desc'),
  include_archived: z.enum(['true', 'false']).default('false'),
}).passthrough();

export async function listRecords(a: Actor, def: EntityDef, query: Record<string, unknown>, reqId: string, channel = 'list') {
  const qs = listQuery.parse(query);
  const p = new Params();
  const where = [visible(a, def.entity, 't', p)];
  if (def.archivable && qs.include_archived !== 'true') where.push('t.archived_at IS NULL AND t.merged_into IS NULL');
  if (qs.q) { const like = p.add(`%${escapeLike(qs.q)}%`); where.push(`(${def.searchCols.map((c) => `t.${c}::text ILIKE ${like}`).join(' OR ')})`); }
  for (const f of def.filters) { const v = query[f]; if (typeof v === 'string' && v) where.push(`t.${f} = ${p.add(v)}`); }
  const sort = qs.sort && def.sortable.includes(qs.sort) ? qs.sort : 'created_at';
  const W = where.join(' AND ');
  const total = Number((await pool.query(`SELECT count(*) FROM ${TABLE[def.entity]} t WHERE ${W}`, p.values)).rows[0].count);
  const rows = (await pool.query(`SELECT t.* FROM ${TABLE[def.entity]} t WHERE ${W} ORDER BY t.${sort} ${qs.order === 'asc' ? 'ASC' : 'DESC'}, t.id LIMIT ${qs.page_size} OFFSET ${(qs.page - 1) * qs.page_size}`, p.values)).rows;
  const hidden = await hiddenFields(pool, a, def.entity);
  await logSensitive(pool, a, def.entity, null, hidden, channel, reqId, rows.length);
  return { data: rows.map((r) => strip(r, hidden)), meta: { page: qs.page, page_size: qs.page_size, total } };
}

export async function getRecord(db: Db, a: Actor, entity: Entity, id: string, opts: { write?: boolean; lock?: boolean } = {}) {
  const p = new Params();
  const w = visible(a, entity, 't', p, { write: opts.write });
  const r = await db.query(`SELECT t.* FROM ${TABLE[entity]} t WHERE t.id = ${p.add(id)} AND ${w} ${opts.lock ? 'FOR UPDATE OF t' : ''}`, p.values);
  if (!r.rowCount) throw notFound();
  return r.rows[0] as Record<string, unknown>;
}

function diff(before: Record<string, unknown>, patch: Record<string, unknown>, entity: Entity) {
  const sens = new Set(SENSITIVE[entity] ?? []);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (String(before[k] ?? null) !== String(v ?? null)) out[k] = sens.has(k) ? '[redacted]' : [before[k] ?? null, v ?? null];
  return out;
}

export function recordRouter(entity: Entity) {
  const def = DEFS[entity];
  const r = Router();

  r.get('/', wrap(async (req, res) => { res.json(await listRecords(req.actor, def, req.query as Record<string, unknown>, req.id)); }));

  r.get('/:id', wrap(async (req, res) => {
    const row = await getRecord(pool, req.actor, entity, String(req.params.id));
    const hidden = await hiddenFields(pool, req.actor, entity);
    await logSensitive(pool, req.actor, entity, row.id as string, hidden, 'detail', req.id);
    res.json({ data: strip(row, hidden) });
  }));

  r.post('/', wrap(async (req, res) => {
    const a = req.actor; assertWriteRole(a, entity);
    const body = def.create.parse(req.body) as Record<string, unknown>;
    const hidden = await hiddenFields(pool, a, entity);
    for (const f of Object.keys(body)) if (hidden.has(f)) throw forbidden(`You cannot set ${f}`);
    const row = await tx(async (c) => {
      const owner = (body.owner_id as string | undefined) ?? a.id;
      await assertOwner(c, a, owner);
      if (entity === 'opportunity') {
        await assertRefVisible(c, a, 'contact', body.contact_id as string); await assertRefVisible(c, a, 'company', body.company_id as string);
        const st = await c.query(`SELECT s.id FROM pipeline_stages s WHERE s.pipeline_id=$1 AND s.organization_id=$2 AND ($3::uuid IS NULL OR s.id=$3) ORDER BY s.position LIMIT 1`, [body.pipeline_id, a.orgId, body.stage_id ?? null]);
        if (!st.rowCount) throw badRequest('Unknown pipeline or stage');
        body.stage_id = st.rows[0].id;
      }
      const cols = Object.keys(body).filter((k) => k !== 'owner_id');
      const vals = cols.map((k) => body[k] ?? null);
      const ins = await c.query(
        `INSERT INTO ${TABLE[entity]} (organization_id, owner_id${cols.map((k) => ', ' + k).join('')}) VALUES ($1,$2${cols.map((_, i) => `,$${i + 3}`).join('')}) RETURNING *`,
        [a.orgId, owner, ...vals]).catch(mapDbError);
      const rec = ins.rows[0];
      if (entity === 'opportunity') await c.query('INSERT INTO opportunity_stage_history(organization_id, opportunity_id, from_stage_id, to_stage_id, changed_by) VALUES ($1,$2,NULL,$3,$4)', [a.orgId, rec.id, rec.stage_id, a.id]);
      await audit(c, a, entity, rec.id, 'create', null, req.id);
      return rec;
    });
    res.status(201).json({ data: strip(row, hidden) });
  }));

  r.patch('/:id', wrap(async (req, res) => {
    const a = req.actor; assertWriteRole(a, entity);
    const ifMatch = req.header('if-match');
    const raw = { ...(req.body ?? {}) } as Record<string, unknown>;
    const version = Number(raw.version ?? ifMatch?.replace(/"/g, ''));
    delete raw.version;
    if (!Number.isInteger(version)) throw new HttpError(428, 'version_required', 'Send the current record version (body.version or If-Match)');
    const patch = def.update.parse(raw) as Record<string, unknown>;
    if (!Object.keys(patch).length) throw badRequest('No fields to update');
    const hidden = await hiddenFields(pool, a, entity);
    for (const f of Object.keys(patch)) if (hidden.has(f)) throw forbidden(`You cannot modify ${f}`);
    const row = await tx(async (c) => {
      const before = await getRecord(c, a, entity, String(req.params.id), { write: true, lock: true });
      if (before.version !== version) throw conflict('version_conflict', 'Record was changed by someone else. Reload and retry.');
      if (patch.owner_id) await assertOwner(c, a, patch.owner_id as string);
      if (entity === 'opportunity') { await assertRefVisible(c, a, 'contact', patch.contact_id as string); await assertRefVisible(c, a, 'company', patch.company_id as string); }
      const cols = Object.keys(patch);
      const upd = await c.query(`UPDATE ${TABLE[entity]} SET ${cols.map((k, i) => `${k}=$${i + 3}`).join(',')}, version=version+1, updated_at=now() WHERE id=$1 AND organization_id=$2 RETURNING *`,
        [before.id, a.orgId, ...cols.map((k) => patch[k] ?? null)]).catch(mapDbError);
      await audit(c, a, entity, before.id as string, 'update', diff(before, patch, entity), req.id);
      return upd.rows[0];
    });
    res.json({ data: strip(row, hidden) });
  }));

  r.delete('/:id', wrap(async (req, res) => {
    const a = req.actor; assertWriteRole(a, entity);
    await tx(async (c) => {
      const rec = await getRecord(c, a, entity, String(req.params.id), { write: true, lock: true });
      if (def.archivable) {
        await c.query(`UPDATE ${TABLE[entity]} SET archived_at=now(), version=version+1, updated_at=now() WHERE id=$1`, [rec.id]);
      } else {
        if (entity === 'lead' && rec.status === 'converted') throw conflict('already_converted', 'Converted leads cannot be deleted');
        await c.query('DELETE FROM activities WHERE organization_id=$1 AND related_type=$2 AND related_id=$3', [a.orgId, entity, rec.id]);
        await c.query('DELETE FROM record_shares WHERE organization_id=$1 AND entity=$2 AND record_id=$3', [a.orgId, entity, rec.id]);
        if (entity === 'opportunity') await c.query('DELETE FROM opportunity_stage_history WHERE opportunity_id=$1', [rec.id]);
        await c.query(`DELETE FROM ${TABLE[entity]} WHERE id=$1`, [rec.id]).catch(mapDbError);
      }
      await audit(c, a, entity, rec.id as string, def.archivable ? 'archive' : 'delete', null, req.id);
    });
    res.status(204).end();
  }));

  return r;
}

export type { PoolClient };
