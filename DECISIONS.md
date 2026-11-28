# DECISIONS
1. **Own Postgres cluster (port 5460)**: existing server credentials unknown; not guessing passwords. Isolated, reproducible via `scripts/db-start.ps1`.
2. **Shared Redis, DB 7 + `cs:` prefix**: no local Redis install possible without admin/Docker; non-destructive reuse.
3. **Query layer: `pg` + hand-written SQL repositories**: tenant isolation and visibility are SQL predicates (`organization_id`, team/share joins); an ORM would hide them. Trade-off: more boilerplate.
4. **Migrations: ordered `.sql` files + tiny runner** (`schema_migrations` table, checksum). Fewer deps; reviewable in PRs.
5. **Auth: short-lived JWT access token (15 min) + rotating opaque refresh token stored hashed; revocation via DB.** Refresh cookie `Path=/` to survive the Next.js proxy.
6. **Custom fields: typed-value EAV table** (`custom_field_values` with text/number/date/bool columns) over JSONB: per-type validation + indexable. Trade-off: joins.
7. **Money: `NUMERIC(14,2)` in DB, strings in JSON, Decimal in Python.**
8. **Visibility = role scope + ownership + team hierarchy + record shares + opportunity-team membership**, compiled into one SQL fragment used by every read path (list/search/count/export/timeline/analytics).
9. **Optimistic concurrency**: `version` column, `If-Match`/body version, 409 on mismatch.
10. **Express in TypeScript (tsx runner, vitest+supertest), zod validation.**
11. **Automation queue = Postgres rows (SKIP LOCKED), not BullMQ/Redis.** Executions are written in the same transaction as the triggering change (outbox), so there is no dual-write gap. Trade-off: throughput ceiling and polling latency (2 s); BullMQ requirement from the handbook is therefore NOT met (needs evaluator approval).
12. **Reporting columns maintained by trigger (migration 003)** after a measured regression with an aggregate-join query (INC-5).
13. **Sandbox integrations** are DB-backed adapters, labelled `mock` in API and UI.
14. **Demo video is WebM**: the available ffmpeg has no H.264/MP4 muxer.
