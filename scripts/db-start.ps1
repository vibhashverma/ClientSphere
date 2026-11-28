# Starts the project-local PostgreSQL cluster (port 5460) without touching other instances.
$bin='C:\Program Files\PostgreSQL\18\bin'
$root=Split-Path $PSScriptRoot
if(Get-NetTCPConnection -LocalPort 5460 -State Listen -EA SilentlyContinue){ 'Postgres already on 5460'; exit 0 }
Start-Process -WindowStyle Hidden -FilePath "$bin\pg_ctl.exe" -ArgumentList "-D `"$root\.data\pg`" -o `"-p 5460 -c listen_addresses=127.0.0.1`" -l `"$root\.data\pg.log`" start"
