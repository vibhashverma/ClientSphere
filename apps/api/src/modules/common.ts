import type { Request, RequestHandler, Response } from 'express';
import type { Db } from '../db/pool.js';
import { badRequest, conflict } from '../http/errors.js';
import type { Actor } from '../policies/visibility.js';

type Handler = (req: Request, res: Response) => Promise<unknown>;
export const wrap = (fn: Handler): RequestHandler => (req, res, next) => { fn(req, res).catch(next); };

export async function audit(c: Db, a: Actor, entity: string, recordId: string | null, action: string, changes: unknown, reqId: string) {
  await c.query('INSERT INTO audit_logs(organization_id, actor_id, entity, record_id, action, changes, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [a.orgId, a.id, entity, recordId, action, changes ? JSON.stringify(changes) : null, reqId]);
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

