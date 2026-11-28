# PROJECT_STATUS

**Phase:** end of Phase 2 / start of Phase 3. Overall project is far from complete: see TODO.md. Updated 2026-11-28.

## Environment (verified 2026-11-28)
| Tool | State |
|---|---|
| Node 22.23, npm | present |
| Python 3.13.5 (anaconda); fastapi, pydantic, pytest, httpx, uvicorn, reportlab | present |
| PostgreSQL 18.4 | present; existing server on 5432 (password unknown, untouched). **Own cluster in `.data/pg` on port 5460** |
| Redis | a server is already on 6379 (another project's). Used read/write only on DB index 7 with `cs:` key prefix; never FLUSH |
| Docker | **MISSING** -> Assessment 09 Dockerfiles/Compose can be written but NOT executed here |
| gh CLI / GitHub remote | **MISSING** -> no remote, no CI run evidence, no branch protection actually applied |
| Playwright chromium + bundled ffmpeg | present (recording via Playwright video) |
| Ports in use by others | 3000, 4000, 4010, 8000, 8010, 8100, 5432, 5433, 5440, 5455, 6379 -> ClientSphere uses web 3100, api 4200, intelligence 8200, pg 5460 |

## Completed
- Migration 001 core schema (tenant-scoped composite FKs, partial unique indexes, version columns).
- Express API: auth (JWT + rotating refresh w/ reuse detection), visibility engine, field restrictions, sensitive-access + audit logs, optimistic concurrency, contact-company links, opp team + transitions, activities, shares. `npm -w apps/api test` -> 43 passed.
- Phase 0 docs, repo scaffold, private Postgres cluster + `clientsphere`, `clientsphere_test` DBs.

## Not executed / blocked (honest)
- Docker run, GitHub Actions run, cloud deployment, HTTPS/DNS: no tool/credentials on this machine.

## Next
Schema migrations, auth, RBAC/visibility engine, tests.
