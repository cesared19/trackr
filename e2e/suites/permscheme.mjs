// Permission schemes: in Project settings → Permissions, Ada makes comments members-only and moving issues admin-only;
// Cy (a viewer) can't comment any more, Bob (a member) can comment but not move issues; both are refused by the API.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const basic = (who) => ({ authorization: 'Basic ' + btoa(who), 'content-type': 'application/json' });
const api = async (who, m, u, body) => { const r = await fetch(B + u, { method: m, headers: basic(who), body: body && JSON.stringify(body) }); const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null }; };
const ADA = 'ada@x.io:password1';
const KEY = 'PM' + (Date.now() % 10000);
await api(ADA, 'POST', '/rest/api/2/project', { key: KEY, name: 'Perms ' + KEY, projectTypeKey: 'kanban', access: 'limited' });
const users = (await api(ADA, 'GET', '/rest/api/2/user/search?query=bob')).body;
const bobId = users.find((u) => u.emailAddress === 'bob@x.io').accountId;
await api(ADA, 'PUT', `/rest/trackr/1.0/project/${KEY}/access/members/${bobId}`, { role: 'member' });
const key = (await api(ADA, 'POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary: 'Guarded issue', issuetype: { name: 'Task' } } })).body.key;

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
let current;
const signIn = async (email, pw) => {
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errs.push(`${email} PAGEERROR ${e.message}`));
  await p.goto(`${B}/login`);
  await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
  return p;
};
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await current?.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const pick = async (p, label, option) => { await p.getByRole('combobox', { name: label, exact: true }).click(); await p.getByRole('option', { name: option }).first().click(); };

const ada = await signIn('ada@x.io', 'password1'); current = ada;
await step('Ada makes comments members-only and moving issues admin-only', async () => {
  await ada.goto(`${B}/projects/${KEY}/settings?tab=permissions`);
  await pick(ada, 'Add comments', /^Members and up/);
  await pick(ada, 'Move issues through the workflow', /^Admins only/);
  await ada.screenshot({ path: `${D}/scheme.png`, fullPage: true });
  await ada.getByRole('button', { name: 'Save permissions' }).click();
  await ada.getByText('Permissions saved.').waitFor();
});
const cy = await signIn('cy@x.io', 'password3'); current = cy;
await step('Cy (everyone reads a limited project) can read but not comment', async () => {
  await cy.goto(`${B}/browse/${key}`);
  await cy.getByText("You don't have permission to comment in this project.").waitFor();
  if ((await api('cy@x.io:password3', 'POST', `/rest/api/2/issue/${key}/comment`, { body: 'hi' })).status !== 403) throw new Error('API let Cy comment');
});
const bob = await signIn('bob@x.io', 'password2'); current = bob;
await step('Bob (a member) comments, but the status button is off and the API refuses the move', async () => {
  await bob.goto(`${B}/browse/${key}`);
  await bob.getByPlaceholder(/Add a comment/).waitFor();
  if (!(await bob.locator('.status-btn').isDisabled())) throw new Error('status button enabled');
  await bob.screenshot({ path: `${D}/bob.png` });
  const S = Object.fromEntries((await api('bob@x.io:password2', 'GET', '/rest/api/2/status')).body.map((s) => [s.name, s.id]));
  if ((await api('bob@x.io:password2', 'POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S.Done } })).status !== 403) throw new Error('API let Bob move it');
});
current = ada;
await step('Ada gives Bob alone "Move issues through the workflow"; he can move it now', async () => {
  await ada.goto(`${B}/projects/${KEY}/settings?tab=permissions`);
  await ada.getByRole('button', { name: 'Also give move issues through the workflow to someone' }).click();
  await ada.getByRole('combobox', { name: 'Also give move issues through the workflow to' }).click();
  await ada.getByRole('option', { name: /Bob Builder/ }).first().click();
  await ada.getByRole('row', { name: /Move issues through the workflow/ }).getByText('Bob Builder').waitFor();
  await ada.getByRole('button', { name: 'Save permissions' }).click();
  await ada.getByText('Permissions saved.').waitFor();
  await ada.getByRole('row', { name: /Move issues through the workflow/ }).screenshot({ path: `${D}/permission-grants.png` });
  const t = (await api('bob@x.io:password2', 'GET', `/rest/api/2/issue/${key}/transitions`)).body.transitions.find((x) => x.to.name === 'In Progress');
  const r = await api('bob@x.io:password2', 'POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: t.id } });
  if (r.status !== 204) throw new Error(`move: ${r.status} ${JSON.stringify(r.body)}`);
  const cyTry = await api('cy@x.io:password3', 'POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: t.id } });
  if (cyTry.status !== 403) throw new Error(`Cy could move: ${cyTry.status}`);
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
