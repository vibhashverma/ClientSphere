// Single source of truth for record visibility. Every read/write path (detail, list, search,
// filter, count, export, timeline, analytics input) must build its WHERE clause from here.
export type Role = 'sales_rep' | 'sales_manager' | 'marketing' | 'support' | 'admin';
export type Entity = 'lead' | 'contact' | 'company' | 'opportunity';
export type Scope = 'org' | 'team' | 'own' | 'none';
export interface Actor { id: string; orgId: string; role: Role }

export const TABLE: Record<Entity, string> = { lead: 'leads', contact: 'contacts', company: 'companies', opportunity: 'opportunities' };

export const READ_SCOPE: Record<Role, Record<Entity, Scope>> = {
  admin:         { lead: 'org',  contact: 'org',  company: 'org',  opportunity: 'org' },
  sales_manager: { lead: 'team', contact: 'team', company: 'team', opportunity: 'team' },
  sales_rep:     { lead: 'own',  contact: 'own',  company: 'own',  opportunity: 'own' },
  marketing:     { lead: 'org',  contact: 'org',  company: 'org',  opportunity: 'none' },
  support:       { lead: 'none', contact: 'org',  company: 'org',  opportunity: 'none' },
};
// Which roles may create/modify which entities (record-level rules still apply).
export const WRITE_ROLES: Record<Entity, Role[]> = {
  lead: ['admin', 'sales_manager', 'sales_rep', 'marketing'],
  contact: ['admin', 'sales_manager', 'sales_rep', 'marketing'],
  company: ['admin', 'sales_manager', 'sales_rep', 'marketing'],
  opportunity: ['admin', 'sales_manager', 'sales_rep'],
};

export class Params {
  values: unknown[] = [];
  add(v: unknown) { this.values.push(v); return `$${this.values.length}`; }
}

function shareExists(entity: Entity, a: string, p: Params, uid: string, write: boolean) {
  const u = p.add(uid);
  return `EXISTS (SELECT 1 FROM record_shares s WHERE s.organization_id = ${a}.organization_id AND s.entity = '${entity}' AND s.record_id = ${a}.id
    ${write ? "AND s.access = 'write'" : ''}
    AND (s.shared_with_user_id = ${u} OR s.shared_with_team_id IN (SELECT team_id FROM team_members WHERE user_id = ${u})))`;
}

/** SQL boolean expression: is row `a` of `entity` visible (or writable) to `actor`. */
export function visible(actor: Actor, entity: Entity, a: string, p: Params, opts: { write?: boolean } = {}): string {
  const write = !!opts.write;
  const scope = READ_SCOPE[actor.role][entity];
  if (scope === 'none') return 'FALSE';
  if (write && !WRITE_ROLES[entity].includes(actor.role)) return 'FALSE';
  const org = `${a}.organization_id = ${p.add(actor.orgId)}`;
  if (scope === 'org') return `(${org})`;
  const uid = p.add(actor.id);
  const ownerClause = scope === 'team' ? `${a}.owner_id IN (SELECT cs_scope_users(${uid}))` : `${a}.owner_id = ${uid}`;
  const ors = [ownerClause, shareExists(entity, a, p, actor.id, write)];
  if (entity === 'opportunity') {
    const u2 = p.add(actor.id);
    ors.push(`EXISTS (SELECT 1 FROM opportunity_team_members m WHERE m.opportunity_id = ${a}.id AND m.user_id ${scope === 'team' ? `IN (SELECT cs_scope_users(${u2}))` : `= ${u2}`})`);
  } else if (entity === 'contact' && !write) {
    // reached indirectly through a visible opportunity
    ors.push(`EXISTS (SELECT 1 FROM opportunities o WHERE o.contact_id = ${a}.id AND ${visible(actor, 'opportunity', 'o', p)})`);
  } else if (entity === 'company' && !write) {
    ors.push(`EXISTS (SELECT 1 FROM opportunities o WHERE o.company_id = ${a}.id AND ${visible(actor, 'opportunity', 'o', p)})`);
    ors.push(`EXISTS (SELECT 1 FROM contact_companies cc JOIN contacts c ON c.id = cc.contact_id WHERE cc.company_id = ${a}.id AND (${visible(actor, 'contact', 'c', p)}))`);
  }
  return `(${org} AND (${ors.join(' OR ')}))`;
}

export function reassignRule(actor: Actor): 'any' | 'scope' | 'self' {
  return actor.role === 'admin' ? 'any' : actor.role === 'sales_manager' ? 'scope' : 'self';
}
