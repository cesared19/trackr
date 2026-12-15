// The audit log: a wrong password, a project made private, and a role given show up in System settings → Audit log;
// filters narrow it, a line opens to its details, CSV downloads; the project's admins see its own lines in Project
// settings → Audit log, and Bob (not an admin) can't read the whole log.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import { B, D } from '../support/env.mjs';
const auth = (u, pw) => ({ authorization: 'Basic ' + btoa(`${u}:${pw}`), 'content-type': 'application/json' });
const H = auth('ada@x.io', 'password1');
const api = async (m, u, body, h = H) => { const r = await fetch(B + u, { method: m, headers: h, body: body && JSON.stringify(body) }); const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null }; };
const KEY = 'AL' + (Date.now() % 10000);
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Audit ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const users = (await api('GET', '/rest/api/2/user/search?query=bob')).body;
const bob = users.find((u) => u.emailAddress === 'bob@x.io');
await api('PUT', `/rest/trackr/1.0/project/${KEY}/access`, { access: 'private' });
await api('PUT', `/rest/trackr/1.0/project/${KEY}/access/members/${bob.accountId}`, { role: 'admin' });
await fetch(B + '/rest/auth/1/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cy@x.io', password: 'wrong-one' }) });

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const ctx = await b.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
const p = await ctx.newPage(); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const signIn = async (email, pw) => {
  await p.goto(`${B}/login`);
  await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
};
await signIn('ada@x.io', 'password1');

await step('System settings → Audit log lists sign-ins, a failed one, and the project changes', async () => {
  await p.goto(`${B}/admin/audit`);
  const t = p.locator('.audit-table');
  await t.getByRole('cell', { name: 'Made the project private' }).first().waitFor();
  await t.getByRole('cell', { name: 'Gave Bob' }).first().waitFor().catch(async () => t.getByText(/Gave .*Bob.* the admin role/).first().waitFor());
  await t.getByText('Failed to sign in (wrong email or password)').first().waitFor();
  await t.getByText('Signed in with a password').first().waitFor();
  await p.screenshot({ path: `${D}/audit.png` });
});
await step('filters: category and text; a line opens to its details', async () => {
  await p.getByRole('combobox', { name: 'Category' }).click();
  await p.getByRole('option', { name: 'Sign-in', exact: true }).click();
  const t = p.locator('.audit-table');
  await p.waitForFunction(() => { const rows = [...document.querySelectorAll('.audit-table tbody tr')]; return rows.length && rows.every((r) => r.textContent.includes('Sign-in')); });
  await t.getByText('Failed to sign in').first().waitFor();
  await p.getByLabel('Search the audit log').fill('cy@x.io');
  await p.waitForFunction(() => [...document.querySelectorAll('.audit-table tbody tr')].every((r) => r.textContent.includes('cy@x.io')));
  await p.getByRole('combobox', { name: 'Category' }).click();
  await p.getByRole('option', { name: 'All categories' }).click();
  await p.getByLabel('Search the audit log').fill(KEY);
  const row = t.locator('tr', { hasText: 'Created a project' });
  await row.click();
  await row.locator('.audit-details', { hasText: 'kanban' }).waitFor();
});
await step('CSV download', async () => {
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Download CSV' }).click()]);
  const text = fs.readFileSync(await dl.path(), 'utf8');
  if (!text.startsWith('When,Who,Address,Category,Action,Target,Project,Details') || !text.includes('Created a project')) throw new Error(text.slice(0, 200));
});
await step('the project admin sees the project\'s own log; not the whole one', async () => {
  if ((await api('GET', '/rest/trackr/1.0/audit', null, auth('bob@x.io', 'password2'))).status !== 403) throw new Error('Bob read the whole log');
  await ctx.clearCookies(); await p.evaluate(() => localStorage.clear());
  await signIn('bob@x.io', 'password2');
  await p.goto(`${B}/projects/${KEY}/settings?tab=audit`);
  await p.locator('.audit-table').getByText('Made the project private').waitFor();
  if (await p.locator('.audit-table').getByText('Failed to sign in').count()) throw new Error('sign-ins leaked into the project log');
  await p.screenshot({ path: `${D}/audit-project.png` });
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
