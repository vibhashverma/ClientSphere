# PROJECT_STATUS (updated 2026-12-06)

**Deployed:** https://clientsphere-qfapu.eastasia.cloudapp.azure.com (Azure VM, manual deploy; see docs/deployment/DEPLOYMENT.md). GitHub: https://github.com/vibhashverma/ClientSphere. The sections below dated 2026-11-28 describe the build machine.

## Environment (verified)
Node 22.23, Python 3.13.5, PostgreSQL 18.4 (project-local cluster on 5460; other server on 5432 untouched), Playwright chromium installed. **Missing: Docker, gh CLI/GitHub remote, H.264 encoder (ffmpeg), cloud credentials.** A Redis exists on 6379 (another project's) but ClientSphere code does not use it.
Ports: web 3100, api 4200, intelligence 8200, postgres 5460.

## Verified results (this machine)
| Suite | Result |
|---|---|
| API (vitest + supertest, real Postgres, real FastAPI process) | 78 passed (`evidence/assessment-12/api-full-test-run.txt`) |
| lead-processing pytest | 15 passed + benchmark |
| intelligence pytest | 9 passed + benchmark |
| Playwright e2e (running UI) | 7 passed (`evidence/assessment-01/`) |
| Backup/restore validation | 37 tables, row counts match |
| web `next build` + `tsc` | pass |

## Assessment state
| # | Status | Notes |
|---|---|---|
| 01 Frontend | PART (verified) | login, dashboard, leads (convert/assign), contacts + multi-company, company, Kanban (keyboard alt), opportunity detail, timeline, import wizard, forecast, automation/audit/integrations admin. Missing: lead/company detail pages, relationship graph view, rep performance, notifications, sharing/field-restriction/teams/users/pipeline/custom-field admin screens, React Testing Library tests |
| 02 Backend APIs | PART (verified) | contacts/companies/leads/opps CRUD, links, merge, convert, assign, transitions, team, activities, pipelines (list/create), imports, automation rules, integrations, admin. Missing: custom-field API, tasks as separate resource (use activities), pipeline edit/delete, user/team admin, notifications API |
| 03 Relational model | PART | migrations 001-003; dedupe by unique indexes + merge_history; custom field tables exist but unused; no standalone dedupe-key table |
| 04 Access control | DONE for existing read paths (verified) | no exports/webhook-out paths exist; no RLS |
| 05 Python lead processing | DONE as library + HTTP (verified) | |
| 06 FastAPI intelligence | DONE (verified) | no quotas/snapshots; no ML claimed |
| 07 Automation | DONE (verified) | Postgres queue, not BullMQ/Redis |
| 08 Integrations | PART | lead capture (real), webhook HMAC (real code, mock provider), email/calendar sandbox; consent honoured |
| 09 Docker | DONE on the Azure VM (verified) | built and run there with health checks and a persistent volume; Redis container optional and not started; no staging environment |
| 10 Git collaboration | PART | on GitHub (public); CODEOWNERS (placeholder handles), PR template; no PRs, reviews or branch protection; single branch |
| 11 CI/CD | NOT WORKING | first GitHub runs of CI and Release both failed (checked 2026-12-06); not yet diagnosed |
| 12 Test strategy | PART | see table above; no coverage report |
| 13 API docs | DONE (generated, sync-tested) | OpenAPI + Postman; no Swagger UI page served by Express |
| 14 Deployment | PART (verified live) | HTTPS, DNS label, reverse proxy, private DB, backup/restore; no off-host backups, monitoring or staging |
| 15 Incidents | DONE (simulated; INC-5 measured) | docs/incidents/RCA.md |

## Honesty notes
- INC-5: my first fix was a measured regression (105 ms -> 18 170 ms); replaced by a trigger-maintained summary (25 ms).
- Redis: in compose but unused by code.
- No metrics beyond `/metrics` counters; no tracing.
