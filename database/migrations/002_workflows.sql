-- Imports, dedupe/merge, automation, integrations, notifications, jobs.
CREATE TABLE imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  created_by uuid NOT NULL,
  filename text NOT NULL,
  file_sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'previewed' CHECK (status IN ('previewed','committed','failed')),
  summary jsonb NOT NULL,
  committed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, created_by) REFERENCES users(organization_id, id),
  UNIQUE (organization_id, id)
);
-- same file content cannot be committed twice in one org
CREATE UNIQUE INDEX imports_committed_file_uq ON imports (organization_id, file_sha256) WHERE status = 'committed';
CREATE TABLE import_rows (
  import_id uuid NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  line integer NOT NULL,
  data jsonb NOT NULL,
  outcome text NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending','created','skipped_duplicate','error')),
  lead_id uuid,
  PRIMARY KEY (import_id, line)
);
CREATE TABLE import_errors (
  import_id uuid NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  line integer NOT NULL, field text NOT NULL, message text NOT NULL
);

CREATE TABLE merge_history (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  entity text NOT NULL CHECK (entity IN ('contact','company')),
  survivor_id uuid NOT NULL,
  merged_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  moved jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity, merged_id)
);

CREATE TABLE automation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  trigger_event text NOT NULL CHECK (trigger_event IN ('lead.created','lead.updated','opportunity.created','opportunity.stage_changed','contact.created')),
  conditions jsonb NOT NULL DEFAULT '[]',
  actions jsonb NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  max_depth integer NOT NULL DEFAULT 3 CHECK (max_depth BETWEEN 1 AND 10),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);
CREATE TYPE exec_state AS ENUM ('pending','running','succeeded','failed','dead','skipped_loop','cancelled');
CREATE TABLE automation_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  event_id uuid NOT NULL,           -- the source event; (rule,event) is the duplicate-event guard
  entity text NOT NULL,
  record_id uuid NOT NULL,
  depth integer NOT NULL DEFAULT 0,
  state exec_state NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),   -- delayed follow-ups / backoff use a future run_at
  locked_until timestamptz,
  last_error text,
  steps jsonb NOT NULL DEFAULT '[]',          -- per-action results; completed steps are skipped on retry
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  FOREIGN KEY (organization_id, rule_id) REFERENCES automation_rules(organization_id, id) ON DELETE CASCADE,
  UNIQUE (rule_id, event_id)
);
CREATE INDEX ON automation_executions (state, run_at);
CREATE INDEX ON automation_executions (organization_id, record_id, created_at);

CREATE TABLE consent_records (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  email citext NOT NULL,
  channel text NOT NULL DEFAULT 'email',
  granted boolean NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON consent_records (organization_id, email, channel, id DESC);

CREATE TABLE integration_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  kind text NOT NULL CHECK (kind IN ('email_sandbox','calendar_sandbox','telephony_mock','lead_capture')),
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','degraded','disconnected')),
  api_key_hash text,
  webhook_secret text,
  last_event_at timestamptz,
  last_error text,
  UNIQUE (organization_id, kind)
);
CREATE TABLE email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  to_email citext NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','blocked_no_consent','failed')),
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key)
);
CREATE TABLE calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL, owner_id uuid NOT NULL, title text NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  related_type text, related_id uuid
);
CREATE TABLE webhook_events (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  provider text NOT NULL,
  external_id text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, provider, external_id)   -- duplicate delivery guard
);
CREATE TABLE lead_capture_submissions (
  id bigserial PRIMARY KEY,
  organization_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  lead_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key)
);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  message text NOT NULL,
  related_type text, related_id uuid,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON notifications (user_id, read_at, created_at DESC);
