# Deployment notes (PREPARATION ONLY - nothing was deployed)

Status: **not deployed.** No cloud VM, domain, DNS or TLS certificate was available, and Docker is not installed on the authoring machine, so none of the following was executed or verified.

## Target topology (documented, unverified)
Single VM, Docker Compose (`docker-compose.yml`), Caddy or nginx reverse proxy terminating TLS (Let's Encrypt) in front of `web:3100` only. Postgres and Redis on the internal network, no published ports. `/api/v1/*` is proxied by Next.js rewrites to the API container.
```
# Caddyfile (example)
crm.example.com { reverse_proxy 127.0.0.1:3100 }
```
## Per-environment config
Same images; configuration via `.env` (never committed): `DB_PASSWORD`, `JWT_ACCESS_SECRET`, `SERVICE_TOKEN`, `INTELLIGENCE_URL`, `NODE_ENV=production` (API refuses to start in production when secrets are missing; refresh cookie becomes `Secure`).
## Backups and restore
Verified locally (not on a server): `scripts/backup-restore.ps1` dumps with `pg_dump -Fc`, restores into a scratch database and compares row counts of all 37 tables: `evidence/assessment-14/backup-restore-validation.txt`. A server needs the same job on a schedule (cron + off-host copy) which is not set up.
## Observability
Structured JSON access logs with `x-request-id` (no bodies), `/health` and `/ready` on API and FastAPI. `GET /metrics` (Prometheus text: request counts by status class, average latency, uptime; in-memory, per process; keep it off the public proxy).
## Rollback
Images are tagged with the commit SHA (see `.github/workflows/deploy.yml`, unexecuted). Migrations are forward-only; a rollback therefore requires backward-compatible migrations or restoring a backup.
