import request from 'supertest';
import { createApp } from '../src/app.js';
import { seedDemo, DEMO_PASSWORD, type Seeded } from '../src/db/seed.js';

export const app = createApp();
export let ids: Seeded;
export async function reseed() { ids = await seedDemo(); return ids; }

const tokens = new Map<string, string>();
export async function login(email: string, org = 'acme') {
  const k = `${org}:${email}`;
  if (!tokens.has(k)) {
    const r = await request(app).post('/api/v1/auth/login').send({ organization: org, email, password: DEMO_PASSWORD });
    if (r.status !== 200) throw new Error('login failed ' + r.status);
    tokens.set(k, r.body.data.access_token);
  }
  return tokens.get(k)!;
}
export const clearTokens = () => tokens.clear();
export const as = async (email: string, org = 'acme') => {
  const t = await login(email, org);
  const h = { Authorization: `Bearer ${t}` };
  return {
    get: (u: string) => request(app).get(u).set(h),
    post: (u: string, b?: object) => request(app).post(u).set(h).send(b),
    patch: (u: string, b?: object) => request(app).patch(u).set(h).send(b),
    del: (u: string, b?: object) => request(app).delete(u).set(h).send(b),
  };
};
export const API = '/api/v1';
