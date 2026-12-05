# FINAL_PROJECT_REPORT (2026-11-28, deployment update 2026-12-06)

> **Update 2026-12-06:** deployed to Azure at https://clientsphere-qfapu.eastasia.cloudapp.azure.com; Docker now executed there (assessment 09) and assessment 14 is partly completed and verified live. Statements below saying Docker or deployment were never run are superseded. CI (11): the first GitHub Actions runs of CI and Release both **failed** and are not yet diagnosed.

**Overall: the project is partially complete.** The core platform is built and tested. The container, CI/CD and deployment assessments were written but never executed, and several UI/admin features are missing. This report does not claim 15/15.

## Overview
ClientSphere: multi-tenant CRM. Next.js UI (3100), Express API (4200, only CRM writer), FastAPI intelligence (8200), Postgres-backed worker, PostgreSQL 18 (project-local cluster, 5460). Architecture: `ARCHITECTURE.md`. Decisions and trade-offs: `DECISIONS.md`.

## Statuses (honest scale)
| # | Assessment | Status |
|---|---|---|
| 01 | Frontend | Partially completed, verified (7 Playwright tests) |
| 02 | Backend APIs | Partially completed, verified |
| 03 | Relational model | Partially completed |
| 04 | Access control | Completed and verified for existing read paths |
| 05 | Python lead processing | Completed and verified |
| 06 | FastAPI sales intelligence | Completed and verified |
| 07 | Automation engine | Completed and verified (Postgres queue instead of BullMQ) |
| 08 | Integrations | Partially completed; email/calendar/telephony are **mocked** |
| 09 | Docker | Completed and verified on the Azure VM (Redis optional/unused; no staging) |
| 10 | Git collaboration | Partially completed (no remote, no PRs, no branch protection) |
| 11 | CI/CD | **Not completed**: first runs failed |
| 12 | Test strategy | Partially completed (no coverage report) |
| 13 | API documentation | Completed (generated + sync test; generic schemas) |
| 14 | Production deployment | Partially completed, verified live (no off-host backup, monitoring or staging) |
| 15 | Incident simulation | Completed as simulation; INC-5 measured |

## Test and build results (all executed 2026-11-28 on this machine)
- API: `npm -w apps/api test` -> 78 passed (`evidence/assessment-12/api-full-test-run.txt`).
- `apps/lead-processing`: 15 passed; `apps/intelligence`: 9 passed; benchmarks saved under evidence/assessment-05 and 06.
- Playwright: 7 passed against the running stack (`evidence/assessment-01/`).
- `tsc --noEmit` (api, web) clean; `next build` succeeded.
- Backup/restore: 37 tables match (`evidence/assessment-14/backup-restore-validation.txt`).
- Not run: Docker build, CI, security scanners (npm audit / pip-audit / gitleaks), coverage.

## Security and capstone verification
Verified by tests: tenant isolation, IDOR/forged ids, team and ownership scope, shares, removed collaborators, field restrictions, sensitive-access logging, refresh-token reuse detection, disabled-user lockout, webhook signature/replay, lead-capture auth and rate limiting. Capstone relationship integrity (multi-company contacts, one primary, merges, concurrent edits) verified. **Gaps:** no RLS, in-memory rate limiter and login throttle (single node), no exports yet, no dependency scan run.

## Self-assessment against the scoring dimensions (no inflation)
I cannot score myself objectively; this is an indication of where evidence is strong or missing, not a mark.
- Functional correctness: strong for built features; missing features listed above.
- Architecture/implementation: strong on integrity and authorization; weak on deployment, Redis/BullMQ deviation.
- Code quality: typed, modular; some long modules (`workflows.ts`, `records.ts`); no linter/formatter configured.
- Testing/error handling: strong server-side; no UI component tests or coverage numbers.
- Documentation/demonstration: good docs and a real 3:51 demo; the handbook's evidence set for assessments 09-11 and 14 is missing.

## Run instructions
See `README.md` (PowerShell, no Docker). Docker: `docker compose up --build` is **untested**.

## Demo accounts (synthetic, org `acme`)
admin, maya (manager West), nina (manager East), raj/sara/tom (reps), mia (marketing), sam (support), all `@acme.test`; org `globex`: gina@globex.test. Password for all: `Demo#Pass123` (dev only).

## URLs and paths
Local: web http://127.0.0.1:3100, API http://127.0.0.1:4200/api/v1, FastAPI http://127.0.0.1:8200/docs. GitHub URL: https://github.com/vibhashverma/ClientSphere. Live URL: https://clientsphere-qfapu.eastasia.cloudapp.azure.com
- Explanation PDF: `reports/project-explanation/ClientSphere_Complete_Project_Explanation.pdf` (+ `.md` source), 12 pages, rendered and visually spot-checked (pages 1, 2, 6).
- Demo video: `videos/final-demo/ClientSphere_Project_Demo.webm` (3:51, real recording of the running app with captions; **WebM not MP4**, no MP4 encoder available; shorter than the 8-15 minutes requested). Frames used for checking in `videos/final-demo/frames/`.
- Evidence: `evidence/assessment-01 ... 15`, `evidence/capstone`.

## Mocks
Email (DB outbox), calendar (table), telephony provider (signed-webhook receiver, no provider). Lead capture is a real endpoint.

## Known limitations / blockers
Docker, GitHub and cloud credentials absent; Redis unused; BullMQ not implemented; missing admin/profile screens; no custom-field API; no quotas/snapshots; no coverage report; Git history is 7 commits on one branch.

## Learner completion checklist (handbook section 12)
- [ ] completed all 15 assessments: **no**
- [~] repository has meaningful commits and no secrets: commits yes (few); no secrets committed (`.env` ignored; dev password defaults exist in code for local use only) - not scanned with a tool
- [~] runnable from documented steps: yes on this machine (manual); not re-verified on a clean machine
- [x] automated tests pass and cover success/failure cases (on this machine)
- [~] API docs match implementation: route names yes, schemas generic
- [x] deployed app uses HTTPS and the database is not public (checked 2026-12-06)
- [x] limitations, assumptions and mocks documented
- [ ] prepared to explain/modify live: depends on the reader; interview notes are in the PDF
