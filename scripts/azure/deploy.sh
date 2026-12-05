#!/usr/bin/env bash
# Runs on the VM inside the unpacked source directory. Usage: SITE_HOST=<fqdn> ./scripts/azure/deploy.sh
# Secrets are generated on the VM on first run and never leave it.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ ! -f .env ]; then
  umask 077
  {
    echo "SITE_HOST=${SITE_HOST:?set SITE_HOST}"
    echo "DB_PASSWORD=$(openssl rand -hex 24)"
    echo "JWT_ACCESS_SECRET=$(openssl rand -hex 32)"
    echo "SERVICE_TOKEN=$(openssl rand -hex 32)"
  } > .env
fi
C="sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml"
# Build one image at a time: the VM only has 1 GB RAM.
for s in intelligence api web; do echo "== building $s"; $C build $s; done
$C build migrate worker
$C up -d --no-build
$C ps
