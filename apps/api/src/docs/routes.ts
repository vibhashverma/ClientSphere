// Single documentation source: [method, path, tag, summary, auth/roles]. openapi.json and the Postman collection are generated from this.
// tests/docs.test.ts fails if a registered Express route is missing here (or documented but not registered).
export type RouteDoc = [method: 'get' | 'post' | 'patch' | 'delete', path: string, tag: string, summary: string, access: string];

const crud = (p: string, tag: string, name: string, roles: string): RouteDoc[] => [
  ['get', `/${p}`, tag, `List ${name} (paginated, filterable, visibility-scoped)`, roles],
  ['post', `/${p}`, tag, `Create ${name}`, roles],
  ['get', `/${p}/{id}`, tag, `Get ${name} (404 when not visible)`, roles],
  ['patch', `/${p}/{id}`, tag, `Update ${name} (optimistic concurrency: body.version or If-Match; 409 on conflict)`, roles],
  ['delete', `/${p}/{id}`, tag, `Delete/archive ${name}`, roles],
];

export const ROUTES: RouteDoc[] = [
  ['post', '/auth/login', 'Auth', 'Sign in (returns access token, sets refresh cookie)', 'public'],
  ['post', '/auth/refresh', 'Auth', 'Rotate refresh token (reuse revokes the session family)', 'refresh cookie'],
  ['post', '/auth/logout', 'Auth', 'Revoke session', 'public'],
  ['get', '/auth/me', 'Auth', 'Current user', 'any role'],
  ...crud('contacts', 'Contacts', 'contacts', 'role-scoped'),
  ['get', '/contacts/{id}/companies', 'Contacts', 'Companies linked to a contact (visible ones only)', 'role-scoped'],
  ['post', '/contacts/{id}/companies', 'Contacts', 'Link contact to company / set primary (transactional)', 'writers'],
  ['delete', '/contacts/{id}/companies/{companyId}', 'Contacts', 'Unlink contact from company', 'writers'],
  ['post', '/contacts/{id}/merge', 'Contacts', 'Merge another contact into this one (manager/admin)', 'manager, admin'],
  ...crud('companies', 'Companies', 'companies', 'role-scoped'),
  ['get', '/companies/{id}/contacts', 'Companies', 'Visible contacts linked to a company', 'role-scoped'],
  ['post', '/companies/{id}/merge', 'Companies', 'Merge another company into this one (manager/admin)', 'manager, admin'],
  ...crud('leads', 'Leads', 'leads', 'role-scoped'),
  ['post', '/leads/{id}/assign', 'Leads', 'Assign lead to a sales user (manager/admin)', 'manager, admin'],
  ['post', '/leads/{id}/convert', 'Leads', 'Convert lead to contact/company/opportunity (idempotent guard)', 'writers'],
  ...crud('opportunities', 'Opportunities', 'opportunities', 'role-scoped'),
  ['post', '/opportunities/{id}/transition', 'Opportunities', 'Move stage (server validates allowed transitions; 422 invalid_transition)', 'writers'],
  ['get', '/opportunities/{id}/history', 'Opportunities', 'Stage history', 'role-scoped'],
  ['get', '/opportunities/{id}/team', 'Opportunities', 'Opportunity team', 'role-scoped'],
  ['post', '/opportunities/{id}/team', 'Opportunities', 'Add collaborator (owner/manager/admin)', 'owner, manager, admin'],
  ['delete', '/opportunities/{id}/team/{userId}', 'Opportunities', 'Remove collaborator', 'owner, manager, admin'],
  ['get', '/pipelines', 'Pipelines', 'Pipelines with stages and allowed transitions', 'any role'],
  ['post', '/pipelines', 'Pipelines', 'Create pipeline', 'admin'],
  ['get', '/activities', 'Activities', 'Timeline for a visible parent record', 'role-scoped'],
  ['get', '/activities/mine', 'Activities', 'My open tasks', 'any role'],
  ['post', '/activities', 'Activities', 'Log task/call/email/meeting/note', 'role-scoped'],
  ['post', '/activities/{id}/complete', 'Activities', 'Complete a task', 'owner, manager'],
  ['post', '/imports/preview', 'Imports', 'Upload CSV text; returns validation report (line-numbered errors, duplicates)', 'marketing, manager, admin'],
  ['post', '/imports/{id}/commit', 'Imports', 'Commit a previewed import (once)', 'marketing, manager, admin'],
  ['get', '/imports/{id}', 'Imports', 'Import status', 'creator'],
  ['get', '/analytics/conversion', 'Analytics', 'Stage conversion over visible deals', 'rep, manager, admin'],
  ['get', '/analytics/velocity', 'Analytics', 'Sales velocity over visible deals', 'rep, manager, admin'],
  ['get', '/analytics/forecast', 'Analytics', 'Weighted forecast over visible deals', 'rep, manager, admin'],
  ['get', '/automation/rules', 'Automation', 'List rules', 'admin'],
  ['post', '/automation/rules', 'Automation', 'Create rule (trigger, conditions, actions)', 'admin'],
  ['patch', '/automation/rules/{id}', 'Automation', 'Enable/disable rule', 'admin'],
  ['get', '/automation/executions', 'Automation', 'Execution history', 'admin'],
  ['post', '/automation/executions/{id}/requeue', 'Automation', 'Requeue failed/dead execution', 'admin'],
  ['get', '/integrations', 'Integrations', 'Integration status (mock flag)', 'admin'],
  ['post', '/integrations/{kind}/setup', 'Integrations', 'Connect / rotate secret (shown once)', 'admin'],
  ['get', '/integrations/consent', 'Integrations', 'Consent history for an email', 'manager, marketing, admin'],
  ['post', '/integrations/consent', 'Integrations', 'Record consent grant/withdrawal', 'writers'],
  ['post', '/integrations/email/send', 'Integrations', 'SANDBOX email send (consent + idempotency)', 'writers'],
  ['post', '/integrations/calendar/events', 'Integrations', 'SANDBOX calendar event (overlap check)', 'sales roles'],
  ['post', '/public/lead-capture', 'Webhooks', 'Public lead capture (X-API-Key + Idempotency-Key, rate limited)', 'api key'],
  ['post', '/public/webhooks/telephony', 'Webhooks', 'MOCK telephony webhook (HMAC-SHA256 signature, 5 min replay window, dedupe on event_id)', 'signature'],
  ['get', '/admin/audit-logs', 'Admin', 'Audit log', 'admin'],
  ['get', '/admin/sensitive-access-logs', 'Admin', 'Sensitive-data access log', 'admin'],
  ['get', '/admin/users', 'Admin', 'Users of the organization', 'manager, admin'],
  ['get', '/admin/field-restrictions', 'Admin', 'List field restrictions', 'admin'],
  ['post', '/admin/field-restrictions', 'Admin', 'Add field restriction', 'admin'],
  ['delete', '/admin/field-restrictions', 'Admin', 'Remove field restriction', 'admin'],
  ['post', '/admin/shares', 'Admin', 'Share a record with a user or team', 'manager, admin'],
  ['delete', '/admin/shares/{id}', 'Admin', 'Revoke a share', 'manager, admin'],
];

export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [m, p, tag, summary, access] of ROUTES) {
    const params = [...p.matchAll(/\{(\w+)\}/g)].map((x) => ({ name: x[1], in: 'path', required: true, schema: { type: 'string' } }));
    const list = m === 'get' && /^\/(contacts|companies|leads|opportunities|activities|admin\/(audit|sensitive))/.test(p) && !p.includes('{');
    paths[p] = {
      ...paths[p],
      [m]: {
        tags: [tag], summary, description: `Access: ${access}`, parameters: [...params, ...(list ? [{ $ref: '#/components/parameters/Page' }, { $ref: '#/components/parameters/PageSize' }] : [])],
        ...(m === 'post' || m === 'patch' ? { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } } } : {}),
        security: access === 'public' || access === 'signature' || access === 'api key' ? [] : [{ bearerAuth: [] }],
        responses: {
          '200': { description: 'Success: { data, meta? }' },
          '400': { $ref: '#/components/responses/Error' }, '401': { $ref: '#/components/responses/Error' }, '403': { $ref: '#/components/responses/Error' },
          '404': { $ref: '#/components/responses/Error' }, '409': { $ref: '#/components/responses/Error' }, '422': { $ref: '#/components/responses/Error' },
        },
      },
    };
  }
  return {
    openapi: '3.0.3',
    info: { title: 'ClientSphere API', version: '1.0.0', description: 'Errors: { error: { code, message, request_id, details? } }. Lists: { data: [], meta: { page, page_size, total } }. Money is a decimal string. SANDBOX/MOCK adapters are marked in summaries.' },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      parameters: { Page: { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } }, PageSize: { name: 'page_size', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } } },
      responses: { Error: { description: 'Error', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, request_id: { type: 'string' }, details: {} } } } } } } } },
    },
    paths,
  };
}

export function buildPostman() {
  const tags = [...new Set(ROUTES.map((r) => r[2]))];
  return {
    info: { name: 'ClientSphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    variable: [{ key: 'baseUrl', value: 'http://127.0.0.1:3100/api/v1' }, { key: 'token', value: '' }],
    item: tags.map((t) => ({
      name: t,
      item: ROUTES.filter((r) => r[2] === t).map(([m, p, , summary]) => ({
        name: `${m.toUpperCase()} ${p} — ${summary}`,
        request: {
          method: m.toUpperCase(), header: [{ key: 'Authorization', value: 'Bearer {{token}}' }, { key: 'Content-Type', value: 'application/json' }],
          url: { raw: `{{baseUrl}}${p.replace(/\{(\w+)\}/g, ':$1')}`, host: ['{{baseUrl}}'], path: p.slice(1).split('/').map((s) => s.replace(/\{(\w+)\}/, ':$1')) },
          ...(m === 'post' || m === 'patch' ? { body: { mode: 'raw', raw: '{}' } } : {}),
        },
      })),
    })),
  };
}
