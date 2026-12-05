#!/usr/bin/env bash
# Backs up the production database on the VM, restores it into a scratch database, compares row counts, then drops the scratch DB.
# Keeps the 7 newest dumps in ~/backups. NOTE: backups stay on the same VM disk (no off-host copy).
set -euo pipefail
cd "$(dirname "$0")/../.."
PG="sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml exec -T postgres"
mkdir -p "$HOME/backups"
f="$HOME/backups/clientsphere-$(date -u +%Y%m%d-%H%M%S).dump"
(umask 077; $PG pg_dump -U clientsphere -Fc clientsphere > "$f")
echo "backup: $(basename "$f") ($(du -k "$f" | cut -f1) KB)"
$PG psql -U clientsphere -d postgres -qc 'DROP DATABASE IF EXISTS restore_check' -c 'CREATE DATABASE restore_check' </dev/null
$PG pg_restore -U clientsphere -d restore_check --no-owner < "$f"
q="select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"
bad=0; n=0
for t in $($PG psql -U clientsphere -d clientsphere -Atc "$q" </dev/null); do
  a=$($PG psql -U clientsphere -d clientsphere -Atc "select count(*) from \"$t\"" </dev/null)
  b=$($PG psql -U clientsphere -d restore_check -Atc "select count(*) from \"$t\"" </dev/null)
  n=$((n+1)); [ "$a" = "$b" ] || { echo "DIFF $t source=$a restored=$b"; bad=$((bad+1)); }
done
$PG psql -U clientsphere -d postgres -qc 'DROP DATABASE restore_check' </dev/null
ls -1t "$HOME"/backups/*.dump | tail -n +8 | xargs -r rm --
if [ "$bad" = 0 ]; then echo "RESTORE VALIDATED: $n tables, all row counts match"; else echo "RESTORE FAILED: $bad tables differ"; exit 1; fi
