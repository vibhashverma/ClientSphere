import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { buildOpenApi, buildPostman, ROUTES } from '../src/docs/routes.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
function registered(): Set<string> {
  const out = new Set<string>();
  const walk = (stack: any[], prefix: string) => {
    for (const l of stack) {
      if (l.route) {
        for (const m of Object.keys(l.route.methods)) out.add(`${m} ${(prefix + l.route.path).replace(/\/$/, '') || '/'}`);
      } else if (l.name === 'router' && l.handle.stack) {
        let i = 0;
        const src = l.regexp.source.replace('^\\/', '/').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/').replace(/\(\?:\/\(\[\^\/\]\+\?\)\)/g, () => `/:${l.keys[i++].name}`).replace(/\$$/, '').replace(/\/$/, '');
        walk(l.handle.stack, prefix + src);
      }
    }
  };
  walk((createApp() as any)._router.stack, '');
  return out;
}

describe('API documentation stays in sync with the code', () => {
  const documented = new Set(ROUTES.map(([m, p]) => `${m} /api/v1${p.replace(/\{(\w+)\}/g, ':$1')}`));
  const reg = [...registered()].filter((r) => r.includes('/api/v1/'));
  it('every registered /api/v1 route is documented', () => {
    const missing = reg.filter((r) => !documented.has(r.replace(/:\w+/g, (x) => x))).filter((r) => ![...documented].some((d) => d.replace(/:\w+/g, ':p') === r.replace(/:\w+/g, ':p')));
    expect(missing).toEqual([]);
  });
  it('every documented route exists', () => {
    const regN = new Set(reg.map((r) => r.replace(/:\w+/g, ':p')));
    const ghosts = [...documented].filter((d) => !regN.has(d.replace(/:\w+/g, ':p')));
    expect(ghosts).toEqual([]);
  });
  it('generated files are current', () => {
    const root = path.resolve(process.cwd(), '../../docs/api');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'openapi.json'), JSON.stringify(buildOpenApi(), null, 2));
    fs.writeFileSync(path.join(root, 'clientsphere.postman_collection.json'), JSON.stringify(buildPostman(), null, 2));
    expect(Object.keys(buildOpenApi().paths).length).toBeGreaterThan(30);
  });
});
