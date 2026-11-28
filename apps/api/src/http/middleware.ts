import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ZodError } from 'zod';
import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { HttpError } from './errors.js';
import type { Actor } from '../policies/visibility.js';

declare module 'express-serve-static-core' {
  interface Request { id: string; actor: Actor }
}

export function requestId(req: Request, res: Response, next: NextFunction) {
  const inbound = req.header('x-request-id');
  req.id = inbound && /^[\w.-]{8,64}$/.test(inbound) ? inbound : crypto.randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
}

export const metrics = { started: Date.now(), requests: new Map<string, number>(), totalMs: 0, count: 0 };
export function renderMetrics(): string {
  const lines = ['# TYPE clientsphere_http_requests_total counter'];
  for (const [k, v] of metrics.requests) lines.push(`clientsphere_http_requests_total{status_class="${k}"} ${v}`);
  lines.push('# TYPE clientsphere_http_request_duration_ms_avg gauge', `clientsphere_http_request_duration_ms_avg ${metrics.count ? (metrics.totalMs / metrics.count).toFixed(2) : 0}`,
    '# TYPE clientsphere_uptime_seconds gauge', `clientsphere_uptime_seconds ${Math.round((Date.now() - metrics.started) / 1000)}`);
  return lines.join(String.fromCharCode(10)) + String.fromCharCode(10);
}

export function accessLog(req: Request, res: Response, next: NextFunction) {
  const t = Date.now();
  res.on('finish', () => {
    const cls = `${Math.floor(res.statusCode / 100)}xx`;
    metrics.requests.set(cls, (metrics.requests.get(cls) ?? 0) + 1); metrics.totalMs += Date.now() - t; metrics.count++;
    if (process.env.LOG_HTTP === '0') return;
    // Structured, no bodies/PII. Path only (query strings may contain search terms).
    console.log(JSON.stringify({ ts: new Date().toISOString(), level: 'info', msg: 'http', request_id: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t }));
  });
  next();
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const h = req.header('authorization');
    if (!h?.startsWith('Bearer ')) throw new HttpError(401, 'unauthenticated', 'Authentication required');
    let claims: jwt.JwtPayload;
    try { claims = jwt.verify(h.slice(7), config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload; }
    catch { throw new HttpError(401, 'unauthenticated', 'Invalid or expired token'); }
    // Role and tenant always come from the database, never from client-supplied data.
    const r = await pool.query('SELECT id, organization_id, role, is_active FROM users WHERE id=$1', [claims.sub]);
    const u = r.rows[0];
    if (!u || !u.is_active) throw new HttpError(401, 'unauthenticated', 'Account disabled or missing');
    req.actor = { id: u.id, orgId: u.organization_id, role: u.role };
    next();
  } catch (e) { next(e); }
}

export const requireRole = (...roles: Actor['role'][]) => (req: Request, _res: Response, next: NextFunction) =>
  roles.includes(req.actor.role) ? next() : next(new HttpError(403, 'forbidden', 'Your role cannot perform this action'));

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let status = 500, code = 'internal_error', message = 'Unexpected error', details: unknown;
  if (err instanceof HttpError) ({ status, code, message, details } = err);
  else if (err instanceof ZodError) { status = 400; code = 'validation_failed'; message = 'Invalid input'; details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })); }
  else if ((err as { type?: string }).type === 'entity.parse.failed') { status = 400; code = 'invalid_json'; message = 'Malformed JSON body'; }
  else if ((err as { code?: string }).code === '22P02') { status = 400; code = 'invalid_request'; message = 'Malformed identifier or value'; }
  if (status >= 500) console.error(JSON.stringify({ level: 'error', msg: 'unhandled', request_id: req.id, error: (err as Error).message }));
  res.status(status).json({ error: { code, message, request_id: req.id, ...(details ? { details } : {}) } });
}
