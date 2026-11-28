export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public requestId?: string) { super(message); }
}
let accessToken: string | null = null;
export const setToken = (t: string | null) => { accessToken = t; };

async function raw(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);
  return fetch(`/api/v1${path}`, { ...init, headers, credentials: 'same-origin' });
}

export async function refresh(): Promise<boolean> {
  const r = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' });
  if (!r.ok) { accessToken = null; return false; }
  accessToken = (await r.json()).data.access_token;
  return true;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(path: string, init: RequestInit = {}): Promise<{ data: T; meta?: any }> {
  let r = await raw(path, init);
  if (r.status === 401 && !path.startsWith('/auth/') && (await refresh())) r = await raw(path, init);
  if (r.status === 204) return { data: undefined as T };
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Something went wrong', body?.error?.request_id);
  return body;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const post = <T = any>(p: string, b?: unknown) => api<T>(p, { method: 'POST', body: b === undefined ? undefined : JSON.stringify(b) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const patch = <T = any>(p: string, b: unknown) => api<T>(p, { method: 'PATCH', body: JSON.stringify(b) });
export const del = (p: string) => api(p, { method: 'DELETE' });
