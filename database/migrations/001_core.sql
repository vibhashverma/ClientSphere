CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE user_role AS ENUM ('sales_rep','sales_manager','marketing','support','admin');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  email citext NOT NULL,
  full_name text NOT NULL,
  password_hash text NOT NULL,
  role user_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, email),
  UNIQUE (organization_id, id)
);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON refresh_tokens (user_id);
CREATE INDEX ON refresh_tokens (family_id);

CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  parent_team_id uuid,
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, name),
  FOREIGN KEY (organization_id, parent_team_id) REFERENCES teams(organization_id, id)
);

CREATE TABLE team_members (
  team_id uuid NOT NULL,
  user_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  is_manager boolean NOT NULL DEFAULT false,
  PRIMARY KEY (team_id, user_id),
  FOREIGN KEY (organization_id, team_id) REFERENCES teams(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX ON team_members (user_id);

-- Users visible to a manager: self + members of managed teams and all descendant teams.
CREATE FUNCTION cs_scope_users(uid uuid) RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
  WITH RECURSIVE t AS (
    SELECT team_id FROM team_members WHERE user_id = uid AND is_manager
    UNION
    SELECT c.id FROM teams c JOIN t ON c.parent_team_id = t.team_id
  )
  SELECT uid
  UNION
  SELECT tm.user_id FROM team_members tm JOIN t ON tm.team_id = t.team_id
$$;

CREATE TABLE companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  owner_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
  domain citext,
  industry text,
  annual_revenue numeric(16,2) CHECK (annual_revenue >= 0),
  archived_at timestamptz,
  merged_into uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, owner_id) REFERENCES users(organization_id, id)
);
CREATE UNIQUE INDEX companies_domain_uq ON companies (organization_id, domain) WHERE domain IS NOT NULL AND archived_at IS NULL AND merged_into IS NULL;
CREATE INDEX ON companies (organization_id, owner_id);

CREATE TABLE contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  owner_id uuid NOT NULL,
  first_name text NOT NULL,
  last_name text NOT NULL,
  email citext,
  phone text,
  personal_phone text,
  title text,
  archived_at timestamptz,
  merged_into uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, owner_id) REFERENCES users(organization_id, id)
);
-- dedup key: same normalized email in an org among live records
CREATE UNIQUE INDEX contacts_email_uq ON contacts (organization_id, email) WHERE email IS NOT NULL AND archived_at IS NULL AND merged_into IS NULL;
CREATE INDEX ON contacts (organization_id, owner_id);
CREATE INDEX ON contacts (organization_id, last_name, first_name);

CREATE TABLE contact_companies (
  organization_id uuid NOT NULL,
  contact_id uuid NOT NULL,
  company_id uuid NOT NULL,
  role_title text,
  is_primary boolean NOT NULL DEFAULT false,
  start_date date,
  end_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, company_id),
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  FOREIGN KEY (organization_id, contact_id) REFERENCES contacts(organization_id, id),
  FOREIGN KEY (organization_id, company_id) REFERENCES companies(organization_id, id)
);
CREATE UNIQUE INDEX one_primary_company ON contact_companies (contact_id) WHERE is_primary;
CREATE INDEX ON contact_companies (company_id);

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  owner_id uuid NOT NULL,
  first_name text NOT NULL,
  last_name text NOT NULL,
  email citext,
  phone text,
  company_name text,
  source text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','working','qualified','converted','disqualified')),
  score integer NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
  converted_contact_id uuid,
  converted_opportunity_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, owner_id) REFERENCES users(organization_id, id)
);
CREATE INDEX ON leads (organization_id, owner_id, status);
CREATE INDEX ON leads (organization_id, email);

CREATE TABLE pipelines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, name)
);
CREATE TABLE pipeline_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  pipeline_id uuid NOT NULL,
  name text NOT NULL,
  position integer NOT NULL,
  probability integer NOT NULL CHECK (probability BETWEEN 0 AND 100),
  is_won boolean NOT NULL DEFAULT false,
  is_lost boolean NOT NULL DEFAULT false,
  CHECK (NOT (is_won AND is_lost)),
  UNIQUE (pipeline_id, position),
  UNIQUE (pipeline_id, name),
  UNIQUE (pipeline_id, id),
  FOREIGN KEY (organization_id, pipeline_id) REFERENCES pipelines(organization_id, id) ON DELETE CASCADE
);
CREATE TABLE stage_transitions (
  pipeline_id uuid NOT NULL,
  from_stage_id uuid NOT NULL,
  to_stage_id uuid NOT NULL,
  PRIMARY KEY (from_stage_id, to_stage_id),
  CHECK (from_stage_id <> to_stage_id),
  FOREIGN KEY (pipeline_id, from_stage_id) REFERENCES pipeline_stages(pipeline_id, id) ON DELETE CASCADE,
  FOREIGN KEY (pipeline_id, to_stage_id) REFERENCES pipeline_stages(pipeline_id, id) ON DELETE CASCADE
);

CREATE TABLE opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  owner_id uuid NOT NULL,
  name text NOT NULL,
  pipeline_id uuid NOT NULL,
  stage_id uuid NOT NULL,
  amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  expected_close_date date,
  contact_id uuid,
  company_id uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, owner_id) REFERENCES users(organization_id, id),
  FOREIGN KEY (organization_id, pipeline_id) REFERENCES pipelines(organization_id, id),
  FOREIGN KEY (pipeline_id, stage_id) REFERENCES pipeline_stages(pipeline_id, id),
  FOREIGN KEY (organization_id, contact_id) REFERENCES contacts(organization_id, id),
  FOREIGN KEY (organization_id, company_id) REFERENCES companies(organization_id, id)
);
CREATE INDEX ON opportunities (organization_id, owner_id);
CREATE INDEX ON opportunities (organization_id, pipeline_id, stage_id);

CREATE TABLE opportunity_team_members (
  organization_id uuid NOT NULL,
  opportunity_id uuid NOT NULL,
  user_id uuid NOT NULL,
  team_role text NOT NULL DEFAULT 'collaborator',
  split_percent numeric(5,2) CHECK (split_percent BETWEEN 0 AND 100),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (opportunity_id, user_id),
  FOREIGN KEY (organization_id, opportunity_id) REFERENCES opportunities(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id)
);
CREATE INDEX ON opportunity_team_members (user_id);

CREATE TABLE opportunity_stage_history (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  opportunity_id uuid NOT NULL,
  from_stage_id uuid,
  to_stage_id uuid NOT NULL,
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON opportunity_stage_history (opportunity_id, changed_at);

CREATE TYPE activity_type AS ENUM ('task','call','email','meeting','note');
CREATE TABLE activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  type activity_type NOT NULL,
  subject text NOT NULL,
  body text,
  owner_id uuid NOT NULL,
  due_at timestamptz,
  completed_at timestamptz,
  related_type text NOT NULL CHECK (related_type IN ('lead','contact','company','opportunity')),
  related_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, owner_id) REFERENCES users(organization_id, id)
);
CREATE INDEX ON activities (organization_id, related_type, related_id, created_at DESC);
CREATE INDEX ON activities (organization_id, owner_id, due_at) WHERE completed_at IS NULL;

CREATE TABLE record_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  entity text NOT NULL CHECK (entity IN ('lead','contact','company','opportunity')),
  record_id uuid NOT NULL,
  shared_with_user_id uuid,
  shared_with_team_id uuid,
  access text NOT NULL DEFAULT 'read' CHECK (access IN ('read','write')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((shared_with_user_id IS NOT NULL) <> (shared_with_team_id IS NOT NULL))
);
CREATE INDEX ON record_shares (organization_id, entity, record_id);

-- Field restrictions: a role listed here cannot see the field of the entity.
CREATE TABLE field_restrictions (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  entity text NOT NULL,
  field text NOT NULL,
  hidden_for_role user_role NOT NULL,
  PRIMARY KEY (organization_id, entity, field, hidden_for_role)
);

CREATE TABLE custom_field_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  entity text NOT NULL CHECK (entity IN ('lead','contact','company','opportunity')),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,40}$'),
  label text NOT NULL,
  data_type text NOT NULL CHECK (data_type IN ('text','number','date','boolean')),
  required boolean NOT NULL DEFAULT false,
  UNIQUE (organization_id, entity, key),
  UNIQUE (organization_id, id)
);
CREATE TABLE custom_field_values (
  organization_id uuid NOT NULL,
  definition_id uuid NOT NULL,
  record_id uuid NOT NULL,
  value_text text, value_number numeric, value_date date, value_bool boolean,
  PRIMARY KEY (definition_id, record_id),
  FOREIGN KEY (organization_id, definition_id) REFERENCES custom_field_definitions(organization_id, id) ON DELETE CASCADE
);
CREATE INDEX ON custom_field_values (organization_id, definition_id, value_text);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_id uuid,
  entity text NOT NULL,
  record_id uuid,
  action text NOT NULL,
  changes jsonb,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_logs (organization_id, entity, record_id, created_at DESC);

CREATE TABLE sensitive_access_logs (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  entity text NOT NULL,
  record_id uuid,
  fields text[] NOT NULL,
  channel text NOT NULL,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON sensitive_access_logs (organization_id, created_at DESC);

CREATE TABLE idempotency_keys (
  organization_id uuid NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response jsonb,
  status_code integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, key)
);
