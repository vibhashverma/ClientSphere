import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool, tx, type Db } from '../db/pool.js';
import { notFound } from '../http/errors.js';
import { requireRole } from '../http/middleware.js';
import { audit, mapDbError, wrap } from './common.js';

/*
 * Automation engine. Design (see docs/architecture):
 *  - Transactional outbox: executions are inserted in the SAME transaction as the change that triggers them.
 *  - UNIQUE(rule_id, event_id) = duplicate-event guard.
 *  - Each action step's effect and its "done" marker are committed together, so a retry resumes after the last completed step.
 *  - Loop guards: depth <= rule.max_depth, a rule may not appear twice in a causal chain, and max 20 executions/record/minute.
 *  - Queue = Postgres rows claimed with FOR UPDATE SKIP LOCKED (not BullMQ; documented trade-off in DECISIONS.md).
 */
export type EventName = 'lead.created' | 'lead.updated' | 'opportunity.created' | 'opportunity.stage_changed' | 'contact.created';
const MAX_ATTEMPTS = 5;
const PER_RECORD_PER_MINUTE = 20;
const backoffSeconds = (attempt: number) => Number(process.env.AUTOMATION_BACKOFF_BASE_S ?? 30) * 2 ** (attempt - 1);

export async function emitEvent(c: Db, orgId: string, event: EventName, entity: string, recordId: string, eventId: string, depth: number, ctx: { chain?: string[] } = {}) {
  const rules = (await c.query('SELECT id, max_depth FROM automation_rules WHERE organization_id=$1 AND trigger_event=$2 AND is_active', [orgId, event])).rows;
  const chain = ctx.chain ?? [];
  for (const r of rules) {
    let state: 'pending' | 'skipped_loop' = 'pending'; let why: string | null = null;
    if (depth > r.max_depth) { state = 'skipped_loop'; why = `depth ${depth} exceeds max_depth ${r.max_depth}`; }
    else if (chain.includes(r.id)) { state = 'skipped_loop'; why = 'rule already present in causal chain (cycle)'; }
    else {
      const recent = await c.query(`SELECT count(*)::int n FROM automation_executions WHERE organization_id=$1 AND record_id=$2 AND created_at > now() - interval '1 minute'`, [orgId, recordId]);
      if (recent.rows[0].n >= PER_RECORD_PER_MINUTE) { state = 'skipped_loop'; why = 'per-record rate limit'; }
    }
    await c.query(
      `INSERT INTO automation_executions(organization_id, rule_id, event_id, entity, record_id, depth, state, last_error, payload, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::exec_state,$8,$9, CASE WHEN $7::text = 'skipped_loop' THEN now() END) ON CONFLICT (rule_id, event_id) DO NOTHING`,
      [orgId, r.id, eventId, entity, recordId, depth, state, why, JSON.stringify({ chain: [...chain, r.id] })]);
  }
}

const TABLE: Record<string, string> = { lead: 'leads', opportunity: 'opportunities', contact: 'contacts' };
const UPDATABLE: Record<string, string[]> = { lead: ['status', 'source', 'company_name'], opportunity: ['name'], contact: ['title'] };

type Cond = { field: string; op: 'eq' | 'neq' | 'gt' | 'lt' | 'contains'; value: string | number | boolean };
export function evaluate(conds: Cond[], rec: Record<string, unknown>): boolean {
  return conds.every((c) => {
    const v = rec[c.field];
    switch (c.op) {
      case 'eq': return String(v) === String(c.value);
      case 'neq': return String(v) !== String(c.value);
      case 'gt': return Number(v) > Number(c.value);
      case 'lt': return Number(v) < Number(c.value);
      case 'contains': return String(v ?? '').toLowerCase().includes(String(c.value).toLowerCase());
    }
  });
}

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create_task'), subject: z.string().trim().min(1).max(200), due_in_days: z.number().int().min(0).max(365).default(1) }).strict(),
  z.object({ type: z.literal('notify'), message: z.string().trim().min(1).max(300) }).strict(),
  z.object({ type: z.literal('assign_owner'), user_id: z.string().uuid() }).strict(),
  z.object({ type: z.literal('update_field'), field: z.string().max(40), value: z.string().max(200) }).strict(),
  z.object({ type: z.literal('send_email'), subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000) }).strict(),
  z.object({ type: z.literal('wait'), minutes: z.number().int().min(0).max(60 * 24 * 30) }).strict(),
]);
type Action = z.infer<typeof actionSchema>;

class StepFailure extends Error {}

async function runStep(c: PoolClient, ex: Record<string, any>, rec: Record<string, any>, act: Action, idx: number, chain: string[]): Promise<{ resumeAt?: Date; note?: string }> {
  const org = ex.organization_id as string;
  switch (act.type) {
    case 'wait': return { resumeAt: new Date(Date.now() + act.minutes * 60_000) };
    case 'create_task':
      await c.query(`INSERT INTO activities(organization_id,type,subject,owner_id,due_at,related_type,related_id) VALUES ($1,'task',$2,$3, now() + ($4 || ' days')::interval, $5,$6)`, [org, act.subject, rec.owner_id, String(act.due_in_days), ex.entity, ex.record_id]);
      return {};
    case 'notify':
      await c.query('INSERT INTO notifications(organization_id,user_id,message,related_type,related_id) VALUES ($1,$2,$3,$4,$5)', [org, rec.owner_id, act.message, ex.entity, ex.record_id]);
      return {};
    case 'assign_owner': {
      const u = await c.query('SELECT 1 FROM users WHERE id=$1 AND organization_id=$2 AND is_active', [act.user_id, org]);
      if (!u.rowCount) throw new StepFailure('assign_owner: user not found or inactive');
      await c.query(`UPDATE ${TABLE[ex.entity]} SET owner_id=$2, version=version+1, updated_at=now() WHERE id=$1 AND organization_id=$3`, [ex.record_id, act.user_id, org]);
      await emitEvent(c, org, `${ex.entity}.updated` as EventName, ex.entity, ex.record_id, crypto.randomUUID(), ex.depth + 1, { chain });
      return {};
    }
    case 'update_field': {
      if (!UPDATABLE[ex.entity]?.includes(act.field)) throw new StepFailure(`update_field: field '${act.field}' is not automatable`);
      await c.query(`UPDATE ${TABLE[ex.entity]} SET ${act.field}=$2, version=version+1, updated_at=now() WHERE id=$1 AND organization_id=$3`, [ex.record_id, act.value, org]).catch(mapDbError);
      await emitEvent(c, org, `${ex.entity}.updated` as EventName, ex.entity, ex.record_id, crypto.randomUUID(), ex.depth + 1, { chain });
      return {};
    }
    case 'send_email': {
      // SANDBOX: no real mail is sent. Not blindly retryable in real life, so we key it on (execution, step).
      if (!rec.email) throw new StepFailure('send_email: record has no email');
      const consent = (await c.query(`SELECT granted FROM consent_records WHERE organization_id=$1 AND email=$2 AND channel='email' ORDER BY id DESC LIMIT 1`, [org, rec.email])).rows[0];
      const status = consent?.granted ? 'sent' : 'blocked_no_consent';
      await c.query('INSERT INTO email_outbox(organization_id,to_email,subject,body,status,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (organization_id, idempotency_key) DO NOTHING', [org, rec.email, act.subject, act.body, status, `exec:${ex.id}:step:${idx}`]);
      return { note: status };
    }
  }
}

/** Claim and process due executions. Safe to call from several workers concurrently. Returns number processed. */
export async function runDue(limit = 20): Promise<number> {
  // Claim: pending+due, or running with an expired lock (worker crashed).
  const claimed = (await pool.query(
    `UPDATE automation_executions SET state='running', locked_until=now() + interval '60 seconds', attempts=attempts+1
     WHERE id IN (SELECT id FROM automation_executions WHERE (state='pending' AND run_at<=now()) OR (state='running' AND locked_until<now())
                  ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT $1) RETURNING id`, [limit])).rows;
  for (const { id } of claimed) await processOne(id);
  return claimed.length;
}

async function processOne(id: string) {
  const ex = (await pool.query('SELECT e.*, r.conditions, r.actions FROM automation_executions e JOIN automation_rules r ON r.id=e.rule_id WHERE e.id=$1', [id])).rows[0];
  const actions = ex.actions as Action[];
  const chain: string[] = ex.payload?.chain ?? [];
  const steps: { i: number; done: boolean; note?: string }[] = ex.steps ?? [];
  try {
    for (let i = steps.filter((s) => s.done).length; i < actions.length; i++) {
      const r = await tx(async (c) => {
        const locked = (await c.query(`SELECT state FROM automation_executions WHERE id=$1 FOR UPDATE`, [id])).rows[0];
        if (locked.state !== 'running') return 'abort' as const;
        const rec = (await c.query(`SELECT * FROM ${TABLE[ex.entity]} WHERE id=$1 AND organization_id=$2`, [ex.record_id, ex.organization_id])).rows[0];
        if (!rec) throw new StepFailure('record no longer exists');
        // conditions are evaluated against the current record, before the first step only
        if (i === 0 && !evaluate(ex.conditions as Cond[], rec)) {
          await c.query(`UPDATE automation_executions SET state='cancelled', last_error='conditions not met', finished_at=now() WHERE id=$1`, [id]);
          return 'cancelled' as const;
        }
        const out = await runStep(c, ex, rec, actions[i], i, chain);
        steps.push({ i, done: true, ...(out.note ? { note: out.note } : {}) });
        if (out.resumeAt) {
          await c.query(`UPDATE automation_executions SET steps=$2, state='pending', run_at=$3, locked_until=NULL, attempts=GREATEST(attempts-1,0) WHERE id=$1`, [id, JSON.stringify(steps), out.resumeAt]);
          return 'delayed' as const;
        }
        await c.query('UPDATE automation_executions SET steps=$2 WHERE id=$1', [id, JSON.stringify(steps)]);
        return 'ok' as const;
      });
      if (r !== 'ok') return;
    }
    await pool.query(`UPDATE automation_executions SET state='succeeded', finished_at=now(), locked_until=NULL, last_error=NULL WHERE id=$1 AND state='running'`, [id]);
  } catch (e) {
    const attempts = ex.attempts as number;
    const msg = (e as Error).message.slice(0, 300);
    if (attempts >= MAX_ATTEMPTS || e instanceof StepFailure) {
      // StepFailure = deterministic problem; retrying would not help
      await pool.query(`UPDATE automation_executions SET state=$2, last_error=$3, finished_at=now(), locked_until=NULL WHERE id=$1`, [id, attempts >= MAX_ATTEMPTS ? 'dead' : 'failed', msg]);
    } else {
      await pool.query(`UPDATE automation_executions SET state='pending', last_error=$2, locked_until=NULL, run_at=now() + ($3 || ' seconds')::interval WHERE id=$1`, [id, msg, String(backoffSeconds(attempts))]);
    }
  }
}

// ---------------- admin routes ----------------
export const automationRouter = Router();
automationRouter.use(requireRole('admin'));
const ruleBody = z.object({
  name: z.string().trim().min(1).max(120),
  trigger_event: z.enum(['lead.created', 'lead.updated', 'opportunity.created', 'opportunity.stage_changed', 'contact.created']),
  conditions: z.array(z.object({ field: z.string().regex(/^[a-z_]{1,40}$/), op: z.enum(['eq', 'neq', 'gt', 'lt', 'contains']), value: z.union([z.string().max(200), z.number(), z.boolean()]) }).strict()).max(10).default([]),
  actions: z.array(actionSchema).min(1).max(10),
  max_depth: z.number().int().min(1).max(10).default(3),
  is_active: z.boolean().default(true),
}).strict();

automationRouter.get('/rules', wrap(async (req, res) => { res.json({ data: (await pool.query('SELECT * FROM automation_rules WHERE organization_id=$1 ORDER BY created_at', [req.actor.orgId])).rows }); }));
automationRouter.post('/rules', wrap(async (req, res) => {
  const a = req.actor; const b = ruleBody.parse(req.body);
  const row = await tx(async (c) => {
    const r = (await c.query('INSERT INTO automation_rules(organization_id,name,trigger_event,conditions,actions,max_depth,is_active,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [a.orgId, b.name, b.trigger_event, JSON.stringify(b.conditions), JSON.stringify(b.actions), b.max_depth, b.is_active, a.id])).rows[0];
    await audit(c, a, 'automation_rule', r.id, 'create', { name: b.name }, req.id);
    return r;
  });
  res.status(201).json({ data: row });
}));
automationRouter.patch('/rules/:id', wrap(async (req, res) => {
  const b = z.object({ is_active: z.boolean() }).strict().parse(req.body);
  const r = await pool.query('UPDATE automation_rules SET is_active=$3 WHERE id=$1 AND organization_id=$2 RETURNING *', [req.params.id, req.actor.orgId, b.is_active]);
  if (!r.rowCount) throw notFound('Rule');
  res.json({ data: r.rows[0] });
}));
automationRouter.get('/executions', wrap(async (req, res) => {
  const q = z.object({ state: z.string().optional(), page: z.coerce.number().int().min(1).default(1), page_size: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
  const r = await pool.query(`SELECT e.id, e.rule_id, ru.name AS rule_name, e.entity, e.record_id, e.depth, e.state, e.attempts, e.run_at, e.last_error, e.steps, e.created_at, e.finished_at FROM automation_executions e JOIN automation_rules ru ON ru.id=e.rule_id WHERE e.organization_id=$1 AND ($2::text IS NULL OR e.state::text=$2) ORDER BY e.created_at DESC LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`, [req.actor.orgId, q.state ?? null]);
  res.json({ data: r.rows });
}));
// Controlled recovery: only failed/dead executions can be requeued; completed steps are not repeated.
automationRouter.post('/executions/:id/requeue', wrap(async (req, res) => {
  const r = await pool.query(`UPDATE automation_executions SET state='pending', attempts=0, run_at=now(), last_error=NULL, finished_at=NULL WHERE id=$1 AND organization_id=$2 AND state IN ('failed','dead') RETURNING id, state`, [req.params.id, req.actor.orgId]);
  if (!r.rowCount) throw notFound('Failed execution');
  await audit(pool, req.actor, 'automation_execution', r.rows[0].id, 'requeue', null, req.id);
  res.json({ data: r.rows[0] });
}));
