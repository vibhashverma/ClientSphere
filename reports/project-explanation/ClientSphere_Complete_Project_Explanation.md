# ClientSphere: Complete Project Explanation

Enterprise CRM, Sales Pipeline and Workflow Automation Platform. Written 2026-11-28; deployment sections updated 2026-12-06. Live URL: https://clientsphere-qfapu.eastasia.cloudapp.azure.com

**Evidence labels used throughout:** **[Verified]** = executed on the authoring machine and output saved under `evidence/`; **[Sandbox/Mock]** = implemented against a local stand-in, not a real external service; **[Not executed]** = code or configuration exists but was never run here.

## 1. Executive summary

ClientSphere lets sales teams manage leads, contacts, companies, opportunities, pipelines, tasks, calls, emails and follow-ups, with managers getting forecasts and auditability across their teams. It is multi-tenant: each organization's data is isolated by an `organization_id` on every row, enforced in SQL predicates and composite foreign keys.

What exists and works (**[Verified]**): a Next.js UI, an Express REST API (the only writer of CRM data), a FastAPI intelligence service, a Postgres-backed automation worker, 3 migrations, 78 API tests, 24 Python tests and 7 end-to-end browser tests, all passing on this machine.

Since 2026-12-06 the system also runs in Docker on an Azure VM with HTTPS **[Verified]**. What does **not** exist or was **not** verified: GitHub Actions runs, staging, off-host backups, monitoring, Redis usage, BullMQ, Row-Level Security, several admin screens, a coverage report. Section 26 lists every known gap. This project is therefore **partially complete**: it should not be read as a finished 15-assessment submission.

## 2. Requirements and roles

The source of truth is the assessment handbook (15 mandatory assessments, capstone, non-functional requirements, 1,500-point scoring). Roles implemented: sales representative, sales manager, marketing user, support user, CRM administrator.

| Role | Leads | Contacts | Companies | Opportunities | Notable permissions |
|---|---|---|---|---|---|
| Admin | org | org | org | org | rules, integrations, audit, shares, field restrictions, pipelines |
| Sales manager | team subtree | team subtree | team subtree | team subtree | assign leads, merge duplicates, manage opportunity team, share records in scope, import |
| Sales rep | own | own | own | own and collaborating | convert own leads |
| Marketing | org | org | org | none | import, create leads and contacts |
| Support | none | org | org | none | log activities only; phone and amount fields hidden |

## 3. Architecture

![Architecture](diagrams/architecture.png)

Express owns all CRM data. FastAPI is stateless: Express applies visibility rules first and sends only the rows the caller may see, so analytics cannot leak restricted records. The worker claims automation executions from Postgres using `FOR UPDATE SKIP LOCKED`. **[Verified]** by the API test suite, which starts a real FastAPI process.

## 4. Technology stack

| Layer | Used | Why |
|---|---|---|
| Frontend | Next.js 15 App Router, React 19, TypeScript, Tailwind, TanStack Query, zod | typed, accessible, matches the handbook |
| API | Node 22, Express 4, zod, `pg` (hand-written SQL), JWT, bcryptjs | explicit SQL makes tenant and visibility predicates visible; an ORM would hide them |
| Python | FastAPI, Pydantic, pytest | bounded processing and analytics service |
| Database | PostgreSQL 18 | constraints, partial unique indexes, row locks |
| Queue | Postgres table queue | transactional outbox; **BullMQ/Redis were not implemented** |
| Tests | vitest, supertest, pytest, Playwright | |
| DevOps | Dockerfiles, compose, GitHub Actions | **[Not executed]** |

## 5. Project structure

`apps/api` (modules, policies, docs generator), `apps/web` (app router pages), `apps/intelligence` (FastAPI), `apps/lead-processing` (pure Python library), `apps/worker`, `database/migrations`, `docs`, `evidence/assessment-NN`, `e2e`, `scripts`, `docker`, `.github`.

## 6. Database

![ER overview](diagrams/er.png)

Tables (37 after migration 003) include organizations, users, teams, team_members, contacts, companies, contact_companies (many-to-many), leads, pipelines, pipeline_stages, stage_transitions, opportunities, opportunity_team_members, opportunity_stage_history, activities, record_shares, field_restrictions, custom field tables (unused), audit_logs, sensitive_access_logs, imports, import_rows, import_errors, merge_history, automation_rules, automation_executions, consent_records, integration_connections, email_outbox, calendar_events, webhook_events, lead_capture_submissions, notifications, idempotency_keys (unused).

Key integrity rules **[Verified by tests]**: composite `(organization_id, id)` foreign keys; partial unique index on contact email per organization; at most one primary company per contact; unique `(contact, company)`; `version` column for optimistic concurrency; unique `(rule_id, event_id)` for automation duplicate events; unique `(organization_id, file_sha256)` for committed imports. Money is `NUMERIC(14,2)`. Custom fields use a typed-value EAV design; the tables exist but no API or UI uses them yet.

## 7. Authentication and authorization

Login returns a 15-minute JWT access token and sets an HttpOnly refresh cookie (`Path=/`). Refresh tokens are stored hashed, rotate on every use, and reuse of an old token revokes the whole session family. **[Verified]** Role and tenant are re-read from the database on every request, so disabling a user takes effect immediately.

![Authorization pipeline](diagrams/authorization.png)

One SQL fragment generator (`policies/visibility.ts`) serves detail, list, search, filters, counts, timelines, relationship lists and analytics inputs. Detail requests for invisible records return 404. Field restrictions are stripped from responses and rejected on write. Disclosure of phone numbers and deal amounts is written to `sensitive_access_logs`. Tests cover cross-tenant access, forged owner and organization ids, other teams' records, removed collaborators, and restricted-field leakage. **[Verified]** There are no export or outgoing-webhook paths yet, so those paths are untested. Tenant isolation is application-layer; **there is no PostgreSQL RLS**.

## 8. Frontend

Pages **[Verified by Playwright]**: login (schema validation), role-based navigation, dashboard, leads (search, filter, pagination, convert, assign), contacts, contact profile (multi-company relationship view, make primary, unlink, edit with conflict message, timeline), company profile, pipeline Kanban (drag or keyboard Move-to menu; server rejects invalid transitions), opportunity detail (team, history, timeline), CSV import wizard, forecast, and admin pages for automation, integrations and audit.

![Rep dashboard](../../evidence/assessment-01/rep-dashboard.png)
![Contact with several companies](../../evidence/assessment-01/contact-multi-company-view.png)
![Rejected stage transition](../../evidence/assessment-01/pipeline-kanban-rejected-transition.png)
![Concurrent edit conflict](../../evidence/assessment-01/concurrent-edit-conflict.png)

Not built: lead and company detail pages with full profiles, user/team/role/pipeline/custom-field/sharing/field-restriction admin screens, notifications UI, rep performance dashboards, React Testing Library component tests.

## 9. Backend

Express modules: `auth`, `records` (generic CRUD with visibility, field stripping, versioning, audit), `relationships` (links, opportunity team, transitions), `activities`, `workflows` (pipelines, lead assign and convert, merge, analytics proxy, imports), `automation`, `integrations`, `admin`. Responses use `{data, meta}` and errors `{error:{code,message,request_id,details}}`; stack traces are never returned. Every request has an `x-request-id`; `/health`, `/ready` and `/metrics` exist.

## 10. Python lead processing

`apps/lead-processing`: CSV parsing with a 5 MB / 10,000-row limit, UTF-8 only, line-numbered errors, header mapping suggestions; normalization of email, phone, names, domains and company keys; duplicate candidate detection (exact email/phone, fuzzy name within the same company, blocked by company key and surname prefix, deterministic output); rule-based, configurable, explainable lead scoring. **This is not machine learning.** **[Verified]** 15 pytest tests. Benchmark (10,000 rows): parse 0.68 s, duplicate detection 3.1 s, scoring 0.23 s, 199 of 199 planted duplicate rows found. The large candidate count in that benchmark is an artifact of synthetic similar names.

## 11. FastAPI sales intelligence

Endpoints (service-token protected): import preview, dedupe candidates, lead scoring, pipeline conversion, sales velocity, forecast, lead priority; `/health` and `/ready`. Formulas are documented at the top of `app/analytics.py`: win rate = won / (won + lost); velocity = open count x average won amount x win rate / average cycle days; forecast weights open deals by the current stage probability and groups them into commit (>= 75), best case (50-74) and pipeline. Money is `Decimal` and serialised as strings. **[Verified]** 9 pytest tests and a 20,000-opportunity benchmark (about 0.7 s per endpoint, sums cross-checked). No quotas or forecast snapshots.

## 12. Workflow automation engine

![Automation states](diagrams/automation.png)

Triggers: lead created or updated, contact created, opportunity created or stage changed. Conditions: eq, neq, gt, lt, contains. Actions: create task, notify, assign owner, update field, send sandbox email, wait (delayed follow-up). Executions are inserted in the same transaction as the triggering change. Duplicate events are blocked by a unique key. Loop safeguards: depth limit, a rule may not appear twice in a causal chain, and a per-record rate limit. Failures retry with exponential backoff and end as `dead` after five attempts; deterministic step errors become `failed`; admins can requeue. Completed steps are skipped on retry. **[Verified]** tests include a self-triggering rule, two rules triggering each other, delayed resume, retries to dead and requeue, concurrent workers, and recovery from a crashed worker.

## 13. Integrations

| Integration | Status |
|---|---|
| Public lead capture (API key, Idempotency-Key, rate limit, consent record) | real code, tested locally **[Verified]** |
| Telephony webhook (HMAC-SHA256, 5-minute replay window, duplicate event ids) | real verification code, called only by tests with a self-generated secret **[Sandbox/Mock]** |
| Email | **[Sandbox/Mock]** database outbox; consent checked; idempotent |
| Calendar | **[Sandbox/Mock]** local table with overlap check |

No external credentials were used and no real provider was contacted.

## 14. Core workflows

Lead capture or import -> scoring -> duplicate check -> assignment (manager) -> conversion (one transaction creates contact, company, link, opportunity; second conversion rejected) -> stage transitions (allowed transitions table) with history -> activities and follow-ups -> automation -> forecast from visible deals. Merging contacts or companies moves links, opportunities, activities and shares into the survivor, keeps one primary company, writes merge history, and locks rows in id order so opposite concurrent merges cannot deadlock **[Verified]**.

## 15. Security and the capstone

Capstone: a contact may belong to several companies, and several representatives may collaborate on an opportunity. Verified behaviours: collaborator sees the opportunity and, indirectly, its contact and company; removing the collaborator removes all of that access immediately; a manager cannot share or merge records outside her team; concurrent "make primary" requests leave exactly one primary and no duplicate rows; concurrent creates of one email yield exactly one row; archiving a contact keeps its links; forged ids return 404 or 400 without leaking whether the record exists.

## 16. API documentation

`docs/api/openapi.json` and a Postman collection are generated from one route table; a test fails if a registered route is undocumented or a documented route does not exist **[Verified]**. Request and response schemas are generic (`object`); detailed schemas are not documented. No Swagger UI page is served by Express (FastAPI serves its own `/docs`).

## 17. Testing

| Suite | Result |
|---|---|
| API (vitest, supertest, real Postgres, real FastAPI) | 78 passed |
| lead-processing pytest | 15 passed |
| intelligence pytest | 9 passed |
| Playwright e2e on the running UI | 7 passed |
| Backup and restore | 37 tables, all row counts match |

Not done: coverage report, React Testing Library tests, security scanning runs, load tests beyond the benchmarks.

## 18. Local setup (Windows PowerShell, no Docker)

See `README.md`. In short: `npm install`, create the project-local Postgres cluster, `npm run db:migrate`, `npm run db:seed`, start API, FastAPI, web and worker, then run the test commands. All demo users use the synthetic password `Demo#Pass123`.

## 19. Docker, Git and CI/CD

Docker images were built and run on the Azure VM **[Verified]** after fixing defects that only a real run or careful review would expose: the API bound to localhost inside its container, migrate and seed scripts would silently do nothing on Linux, binary paths were wrong and the migrate container lacked a required secret. The repository is on GitHub. The first GitHub Actions runs of the CI and Release workflows both failed and have not been diagnosed; there is no branch protection or pull-request review.

## 20. Deployment

**[Verified]** on 2026-12-06: https://clientsphere-qfapu.eastasia.cloudapp.azure.com. One Azure VM (Standard_B2ats_v2, East Asia), Docker Compose, Caddy with a Let's Encrypt certificate, HTTP redirected to HTTPS, database and internal services not reachable from outside, 7 of 7 browser tests against the live URL, automation executed by the live worker, backup with restore validation (37 tables), and recovery after a VM restart. Gaps: manual deployment, no staging, no off-host backup, no external monitoring, no rehearsed rollback. The demo logins, including the administrator, are public by the owner's choice; data is synthetic.

## 21. Assessment completion

| # | Assessment | Status |
|---|---|---|
| 01 | Frontend | Partially complete, verified |
| 02 | Backend APIs | Partially complete, verified |
| 03 | Relational model | Partially complete |
| 04 | Access control | Complete for existing read paths, verified |
| 05 | Python lead processing | Complete as library and HTTP, verified |
| 06 | FastAPI intelligence | Complete, verified |
| 07 | Automation engine | Complete, verified (Postgres queue, not BullMQ) |
| 08 | Integrations | Partially complete (sandbox/mock) |
| 09 | Docker | Complete, verified on the Azure VM |
| 10 | Git collaboration | Partially complete |
| 11 | CI/CD | Not completed, first runs failed |
| 12 | Test strategy | Partially complete |
| 13 | API documentation | Complete (generated, sync-tested), generic schemas |
| 14 | Production deployment | Partially complete, verified live |
| 15 | Incident simulation | Complete as simulation; one real measured defect |

## 22. Demo

`videos/final-demo/ClientSphere_Project_Demo.webm`: a 3 minute 51 second recording of the running application with captions, covering login and session reload, lead conversion, multi-company contacts, activity timeline, concurrent-edit conflict, Kanban with a rejected transition, forecast, support restrictions, CSV import, manager assignment, integrations, automation with a delayed follow-up, audit logs, API documentation, test evidence and the final status. It is shorter than the 8-15 minutes suggested, **it is WebM rather than MP4** because no MP4 encoder exists on this machine, and the capstone sharing and field-restriction administration screens are not shown because they have no UI.

## 23. Incident reports

Details in `docs/incidents/RCA.md`. The five incidents are simulated. Regression tests pass for duplicate imports, wrong assignment, failed automation and forecast accuracy. For slow reporting, EXPLAIN ANALYZE on 6,000 synthetic deals with stale statistics measured: original query 105 ms; my first fix (aggregate and join) **18,170 ms, a regression I introduced**; shipped fix (trigger-maintained `max_stage_position` and `stage_changed_at`, migration 003) 25 ms with identical results.

## 24. Challenges and solutions

- A SQL type inference bug in the automation event insert was found only because the tests ran against a real database.
- The first performance fix made reporting about 170 times slower under stale statistics; measuring both variants exposed it.
- A circular import between modules (records and automation) was resolved by moving shared helpers to `common.ts`.
- The shell tooling repeatedly mangled heredocs and PowerShell 5.1 re-encoded files, corrupting two non-ASCII characters; both were found and repaired.
- Docker, GitHub and cloud access were unavailable during the build; Docker and deployment were verified later on Azure.

## 25. Limitations (complete list)

CI/CD not verified; no staging, off-host backup or monitoring; public demo logins on the live site; Redis and BullMQ unused; no RLS; no exports; no metrics beyond simple counters and no tracing; sandbox email, calendar and telephony; custom fields, idempotency keys table, quotas and forecast snapshots unused or missing; missing admin and profile screens; no React Testing Library tests; no coverage report; in-process rate limiting (single node only); login throttle in memory; demo video is 3:51 WebM; Git history is mostly one branch; refresh cookie is not `Secure` outside production.

## 26. Future improvements

Verify CI and automate deployment, add RLS as defence in depth, move rate limiting and queues to Redis if horizontal scale is needed, add the missing admin screens and custom-field API, add forecast snapshots and quotas, add export endpoints with the same visibility rules, add tracing and alerting.

## 27. Interview preparation

**30-second pitch.** ClientSphere is a multi-tenant CRM where the hard part is not the screens but making sure every query, aggregate and timeline only returns what the caller may see, while keeping relationships like contacts in several companies consistent under concurrency.

**2 minutes.** Express is the only writer. One module generates the visibility SQL (role scope, ownership, team tree, shares, opportunity team, indirect reach) and every read path uses it. Postgres enforces the invariants that must never break: one primary company, no duplicate contact email, tenant-safe foreign keys. Writes use transactions, row locks and a version column. Automation is a transactional outbox processed by workers with idempotent steps and loop guards. FastAPI does analytics on already-filtered data.

**5 minutes: browser to database and back.** The user drags a card; the browser POSTs `/api/v1/opportunities/:id/transition` through the Next.js rewrite. Express assigns a request id, verifies the JWT, loads the user's role and tenant, locks the opportunity row with the visibility predicate (404 if invisible), compares the version (409 if stale), checks `stage_transitions` (422 if disallowed), updates the stage (a trigger refreshes reporting columns), inserts history and an audit row, and inserts a `stage_changed` automation event, all in one transaction. The JSON response is stripped of hidden fields; TanStack Query refetches the board.

**Likely questions.** Why raw SQL? Visibility must be explicit and reviewable. Why Postgres as a queue? Transactional with the data change; limitation: not horizontally optimised. How are leaks prevented in aggregates? The same predicate feeds the analytics query before FastAPI sees anything. What would you change first? Add RLS and run the Docker and CI paths, which were never executed. What was your biggest mistake? A performance fix that was 170 times slower under stale statistics, caught by measuring.

## 28. Conclusion

ClientSphere has a solid, tested core for access control, relationship integrity, automation and analytics. It is not a complete answer to the 15-assessment handbook: CI/CD is unverified, deployment is only partly complete, several UI and admin features are missing, and Redis was not used. The evidence folders and this document label which claims are verified and which are not.
