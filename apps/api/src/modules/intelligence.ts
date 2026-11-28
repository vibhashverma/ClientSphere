import { HttpError } from '../http/errors.js';

const base = () => process.env.INTELLIGENCE_URL ?? 'http://127.0.0.1:8200';
const token = () => process.env.SERVICE_TOKEN ?? 'dev-only-service-token';

/** Calls FastAPI with a timeout. Only GET-like/pure computations go through here, so one retry on network failure is safe. */
export async function callIntelligence<T = unknown>(path: string, body: unknown, requestId: string): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(base() + path, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', 'x-service-token': token(), 'x-request-id': requestId }, body: JSON.stringify(body) });
      const json = (await r.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
      if (r.status === 422 && json?.error) throw new HttpError(422, json.error.code ?? 'unprocessable', json.error.message ?? 'Unprocessable');
      if (!r.ok) throw new HttpError(502, 'upstream_error', 'Analytics service returned an error');
      return json as T;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (attempt === 1) throw new HttpError(503, 'analytics_unavailable', 'Analytics service is unavailable. Try again shortly.');
    } finally { clearTimeout(timer); }
  }
  throw new HttpError(503, 'analytics_unavailable', 'Analytics service is unavailable');
}
