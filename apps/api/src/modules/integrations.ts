import { Router, type Request } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { badRequest, conflict, forbidden, HttpError } from '../http/errors.js';
import { requireRole } from '../http/middleware.js';
import { audit, getRecord, normEmail, normPhone, wrap } from './records.js';
import { emitEvent } from './automation.js';

/*
 * Integrations. ALL are SANDBOX/MOCK adapters: email never leaves the database (email_outbox),
 * calendar is a local table, telephony is a signed-webhook receiver that a mock provider (or curl) can call.
 * The lead-capture endpoint and webhook verification are real implementations.
 */
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const REPLAY_WINDOW_MS = 5 * 60_000;

declare module 'express-serve-static-core' { interface Request { rawBody?: Buffer } }

// naive per-key fixed-window limiter (single process; documented limitation: use Redis in multi-node)
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, max: number, windowMs = 60_000) {
  const now = Date.now(); const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return; }
  if (++b.n > max) throw new HttpError(429, 'rate_limited', 'Too many requests');
}
export const resetRateLimits = () => buckets.clear();

export const integrationsPublic = Router();

const captureBody = z.object({
  first_name: z.string().trim().min(1).max(100), last_name: z.string().trim().min(1).max(100),
  email: z.string().trim().max(254).email().transform(normEmail),
  phone: z.string().trim().max(40).regex(/^[+\d\s().-]{5,40}$/).transform(normPhone).optional(),
  company: z.string().trim().max(300).optional(), message: z.string().max(2000).optional(),
  consent_email: z.boolean(), consent_text: z.string().max(500).optional(),
}).strict();

integrationsPublic.post('/lead-capture', wrap(async (req, res) => {
  const key = req.header('x-api-key');
  const idem = req.header('idempotency-key');
  if (!key) throw new HttpError(401, 'unauthenticated', 'API key required');
  rateLimit(`lc:${sha(key).slice(0, 16)}`, 30);
  const conn = (await pool.query(`SELECT organization_id FROM integration_connections WHERE kind='lead_capture' AND api_key_hash=$1 AND status<>'disconnected'`, [sha(key)])).rows[0];
  if (!conn) throw new HttpError(401, 'unauthenticated', 'Invalid API key');
  if (!idem || !/^[\w.:-]{8,100}$/.test(idem)) throw badRequest('Idempotency-Key header (8-100 chars) is required');
  const b = captureBody.parse(req.body);
  const org = conn.organization_id as string;
  const out = await tx(async (c) => {
    const seen = await c.query('INSERT INTO lead_capture_submissions(organization_id, idempotency_key) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id', [org, idem]);
    if (!seen.rowCount) {
      const prev = (await c.query('SELECT lead_id FROM lead_capture_submissions WHERE organization_id=$1 AND idempotency_key=$2', [org, idem])).rows[0];
      return { lead_id: prev.lead_id as string | null, duplicate: true };
    }
    const owner = (await c.query(`SELECT id FROM users WHERE organization_id=$1 AND role='admin' AND is_active ORDER BY created_at LIMIT 1`, [org])).rows[0];
    if (!owner) throw new HttpError(503, 'not_configured', 'Organization has no admin to own captured leads');
    const lead = (await c.query(`INSERT INTO leads(organization_id,owner_id,first_name,last_name,email,phone,company_name,source) VALUES ($1,$2,$3,$4,$5,$6,$7,'web_form') RETURNING id`, [org, owner.id, b.first_name, b.last_name, b.email, b.phone ?? null, b.company ?? null])).rows[0];
    await c.query('UPDATE lead_capture_submissions SET lead_id=$3 WHERE organization_id=$1 AND idempotency_key=$2', [org, idem, lead.id]);
    await c.query('INSERT INTO consent_records(organization_id,email,channel,granted,source) VALUES ($1,$2,$3,$4,$5)', [org, b.email, 'email', b.consent_email, 'lead_capture_form']);
    await c.query(`UPDATE integration_connections SET last_event_at=now(), status='connected', last_error=NULL WHERE organization_id=$1 AND kind='lead_capture'`, [org]);
    await emitEvent(c, org, 'lead.created', 'lead', lead.id, crypto.randomUUID(), 0);
    return { lead_id: lead.id as string, duplicate: false };
  });
  res.status(out.duplicate ? 200 : 201).json({ data: out });
}));

/** Telephony MOCK webhook: HMAC-SHA256 over `${timestamp}.${rawBody}`, 5-minute replay window, dedupe on event_id. */
integrationsPublic.post('/webhooks/telephony', wrap(async (req: Request, res) => {
  const slug = req.header('x-org'); const sig = req.header('x-signature'); const ts = Number(req.header('x-timestamp'));
  if (!slug || !sig || !Number.isFinite(ts)) throw new HttpError(401, 'invalid_signature', 'Missing signature headers');
  const conn = (await pool.query(`SELECT c.organization_id, c.webhook_secret FROM integration_connections c JOIN organizations o ON o.id=c.organization_id WHERE o.slug=$1 AND c.kind='telephony_mock'`, [slug])).rows[0];
  // verify even when the org is unknown (constant-ish work) and answer with the same error
  const expected = crypto.createHmac('sha256', conn?.webhook_secret ?? 'unknown').update(`${ts}.`).update(req.rawBody ?? Buffer.alloc(0)).digest('hex');
  const ok = conn && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  if (!ok) throw new HttpError(401, 'invalid_signature', 'Signature verification failed');
  if (Math.abs(Date.now() - ts * 1000) > REPLAY_WINDOW_MS) throw new HttpError(401, 'stale_timestamp', 'Timestamp outside the allowed window');
  const b = z.object({ event_id: z.string().min(4).max(100), type: z.literal('call.completed'), from_number: z.string().max(40), duration_seconds: z.number().int().min(0).max(86_400), direction: z.enum(['inbound', 'outbound']) }).strict().parse(req.body);
  const org = conn.organization_id as string;
  const out = await tx(async (c) => {
    const ins = await c.query('INSERT INTO webhook_events(organization_id,provider,external_id,payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [org, 'telephony_mock', b.event_id, JSON.stringify(b)]);
    if (!ins.rowCount) return { duplicate: true, matched: null as string | null };
    const phone = normPhone(b.from_number);
    const ct = (await c.query('SELECT id, owner_id FROM contacts WHERE organization_id=$1 AND (phone=$2 OR personal_phone=$2) AND archived_at IS NULL AND merged_into IS NULL ORDER BY created_at LIMIT 1', [org, phone])).rows[0];
    if (ct) await c.query(`INSERT INTO activities(organization_id,type,subject,body,owner_id,related_type,related_id,completed_at) VALUES ($1,'call',$2,$3,$4,'contact',$5, now())`, [org, `${b.direction} call (${b.duration_seconds}s)`, 'Logged by telephony webhook (mock provider)', ct.owner_id, ct.id]);
    await c.query(`UPDATE integration_connections SET last_event_at=now(), status='connected' WHERE organization_id=$1 AND kind='telephony_mock'`, [org]);
    return { duplicate: false, matched: ct?.id ?? null };
  });
  res.status(out.duplicate ? 200 : 202).json({ data: { duplicate: out.duplicate, matched_contact: !!out.matched } });
}));

// ---------------- authenticated ----------------
export const integrationsRouter = Router();

integrationsRouter.get('/', requireRole('admin'), wrap(async (req, res) => {
  const r = await pool.query('SELECT kind, status, last_event_at, last_error FROM integration_connections WHERE organization_id=$1 ORDER BY kind', [req.actor.orgId]);
  res.json({ data: r.rows.map((x) => ({ ...x, mock: x.kind !== 'lead_capture' })) });
}));

integrationsRouter.post('/:kind/setup', requireRole('admin'), wrap(async (req, res) => {
  const kind = z.enum(['email_sandbox', 'calendar_sandbox', 'telephony_mock', 'lead_capture']).parse(req.params.kind);
  const secret = crypto.randomBytes(24).toString('base64url');
  await tx(async (c) => {
    const isKey = kind === 'lead_capture';
    await c.query(`INSERT INTO integration_connections(organization_id,kind,api_key_hash,webhook_secret) VALUES ($1,$2,$3,$4)
      ON CONFLICT (organization_id, kind) DO UPDATE SET api_key_hash=EXCLUDED.api_key_hash, webhook_secret=EXCLUDED.webhook_secret, status='connected'`,
      [req.actor.orgId, kind, isKey ? sha(secret) : null, kind === 'telephony_mock' ? secret : null]);
    await audit(c, req.actor, 'integration', null, 'setup', { kind }, req.id);
  });
  // shown exactly once
  res.status(201).json({ data: { kind, secret: kind === 'email_sandbox' || kind === 'calendar_sandbox' ? undefined : secret, note: 'Store this value now; it is not shown again.' } });
}));

integrationsRouter.post('/consent', requireRole('admin', 'sales_manager', 'sales_rep', 'marketing'), wrap(async (req, res) => {
  const b = z.object({ email: z.string().email().transform(normEmail), granted: z.boolean(), source: z.string().trim().min(1).max(60) }).strict().parse(req.body);
  await pool.query('INSERT INTO consent_records(organization_id,email,channel,granted,source) VALUES ($1,$2,$3,$4,$5)', [req.actor.orgId, b.email, 'email', b.granted, b.source]);
  res.status(201).json({ data: { email: b.email, granted: b.granted } });
}));

integrationsRouter.get('/consent', requireRole('admin', 'sales_manager', 'marketing'), wrap(async (req, res) => {
  const email = z.string().email().transform(normEmail).parse(req.query.email);
  const r = await pool.query(`SELECT granted, source, created_at FROM consent_records WHERE organization_id=$1 AND email=$2 AND channel='email' ORDER BY id DESC LIMIT 20`, [req.actor.orgId, email]);
  res.json({ data: { current: r.rows[0]?.granted ?? null, history: r.rows } });
}));

/** SANDBOX email: honours consent; idempotent on (org, idempotency_key). */
integrationsRouter.post('/email/send', requireRole('admin', 'sales_manager', 'sales_rep', 'marketing'), wrap(async (req, res) => {
  const a = req.actor;
  const b = z.object({ contact_id: z.string().uuid(), subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000), idempotency_key: z.string().regex(/^[\w.:-]{8,100}$/) }).strict().parse(req.body);
  const out = await tx(async (c) => {
    const ct = await getRecord(c, a, 'contact', b.contact_id);
    if (!ct.email) throw badRequest('Contact has no email address');
    const dup = (await c.query('SELECT id, status FROM email_outbox WHERE organization_id=$1 AND idempotency_key=$2', [a.orgId, b.idempotency_key])).rows[0];
    if (dup) return { ...dup, duplicate: true };
    const consent = (await c.query(`SELECT granted FROM consent_records WHERE organization_id=$1 AND email=$2 AND channel='email' ORDER BY id DESC LIMIT 1`, [a.orgId, ct.email])).rows[0];
    const status = consent?.granted ? 'sent' : 'blocked_no_consent';
    const row = (await c.query('INSERT INTO email_outbox(organization_id,to_email,subject,body,status,idempotency_key) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, status', [a.orgId, ct.email, b.subject, b.body, status, b.idempotency_key])).rows[0];
    if (status === 'sent') await c.query(`INSERT INTO activities(organization_id,type,subject,body,owner_id,related_type,related_id,completed_at) VALUES ($1,'email',$2,$3,$4,'contact',$5,now())`, [a.orgId, b.subject, b.body, a.id, ct.id]);
    return { ...row, duplicate: false };
  });
  if (out.status === 'blocked_no_consent') throw new HttpError(409, 'no_consent', 'Recipient has not consented to email');
  res.status(out.duplicate ? 200 : 201).json({ data: { id: out.id, status: out.status, sandbox: true, duplicate: out.duplicate } });
}));

integrationsRouter.post('/calendar/events', requireRole('admin', 'sales_manager', 'sales_rep'), wrap(async (req, res) => {
  const b = z.object({ title: z.string().trim().min(1).max(200), starts_at: z.string().datetime(), ends_at: z.string().datetime() }).strict().parse(req.body);
  if (new Date(b.ends_at) <= new Date(b.starts_at)) throw badRequest('ends_at must be after starts_at');
  const clash = await pool.query('SELECT 1 FROM calendar_events WHERE organization_id=$1 AND owner_id=$2 AND starts_at < $4 AND ends_at > $3', [req.actor.orgId, req.actor.id, b.starts_at, b.ends_at]);
  if (clash.rowCount) throw conflict('calendar_conflict', 'You already have an event in that time slot');
  const r = await pool.query('INSERT INTO calendar_events(organization_id,owner_id,title,starts_at,ends_at) VALUES ($1,$2,$3,$4,$5) RETURNING id, title, starts_at, ends_at', [req.actor.orgId, req.actor.id, b.title, b.starts_at, b.ends_at]);
  res.status(201).json({ data: { ...r.rows[0], sandbox: true } });
}));

export { forbidden };
