# Backup + restore validation against the project-local PostgreSQL (port 5460).
# 1) pg_dump (custom format)  2) restore into a scratch database  3) compare row counts of every table  4) drop scratch DB.
$ErrorActionPreference = 'Stop'
$bin = 'C:\Program Files\PostgreSQL\18\bin'
$root = Split-Path $PSScriptRoot
$env:PGPASSWORD = (Get-Content "$root\.data\pgpw.txt" -Raw).Trim()
$h = @('-h', '127.0.0.1', '-p', '5460', '-U', 'clientsphere')
New-Item -ItemType Directory -Force "$root\.data\backups" | Out-Null
$file = "$root\.data\backups\clientsphere-$(Get-Date -Format yyyyMMdd-HHmmss).dump"
& "$bin\pg_dump.exe" @h -Fc -f $file clientsphere
"backup written: $file ($([math]::Round((Get-Item $file).Length/1KB)) KB)"
& "$bin\psql.exe" @h -d postgres -qc 'DROP DATABASE IF EXISTS clientsphere_restore_check'
& "$bin\psql.exe" @h -d postgres -qc 'CREATE DATABASE clientsphere_restore_check'
& "$bin\pg_restore.exe" @h -d clientsphere_restore_check --no-owner $file
$q = "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"
$tables = & "$bin\psql.exe" @h -d clientsphere -Atc $q
$bad = 0
foreach ($t in $tables) {
  $a = & "$bin\psql.exe" @h -d clientsphere -Atc "select count(*) from `"$t`""
  $b = & "$bin\psql.exe" @h -d clientsphere_restore_check -Atc "select count(*) from `"$t`""
  $ok = if ($a -eq $b) { 'OK ' } else { $bad++; 'DIFF' }
  "{0} {1,-32} source={2} restored={3}" -f $ok, $t, $a, $b
}
& "$bin\psql.exe" @h -d postgres -qc 'DROP DATABASE clientsphere_restore_check'
if ($bad -eq 0) { "RESTORE VALIDATED: $($tables.Count) tables, all row counts match" } else { "RESTORE FAILED: $bad tables differ"; exit 1 }
