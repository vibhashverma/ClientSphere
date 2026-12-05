import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';

const alertOf = (p: Page) => p.locator('[role=alert]:not(#__next-route-announcer__)');
const SHOTS = process.env.E2E_SHOTS ?? 'evidence/assessment-01';
fs.mkdirSync(SHOTS, { recursive: true });

async function login(page: Page, email: string, org = 'acme') {
  await page.goto('/login');
  await page.getByLabel('Organization').fill(org);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('Demo#Pass123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/dashboard/);
}

test('login validation, bad credentials and session survives reload', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter a valid email')).toBeVisible();
  await page.getByLabel('Email').fill('raj@acme.test');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(alertOf(page)).toContainText('Invalid email or password');
  await page.getByLabel('Password').fill('Demo#Pass123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('whoami')).toHaveText('Raj Rep');
  await expect(page.getByTestId('lead-count')).not.toHaveText('…');
  await expect(page.getByTestId('opp-count')).not.toHaveText('…');
  await page.screenshot({ path: `${SHOTS}/rep-dashboard.png`, fullPage: true });
  await page.reload(); // refresh cookie must keep the session (cookie Path regression)
  await expect(page.getByTestId('whoami')).toHaveText('Raj Rep');
});

test('rep sees only own records; Kanban enforces server-side transitions', async ({ page }) => {
  await login(page, 'raj@acme.test');
  await page.getByRole('link', { name: 'Pipeline' }).click();
  await expect(page.getByTestId('col-Qualified').getByText('Initech platform deal')).toBeVisible();
  await expect(page.getByText('Hooli renewal')).toHaveCount(0);
  const card = page.getByTestId('col-Qualified').locator('div', { hasText: 'Initech platform deal' }).first();
  // invalid: Qualified -> Closed Won is not allowed by the pipeline
  await page.getByLabel('Move to').selectOption({ label: 'Closed Won' });
  await expect(alertOf(page)).toContainText('not allowed');
  await page.screenshot({ path: `${SHOTS}/pipeline-kanban-rejected-transition.png`, fullPage: true });
  // valid: keyboard-accessible select moves to Proposal
  await page.getByLabel('Move to').selectOption({ label: 'Proposal' });
  await expect(page.getByTestId('col-Proposal').getByText('Initech platform deal')).toBeVisible();
  void card;
});

test('contact with multiple companies, edit conflict is reported', async ({ page, browser }) => {
  await login(page, 'raj@acme.test');
  await page.getByRole('link', { name: 'Contacts' }).click();
  await page.getByRole('link', { name: 'Alice Nguyen' }).click();
  await expect(page.getByRole('link', { name: 'Initech' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Umbrella Labs' })).toBeVisible();
  await expect(page.getByText('primary', { exact: true })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/contact-multi-company-view.png`, fullPage: true });
  // second session edits the same contact first
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await login(p2, 'raj@acme.test');
  await p2.goto(page.url());
  await p2.getByLabel('Edit title').fill('CTO'); await p2.getByRole('button', { name: 'Save' }).click();
  await expect(p2.getByText('Saved.')).toBeVisible();
  await page.getByLabel('Edit title').fill('Chief Architect'); await page.getByRole('button', { name: 'Save' }).click();
  await expect(alertOf(page)).toContainText('Someone else changed this contact');
  await page.screenshot({ path: `${SHOTS}/concurrent-edit-conflict.png`, fullPage: true });
  await ctx2.close();
});

test('support user: restricted fields hidden, no pipeline access', async ({ page }) => {
  await login(page, 'sam@acme.test');
  await expect(page.getByRole('link', { name: 'Pipeline' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Contacts' }).click();
  await page.getByRole('link', { name: 'Alice Nguyen' }).click();
  await expect(page.getByText('Some fields are hidden for your role.')).toBeVisible();
  await expect(page.getByText('Personal phone')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/support-restricted-fields.png`, fullPage: true });
  const r = await page.evaluate(async () => (await fetch('/api/v1/opportunities?page_size=5', { headers: { authorization: '' } })).status);
  expect(r).toBe(401); // direct API calls without a token are refused
});

test('marketing import wizard: validation report then commit', async ({ page }) => {
  await login(page, 'mia@acme.test');
  await page.getByRole('link', { name: 'Import' }).click();
  await page.getByLabel('CSV file').setInputFiles('apps/lead-processing/samples/leads_sample.csv');
  await page.getByRole('button', { name: 'Validate file' }).click();
  await expect(page.getByTestId('summary')).toContainText('3 valid');
  await expect(page.getByRole('cell', { name: 'Provide an email or a phone number' }).or(page.getByRole('cell', { name: /invalid email/i }))).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/import-validation-report.png`, fullPage: true });
  await page.getByRole('button', { name: 'Import valid rows' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Import complete' })).toBeVisible();
});

test('manager sees team forecast with exact decimals; admin sees audit logs', async ({ page }) => {
  await login(page, 'admin@acme.test');
  await page.getByRole('link', { name: 'Forecast' }).click();
  await expect(page.getByTestId('weighted-total')).toHaveText('$84000.25');
  await page.screenshot({ path: `${SHOTS}/forecast.png`, fullPage: true });
  await page.getByRole('link', { name: 'Audit' }).click();
  await expect(page.getByText('Sensitive data access')).toBeVisible();
});

test('another tenant never sees acme data', async ({ page }) => {
  await login(page, 'gina@globex.test', 'globex');
  await page.getByRole('link', { name: 'Contacts' }).click();
  await expect(page.getByRole('link', { name: 'Alice Nguyen' })).toHaveCount(0);
});

