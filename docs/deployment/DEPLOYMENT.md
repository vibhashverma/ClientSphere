# Deployment (live on Azure, deployed and checked 2026-12-06 IST)

- **Live URL:** https://clientsphere-qfapu.eastasia.cloudapp.azure.com
- **API base:** https://clientsphere-qfapu.eastasia.cloudapp.azure.com/api/v1
- **Demo logins are PUBLIC** (owner's choice): org `acme`, password `Demo#Pass123`, including the admin. Synthetic data only; anyone can change it. Re-seed to reset.

## Resources (resource group `clientsphere-rg`, East Asia)
VM `clientsphere-vm` (Standard_B2ats_v2, 1 GB RAM + 4 GB swap, Ubuntu 24.04, 30 GB StandardSSD), static public IP with DNS label, NSG: 80/443 open, 22 only from the deploying PC's IP. List price roughly USD 10/month VM plus about 6-7 disk and IP.

## Topology
Docker Compose (`docker-compose.yml` + `docker-compose.prod.yml`): Caddy (TLS, Let's Encrypt, HSTS, HTTP->HTTPS) -> web -> api -> postgres / intelligence; worker; one-shot migrate. Postgres, API and FastAPI publish no ports. Redis is behind the `optional` profile and not started (unused by code). Secrets are generated on the VM into `~/clientsphere/.env`.

## Deploy / update
```powershell
git -c core.autocrlf=false archive --format=tar.gz -o .data/src.tar.gz HEAD
scp -i ~/.ssh/clientsphere_ed25519 .data/src.tar.gz csadmin@clientsphere-qfapu.eastasia.cloudapp.azure.com:/tmp/
ssh -i ~/.ssh/clientsphere_ed25519 csadmin@clientsphere-qfapu.eastasia.cloudapp.azure.com
# on the VM:
tar -xzf /tmp/src.tar.gz -C ~/clientsphere && cd ~/clientsphere && bash scripts/azure/vm-setup.sh && SITE_HOST=clientsphere-qfapu.eastasia.cloudapp.azure.com bash scripts/azure/deploy.sh
# first deployment / reset of demo data:
sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml exec -T api /app/node_modules/.bin/tsx src/db/seed.ts
```
If your public IP changes, update the NSG SSH rule: `az network nsg rule list -g clientsphere-rg --nsg-name clientsphere-vmNSG -o table`, then `az network nsg rule update ... --source-address-prefixes <ip>/32`.

## Stop or remove (cost control)
`az vm deallocate -g clientsphere-rg -n clientsphere-vm` stops compute billing (disk and IP still bill); `az vm start ...` resumes. `az group delete -n clientsphere-rg` removes everything, including data and backups.

## Verified on the live system (`evidence/assessment-14/`)
HTTP 308 to HTTPS, valid Let's Encrypt certificate, HSTS, `Secure; HttpOnly` refresh cookie; ports 3100/4200/5432/6379/8200 closed from outside; 7/7 Playwright tests; lead capture 201 then 200 on repeat; worker executed an automation; backup + restore with 37 tables matching; all containers healthy again after `az vm restart`.

## Backups
Daily cron on the VM (`scripts/azure/backup.sh`, 20:30 UTC) dumps, restore-validates and keeps 7 dumps. **Same disk only: no off-host copy.** The first scheduled run has not been observed (the manual run passed).

## Not done
No staging environment; the GitHub Actions release workflow is still a placeholder (this deployment was manual); no external monitoring or alerting (`/metrics` is internal only); no rollback has been rehearsed; images are built on the VM, not published to a registry.
