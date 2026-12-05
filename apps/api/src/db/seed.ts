import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';

export const DEMO_PASSWORD = 'Demo#Pass123'; // synthetic demo credential, local/dev only

export interface Seeded { [k: string]: string }

/** Wipes ClientSphere data and inserts synthetic demo data. Returns ids by key. Never run against production. */
export async function seedDemo(): Promise<Seeded> {
  const ids: Seeded = {};
  const hash = bcrypt.hashSync(DEMO_PASSWORD, 8);
  const c = await pool.connect();
  const one = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].id as string;
  try {
    await c.query('BEGIN');
    await c.query(`TRUNCATE organizations, users, refresh_tokens, teams, team_members, companies, contacts, contact_companies, leads, pipelines, pipeline_stages,
      stage_transitions, opportunities, opportunity_team_members, opportunity_stage_history, activities, record_shares, field_restrictions, custom_field_definitions,
      custom_field_values, audit_logs, sensitive_access_logs, idempotency_keys, imports, import_rows, import_errors, merge_history, automation_rules,
      automation_executions, consent_records, integration_connections, email_outbox, calendar_events, webhook_events, lead_capture_submissions, notifications CASCADE`);
    for (const [key, name] of [['acme', 'Acme Corp (synthetic)'], ['globex', 'Globex Inc (synthetic)']]) ids['org_' + key] = await one('INSERT INTO organizations(name, slug) VALUES ($1,$2) RETURNING id', [name, key]);
    const user = async (key: string, org: string, email: string, name: string, role: string) => { ids[key] = await one('INSERT INTO users(organization_id,email,full_name,password_hash,role) VALUES ($1,$2,$3,$4,$5) RETURNING id', [ids['org_' + org], email, name, hash, role]); };
    await user('admin', 'acme', 'admin@acme.test', 'Ada Admin', 'admin');
    await user('maya', 'acme', 'maya@acme.test', 'Maya Manager', 'sales_manager');
    await user('nina', 'acme', 'nina@acme.test', 'Nina Manager', 'sales_manager');
    await user('raj', 'acme', 'raj@acme.test', 'Raj Rep', 'sales_rep');
    await user('sara', 'acme', 'sara@acme.test', 'Sara Rep', 'sales_rep');
    await user('tom', 'acme', 'tom@acme.test', 'Tom Rep', 'sales_rep');
    await user('mia', 'acme', 'mia@acme.test', 'Mia Marketing', 'marketing');
    await user('sam', 'acme', 'sam@acme.test', 'Sam Support', 'support');
    await user('gina', 'globex', 'gina@globex.test', 'Gina Globex', 'sales_rep');
    await user('gadmin', 'globex', 'admin@globex.test', 'Gus Globex Admin', 'admin');
    const team = async (key: string, name: string, parent: string | null) => { ids[key] = await one('INSERT INTO teams(organization_id,name,parent_team_id) VALUES ($1,$2,$3) RETURNING id', [ids.org_acme, name, parent ? ids[parent] : null]); };
    await team('team_sales', 'Sales', null); await team('team_west', 'Sales West', 'team_sales'); await team('team_east', 'Sales East', 'team_sales');
    const member = (t: string, u: string, m: boolean) => c.query('INSERT INTO team_members(team_id,user_id,organization_id,is_manager) VALUES ($1,$2,$3,$4)', [ids[t], ids[u], ids.org_acme, m]);
    await member('team_west', 'maya', true); await member('team_west', 'raj', false); await member('team_west', 'sara', false);
    await member('team_east', 'nina', true); await member('team_east', 'tom', false);
    // pipeline
    ids.pipe = await one('INSERT INTO pipelines(organization_id,name) VALUES ($1,$2) RETURNING id', [ids.org_acme, 'Standard Sales']);
    const stages: [string, number, boolean, boolean][] = [['Prospecting', 10, false, false], ['Qualified', 25, false, false], ['Proposal', 50, false, false], ['Negotiation', 75, false, false], ['Closed Won', 100, true, false], ['Closed Lost', 0, false, true]];
    for (const [i, [n, pr, w, l]] of stages.entries()) ids['stage_' + n.toLowerCase().replace(/ /g, '_')] = await one('INSERT INTO pipeline_stages(organization_id,pipeline_id,name,position,probability,is_won,is_lost) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [ids.org_acme, ids.pipe, n, i + 1, pr, w, l]);
    const S = (n: string) => ids['stage_' + n];
    const tr: [string, string][] = [['prospecting', 'qualified'], ['qualified', 'proposal'], ['proposal', 'negotiation'], ['negotiation', 'closed_won'], ['prospecting', 'closed_lost'], ['qualified', 'closed_lost'], ['proposal', 'closed_lost'], ['negotiation', 'closed_lost'], ['qualified', 'prospecting'], ['proposal', 'qualified']];
    for (const [f, t] of tr) await c.query('INSERT INTO stage_transitions(pipeline_id,from_stage_id,to_stage_id) VALUES ($1,$2,$3)', [ids.pipe, S(f), S(t)]);
    // field restrictions
    for (const [e, f, r] of [['opportunity', 'amount', 'support'], ['opportunity', 'amount', 'marketing'], ['contact', 'personal_phone', 'support'], ['contact', 'personal_phone', 'marketing'], ['contact', 'phone', 'support']])
      await c.query('INSERT INTO field_restrictions(organization_id,entity,field,hidden_for_role) VALUES ($1,$2,$3,$4)', [ids.org_acme, e, f, r]);
    // companies / contacts
    const company = async (key: string, owner: string, name: string, domain: string) => { ids[key] = await one('INSERT INTO companies(organization_id,owner_id,name,domain) VALUES ($1,$2,$3,$4) RETURNING id', [ids.org_acme, ids[owner], name, domain]); };
    await company('co_initech', 'raj', 'Initech', 'initech.test'); await company('co_umbrella', 'raj', 'Umbrella Labs', 'umbrella.test'); await company('co_hooli', 'tom', 'Hooli', 'hooli.test');
    const contact = async (key: string, owner: string, first: string, last: string, email: string, phone: string) => { ids[key] = await one('INSERT INTO contacts(organization_id,owner_id,first_name,last_name,email,phone,personal_phone) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [ids.org_acme, ids[owner], first, last, email, phone, '+15550' + phone.slice(-6)]); };
    await contact('ct_alice', 'raj', 'Alice', 'Nguyen', 'alice@initech.test', '+15551230001');
    await contact('ct_bob', 'tom', 'Bob', 'Okafor', 'bob@hooli.test', '+15551230002');
    await contact('ct_cara', 'sara', 'Cara', 'Lopez', 'cara@umbrella.test', '+15551230003');
    const link = (ct: string, co: string, primary: boolean, title: string) => c.query('INSERT INTO contact_companies(organization_id,contact_id,company_id,is_primary,role_title) VALUES ($1,$2,$3,$4,$5)', [ids.org_acme, ids[ct], ids[co], primary, title]);
    await link('ct_alice', 'co_initech', true, 'VP Engineering'); await link('ct_alice', 'co_umbrella', false, 'Advisor'); await link('ct_bob', 'co_hooli', true, 'CTO'); await link('ct_cara', 'co_umbrella', true, 'Buyer');
    const opp = async (key: string, owner: string, name: string, stage: string, amount: string, ct: string, co: string) => {
      ids[key] = await one('INSERT INTO opportunities(organization_id,owner_id,name,pipeline_id,stage_id,amount,contact_id,company_id,expected_close_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,current_date + 30) RETURNING id', [ids.org_acme, ids[owner], name, ids.pipe, S(stage), amount, ids[ct], ids[co]]);
      await c.query('INSERT INTO opportunity_stage_history(organization_id,opportunity_id,from_stage_id,to_stage_id,changed_by) VALUES ($1,$2,NULL,$3,$4)', [ids.org_acme, ids[key], S(stage), ids[owner]]);
    };
    await opp('opp_initech', 'raj', 'Initech platform deal', 'qualified', '48000.00', 'ct_alice', 'co_initech');
    await opp('opp_hooli', 'tom', 'Hooli renewal', 'proposal', '120000.50', 'ct_bob', 'co_hooli');
    await c.query('INSERT INTO opportunity_team_members(organization_id,opportunity_id,user_id,team_role) VALUES ($1,$2,$3,$4)', [ids.org_acme, ids.opp_initech, ids.sara, 'collaborator']);
    for (const [k, owner, f, l, e, co] of [['lead_1', 'raj', 'Dana', 'Whitfield', 'dana@prospect.test', 'Prospect LLC'], ['lead_2', 'tom', 'Eli', 'Park', 'eli@tomlead.test', 'Park Co'], ['lead_3', 'sara', 'Fay', 'Moreau', 'fay@leadco.test', 'LeadCo']])
      ids[k] = await one('INSERT INTO leads(organization_id,owner_id,first_name,last_name,email,company_name,source) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [ids.org_acme, ids[owner], f, l, e, co, 'web']);
    // other tenant
    ids.ct_globex = await one('INSERT INTO contacts(organization_id,owner_id,first_name,last_name,email,phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [ids.org_globex, ids.gina, 'Greta', 'Globex', 'greta@globex-customer.test', '+15559990001']);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  return ids;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { // works on Windows and Linux
  seedDemo().then(() => { console.log('seeded demo data. login password for all demo users:', DEMO_PASSWORD); return pool.end(); }).catch((e) => { console.error(e); process.exit(1); });
}
