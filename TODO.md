# TODO (honest status, 2026-11-28)
Legend: DONE = implemented + tested here; PART = partially; TODO = not started; BLOCKED = tooling missing.

| # | Assessment | Status | Notes |
|---|---|---|---|
| 01 | Frontend (Next.js) | TODO | apps/web not created |
| 02 | Backend APIs | PART | contacts/companies/leads/opps CRUD, links, team, transitions, activities, shares done. TODO: pipelines/tasks/imports/automation-rule APIs, lead assign+convert, merge, OpenAPI |
| 03 | Relational model | PART | migration 001 (core). TODO: dedup keys table, merge history, imports, automation, integrations tables; ER diagram |
| 04 | Access control | DONE (core) | 43 API tests pass (evidence/assessment-04). TODO: exports/analytics read paths when built |
| 05 | Python lead processing | PART | library + 15 pytest + benchmark done; not wired to Express/FastAPI |
| 06 | FastAPI intelligence | TODO | |
| 07 | Automation engine | TODO | needs Redis/BullMQ worker |
| 08 | Integrations | TODO | |
| 09 | Docker | BLOCKED | docker not installed; files can be written, not run |
| 10 | Git collaboration | PART | git init done; CODEOWNERS/PR templates TODO; no GitHub remote |
| 11 | CI/CD | BLOCKED (run) | workflows can be written; cannot execute without GitHub |
| 12 | Test strategy | PART | |
| 13 | API docs | TODO | |
| 14 | Deployment | BLOCKED | no cloud credentials |
| 15 | Incidents | TODO | |
| - | Demo video / PDF | TODO | Playwright chromium + ffmpeg present |
