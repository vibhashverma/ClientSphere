import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, tx } from '../db/pool.js';
import { HttpError } from '../http/errors.js';
import { authenticate } from '../http/middleware.js';
import { wrap, audit } from './records.js';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const COOKIE = 'cs_refresh';
// Path=/ so the cookie is sent no matter how the Next.js proxy rewrites the API path.
const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: config.isProd, path: '/', maxAge: config.refreshTtlDays * 86400_000 };

const accessToken = (u: { id: string; organization_id: string; role: string }) =>
  jwt.sign({ sub: u.id, org: u.organization_id, role: u.role }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.accessTtlSeconds });

async function issueRefresh(c: { query: typeof pool.query }, userId: string, familyId: string) {
  const token = crypto.randomBytes(48).toString('base64url');
  const r = await c.query('INSERT INTO refresh_tokens(user_id, family_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + ($4 || \' days\')::interval) RETURNING id', [userId, familyId, sha(token), String(config.refreshTtlDays)]);
  return { token, id: r.rows[0].id as string };
}

const loginBody = z.object({ organization: z.string().trim().min(1).max(60), email: z.string().trim().max(254).email(), password: z.string().min(1).max(200) }).strict();
// Pre-computed hash so unknown users cost the same as wrong passwords (timing-safe-ish).
const DUMMY = bcrypt.hashSync('not-a-real-password', 10);

const attempts = new Map<string, { n: number; until: number }>();
function throttle(key: string) {
  const a = attempts.get(key);
  if (a && a.until > Date.now() && a.n >= 8) throw new HttpError(429, 'too_many_attempts', 'Too many login attempts. Try again later.');
}
function fail(key: string) {
  const a = attempts.get(key); const now = Date.now();
  attempts.set(key, a && a.until > now ? { n: a.n + 1, until: a.until } : { n: 1, until: now + 5 * 60_000 });
}

export const authRouter = Router();

authRouter.post('/login', wrap(async (req, res) => {
  const b = loginBody.parse(req.body);
  const key = `${b.organization}:${b.email.toLowerCase()}`;
  throttle(key);
  const r = await pool.query(`SELECT u.id, u.organization_id, u.role, u.password_hash, u.is_active, u.full_name, u.email FROM users u JOIN organizations o ON o.id=u.organization_id WHERE o.slug=$1 AND u.email=$2`, [b.organization, b.email]);
  const u = r.rows[0];
  const ok = await bcrypt.compare(b.password, u?.password_hash ?? DUMMY);
  if (!u || !ok || !u.is_active) { fail(key); throw new HttpError(401, 'invalid_credentials', 'Invalid email or password'); }
  attempts.delete(key);
  const rt = await issueRefresh(pool, u.id, crypto.randomUUID());
  res.cookie(COOKIE, rt.token, cookieOpts);
  res.json({ data: { access_token: accessToken(u), expires_in: config.accessTtlSeconds, user: { id: u.id, email: u.email, full_name: u.full_name, role: u.role, organization_id: u.organization_id } } });
}));

authRouter.post('/refresh', wrap(async (req, res) => {
  const presented = req.cookies?.[COOKIE] as string | undefined;
  if (!presented) throw new HttpError(401, 'unauthenticated', 'No session');
  const out = await tx(async (c) => {
    const r = await c.query('SELECT * FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [sha(presented)]);
    const t = r.rows[0];
    if (!t) throw new HttpError(401, 'unauthenticated', 'Invalid session');
    if (t.revoked_at) {
      // Reuse of a rotated/revoked token: assume theft, kill the whole family.
      await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE family_id=$1 AND revoked_at IS NULL', [t.family_id]);
      return { reuse: true } as const;
    }
    if (new Date(t.expires_at) < new Date()) throw new HttpError(401, 'unauthenticated', 'Session expired');
    const u = (await c.query('SELECT id, organization_id, role, is_active FROM users WHERE id=$1', [t.user_id])).rows[0];
    if (!u?.is_active) throw new HttpError(401, 'unauthenticated', 'Account disabled');
    const next = await issueRefresh(c as never, t.user_id, t.family_id);
    await c.query('UPDATE refresh_tokens SET revoked_at=now(), replaced_by=$2 WHERE id=$1', [t.id, next.id]);
    return { reuse: false, next, u } as const;
  });
  if (out.reuse) { res.clearCookie(COOKIE, { path: '/' }); throw new HttpError(401, 'session_revoked', 'Session revoked. Please sign in again.'); }
  res.cookie(COOKIE, out.next.token, cookieOpts);
  res.json({ data: { access_token: accessToken(out.u), expires_in: config.accessTtlSeconds } });
}));

authRouter.post('/logout', wrap(async (req, res) => {
  const presented = req.cookies?.[COOKIE] as string | undefined;
  if (presented) await pool.query('UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=(SELECT family_id FROM refresh_tokens WHERE token_hash=$1) AND revoked_at IS NULL', [sha(presented)]);
  res.clearCookie(COOKIE, { path: '/' });
  res.status(204).end();
}));

authRouter.get('/me', authenticate, wrap(async (req, res) => {
  const r = await pool.query('SELECT id, email, full_name, role, organization_id FROM users WHERE id=$1', [req.actor.id]);
  res.json({ data: r.rows[0] });
}));

export { audit };
