# ARCHITECTURE

## Services and data ownership
```mermaid
flowchart LR
  B[Browser] -->|HTTPS| W[Next.js web :3100]
  W -->|/api/v1 rewrite| A[Express API :4200]
  A -->|SQL| P[(PostgreSQL)]
  A -->|visible rows only, X-Service-Token| F[FastAPI intelligence :8200]
  WK[Worker] -->|SQL claim FOR UPDATE SKIP LOCKED| P
  EXT[External lead form / telephony webhook] -->|API key / HMAC| A
```
| Service | Owns | Notes |
|---|---|---|
| Express API | **all** CRM business data (only writer) | auth, RBAC, visibility, audit, workflows |
| PostgreSQL | system of record | constraints are the last line of defence |
| FastAPI | nothing (stateless) | CSV preview/normalize/score/dedupe, conversion, velocity, forecast, lead priority |
| Worker | nothing | runs `automation_executions` through the same code as the API |
| Next.js | nothing | UI; no business rules |

## Authorization flow (every read/write)
`JWT -> user row (role, tenant, is_active from DB) -> role scope (org|team|own|none) -> ownership / team hierarchy (cs_scope_users) -> record_shares -> opportunity team -> indirect reach (contact/company via visible opportunity) -> field restrictions (strip) -> sensitive-access log`. One SQL fragment generator (`policies/visibility.ts`) is used by detail, list, search, count, timeline, relationship lists and analytics inputs. Unauthorized detail requests return 404 (no existence leak). See docs/security/visibility.md.

## Data flow: lead to forecast
```mermaid
sequenceDiagram
  participant U as Marketing user
  participant A as Express
  participant F as FastAPI
  participant D as Postgres
  U->>A: POST /imports/preview (csv_text)
  A->>F: /v1/import/preview (service token)
  F-->>A: valid rows + scores + line-numbered errors
  A->>D: import + rows (tx)
  U->>A: POST /imports/:id/commit
  A->>D: lock import row, insert leads, mark committed (unique file hash)
  Note over A,D: lead.created event row inserted in same tx (outbox)
  participant W as Worker
  W->>D: claim execution, run steps, record step results
  U->>A: GET /analytics/forecast
  A->>D: visible opportunities only
  A->>F: stages + visible opportunities
  F-->>A: exact-decimal forecast
```

## ER diagram (core)
```mermaid
erDiagram
  organizations ||--o{ users : has
  organizations ||--o{ teams : has
  teams ||--o{ team_members : has
  users ||--o{ team_members : in
  teams ||--o{ teams : parent
  contacts }o--o{ companies : contact_companies
  users ||--o{ contacts : owns
  users ||--o{ companies : owns
  users ||--o{ leads : owns
  pipelines ||--o{ pipeline_stages : has
  pipeline_stages ||--o{ stage_transitions : allows
  opportunities }o--|| pipeline_stages : at
  opportunities }o--o| contacts : about
  opportunities }o--o| companies : for
  opportunities ||--o{ opportunity_team_members : collaborators
  users ||--o{ opportunity_team_members : joins
  opportunities ||--o{ opportunity_stage_history : history
  activities }o--|| users : owner
  record_shares }o--|| users : grants
  automation_rules ||--o{ automation_executions : runs
  imports ||--o{ import_rows : has
  imports ||--o{ import_errors : has
```
Every business table carries `organization_id`; child foreign keys are composite `(organization_id, id)` so a row can never reference another tenant's parent.

## Integrity and concurrency decisions
- `contacts_email_uq` (partial unique per org) = duplicate-contact guard; `one_primary_company` partial unique = single primary; `contact_companies` PK(contact, company) = no duplicate links.
- Optimistic concurrency: `version` column; `PATCH` needs `version`; mismatch -> 409. Row locks (`FOR UPDATE`) serialise link edits, merges (locked in id order to avoid deadlocks), conversions, import commits.
- Merges and relationship changes are transactions; merged rows keep `merged_into` and an entry in `merge_history`.
- Automation: UNIQUE(rule_id, event_id) duplicate-event guard; step results stored with the effect in the same transaction; loop guards (depth, causal-chain cycle, per-record rate); backoff retries; `dead` after 5 attempts; admin requeue.
- Reporting columns `max_stage_position`, `stage_changed_at` maintained by trigger (migration 003, INC-5).
- Money: `NUMERIC(14,2)`, strings over JSON, `Decimal` in Python.

## Failure behaviour
FastAPI down -> API returns 503 `analytics_unavailable` (one retry, 8 s timeout; analytics calls are pure so retry is safe). Worker crash -> expired `locked_until` lets another worker reclaim. Duplicate webhook -> 200 `duplicate:true`. API shutdown: SIGTERM drains and closes pool.
