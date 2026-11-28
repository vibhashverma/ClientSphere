import type { Db } from '../db/pool.js';
import type { Actor, Entity } from './visibility.js';

/** Fields whose disclosure is written to sensitive_access_logs. */
export const SENSITIVE: Record<string, string[]> = { contact: ['phone', 'personal_phone'], opportunity: ['amount'] };

export async function hiddenFields(db: Db, actor: Actor, entity: Entity): Promise<Set<string>> {
  const r = await db.query('SELECT field FROM field_restrictions WHERE organization_id=$1 AND entity=$2 AND hidden_for_role=$3', [actor.orgId, entity, actor.role]);
  return new Set(r.rows.map((x) => x.field));
}
export function strip<T extends Record<string, unknown>>(row: T, hidden: Set<string>): T {
  if (!hidden.size) return row;
  return Object.fromEntries(Object.entries(row).filter(([k]) => !hidden.has(k))) as T;
}
export function sensitiveShown(entity: Entity, hidden: Set<string>): string[] {
  return (SENSITIVE[entity] ?? []).filter((f) => !hidden.has(f));
}
