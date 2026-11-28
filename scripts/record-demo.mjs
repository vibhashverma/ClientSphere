// Records a real walkthrough of the RUNNING ClientSphere stack (web 3100, api 4200, intelligence 8200, worker) with Playwright video.
// Synthetic data only. Re-seeds the DEV database first. Output: videos/final-demo/raw/*.webm
import { chromium } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE = 'http://127.0.0.1:3100';
const OUT = path.resolve('videos/final-demo/raw');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
execSync('npm run db:seed', { stdio: 'ignore' });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: OUT, size: { width: 1280, height: 720 } } });
const page = await ctx.newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cap(text, hold = 3500) {
  await page.evaluate((t) => {
    let d = document.getElementById('cs-cap');
    if (!d) {
      d = document.createElement('div'); d.id = 'cs-cap';
      d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:rgba(15,23,42,.92);color:#fff;font:600 20px system-ui;padding:14px 24px;text-align:center';
      document.body.appendChild(d);
    }
    d.textContent = t;
  }, text);
  await sleep(hold);
}
async function type(label, value) { const l = page.getByLabel(label); await l.click(); await l.pressSequentially(value, { delay: 45 }); }
async function login(email, org = 'acme', note) {
  await page.goto(BASE + '/login');
  await cap(note ?? `Sign in as ${email} (synthetic demo account)`, 1500);
  await page.getByLabel('Organization').fill(org);
  await type('Email', email);
  await type('Password', 'Demo#Pass123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/dashboard/);
  await sleep(800);
}
async function logout() { await page.getByRole('button', { name: 'Sign out' }).click(); await page.waitForURL(/login/); }
const nav = async (name) => { await page.getByRole('link', { name, exact: true }).first().click(); await sleep(1200); };
const alertOf = () => page.locator('[role=alert]:not(#__next-route-announcer__)');

// 1 intro
await page.goto(BASE + '/');
await cap('ClientSphere: multi-tenant CRM, pipeline and workflow automation. All data on screen is synthetic.', 4500);
await cap('Stack: Next.js UI, Express business API, FastAPI intelligence service, PostgreSQL, automation worker.', 4500);

// 2 rep
await login('raj@acme.test', 'acme', 'Login as a Sales Representative. Session survives a reload (refresh cookie).');
await page.reload(); await sleep(1500);
await cap('Rep dashboard: only records this rep owns or collaborates on are counted (server-side visibility).', 4500);
await nav('Leads');
await cap('Leads list: search, filter, pagination. Reps cannot see other reps\' leads.', 3500);
await page.getByRole('button', { name: 'Convert' }).first().click();
await cap('Lead conversion creates contact + company + link + opportunity in one transaction.', 4500);

await nav('Contacts');
await page.getByRole('link', { name: 'Alice Nguyen' }).click(); await sleep(1500);
await cap('Contact linked to MULTIPLE companies, exactly one primary (database-enforced).', 4500);
await page.getByRole('button', { name: 'Make primary' }).first().click(); await sleep(1500);
await cap('Primary company switched atomically; the database allows only one primary.', 3500);
await page.getByLabel('Type').selectOption('call');
await page.getByLabel('Subject').fill('Intro call about platform pricing');
await page.getByRole('button', { name: 'Log activity' }).click(); await sleep(1500);
await cap('Activity timeline: calls, tasks, emails, meetings and notes.', 3500);

// concurrent edit in a second, unrecorded browser session
const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage();
await p2.goto(BASE + '/login'); await p2.getByLabel('Organization').fill('acme'); await p2.getByLabel('Email').fill('raj@acme.test'); await p2.getByLabel('Password').fill('Demo#Pass123');
await p2.getByRole('button', { name: 'Sign in' }).click(); await p2.waitForURL(/dashboard/);
await p2.goto(page.url()); await p2.getByLabel('Edit title').fill('CTO'); await p2.getByRole('button', { name: 'Save' }).click(); await p2.getByText('Saved.').waitFor();
await cap('Another browser session just edited this contact...', 3000);
await page.getByLabel('Edit title').fill('Chief Architect'); await page.getByRole('button', { name: 'Save' }).click();
await alertOf().waitFor();
await cap('Concurrent-edit conflict detected (optimistic concurrency, HTTP 409). No silent overwrite.', 5000);
await ctx2.close();

await nav('Pipeline');
await cap('Pipeline Kanban. Drag cards or use the keyboard-friendly Move-to menu. The SERVER decides which moves are valid.', 4500);
await page.getByTestId('col-Qualified').getByLabel('Move to').selectOption({ label: 'Closed Won' });
await alertOf().waitFor();
await cap('Qualified -> Closed Won is rejected by the backend (422 invalid_transition).', 4500);
await page.getByTestId('col-Qualified').getByLabel('Move to').selectOption({ label: 'Proposal' }); await sleep(1500);
await cap('Qualified -> Proposal is allowed and recorded in stage history.', 3500);
await page.getByRole('link', { name: 'Initech platform deal' }).click(); await sleep(1500);
await cap('Opportunity detail: team of collaborating reps, stage history, activity timeline.', 5000);
await nav('Forecast');
await cap('Forecast and velocity computed by FastAPI from ONLY the deals this rep may see. Money is exact decimals.', 5000);
await logout();

// 3 support
await login('sam@acme.test', 'acme', 'Login as Support: restricted role');
await cap('Support has no pipeline or leads, and some contact fields are hidden.', 3500);
await nav('Contacts'); await page.getByRole('link', { name: 'Alice Nguyen' }).click(); await sleep(1500);
await cap('Phone numbers are hidden for this role. Hidden fields are stripped by the API, not by the UI.', 5000);
await logout();

// 4 marketing import
await login('mia@acme.test', 'acme', 'Login as Marketing: CSV import wizard');
await nav('Import');
await page.getByLabel('CSV file').setInputFiles('apps/lead-processing/samples/leads_sample.csv');
await cap('Upload a messy CSV. FastAPI normalizes, validates, scores and detects duplicates.', 3500);
await page.getByRole('button', { name: 'Validate file' }).click(); await page.getByTestId('summary').waitFor();
await cap('Validation report: line-numbered errors, in-file and existing duplicates, explainable scores.', 6000);
await page.getByRole('button', { name: 'Import valid rows' }).click(); await sleep(2000);
await cap('Commit is idempotent: committing the same file again is rejected.', 4000);
await logout();

// 5 manager
await login('maya@acme.test', 'acme', 'Login as Sales Manager (team West)');
await nav('Leads');
await cap('Managers see their team subtree and can assign leads inside it.', 3500);
await page.getByLabel(/^Assign /).first().selectOption({ label: 'Sara Rep' }); await sleep(2000);
await cap('Lead reassigned. The audit log records who, when and from/to. The new owner is notified.', 4500);
await nav('Forecast'); await cap('Team forecast: only deals visible to this manager.', 3500);
await logout();

// 6 admin
await login('admin@acme.test', 'acme', 'Login as CRM Administrator');
await nav('Integrations');
await cap('Integrations: only lead capture is real; email, calendar and telephony are labelled sandbox/mock.', 4500);
await page.getByRole('button', { name: 'Connect' }).first().click();
const secret = (await page.locator('code').first().textContent()).trim();
await cap('API key for the public lead-capture endpoint is shown once.', 3500);
await nav('Automation');
await page.getByRole('button', { name: 'Add sample rule' }).click(); await sleep(1500);
await cap('Automation rule: on new web lead -> create task, wait 24h (delayed follow-up), then notify.', 5000);
const res = await page.evaluate(async (key) => {
  const body = JSON.stringify({ first_name: 'Web', last_name: 'Visitor', email: 'visitor@site.test', consent_email: true });
  const h = { 'content-type': 'application/json', 'x-api-key': key, 'idempotency-key': 'demo-capture-0001' };
  const a = await fetch('/api/v1/public/lead-capture', { method: 'POST', headers: h, body });
  const b = await fetch('/api/v1/public/lead-capture', { method: 'POST', headers: h, body });
  return [a.status, b.status];
}, secret);
await cap(`External form submitted twice with the same Idempotency-Key -> HTTP ${res[0]} then ${res[1]} (duplicate, one lead).`, 5000);
await sleep(5000);
await page.reload(); await sleep(2500);
await cap('Worker picked up the event: execution history shows the delayed follow-up pending (run_at tomorrow).', 6000);
await nav('Audit');
await cap('Audit: who saw sensitive fields (phone numbers, deal amounts) and every change with request ids.', 6000);
await nav('Forecast'); await cap('Admin sees the whole organization; other tenants never appear.', 3500);
await logout();

// 7 docs and tests (evidence files rendered in the browser)
async function showFile(rel, text, scroll = 'top', hold = 6000) {
  let target = path.resolve(rel);
  if (rel.endsWith('.md')) { target = path.join(OUT, '_' + path.basename(rel) + '.txt'); fs.copyFileSync(path.resolve(rel), target); }
  await page.goto(pathToFileURL(target).href);
  if (scroll === 'bottom') await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await cap(text, hold);
}
await showFile('docs/api/openapi.json', 'OpenAPI document generated from the route table; a test fails if a route is undocumented.');
await showFile('evidence/assessment-12/api-full-test-run.txt', 'API test run: 78 tests including access control, concurrency, automation loops, webhooks, incidents.', 'bottom', 7000);
await showFile('evidence/assessment-12/e2e-run.txt', 'Playwright end-to-end run: 7 tests against the running UI.', 'top', 5000);
await showFile('docs/incidents/RCA.md', 'Incident RCA, including a performance regression I introduced and corrected with EXPLAIN ANALYZE evidence.', 'top', 6000);
await showFile('evidence/assessment-15/slow-report-explain-before-after.txt', 'EXPLAIN ANALYZE: original vs rejected attempt vs shipped fix.', 'bottom', 6000);
await showFile('PROJECT_STATUS.md', 'Final status. NOT done/verified: Docker run, GitHub Actions run, cloud deployment, HTTPS. Redis unused. See Known limitations.', 'top', 8000);

const videoPath = await page.video().path();
await ctx.close(); await browser.close();
fs.renameSync(videoPath, path.join(OUT, 'ClientSphere_Project_Demo.webm'));
console.log('recorded', path.join(OUT, 'ClientSphere_Project_Demo.webm'));
