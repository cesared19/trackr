// Bulk changes: Ada picks issues in the issue list and changes them together: assignee and a label, then status with
// a comment, then a move to another project (new keys; the old ones still open the issue), then delete. Bob, who may
// not change one of them, sees which ones weren't changed and why.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const auth = (u, pw) => ({ authorization: 'Basic ' + btoa(`${u}:${pw}`), 'content-type': 'application/json' });
const H = auth('ada@x.io', 'password1');
const api = async (m, u, body, h = H) => { const r = await fetch(B + u, { method: m, headers: h, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const n = Date.now() % 10000;
const A = 'BA' + n, Z = 'BZ' + n;
await api('POST', '/rest/api/2/project', { key: A, name: 'Bulk ' + A, projectTypeKey: 'kanban', access: 'open' });
await api('POST', '/rest/api/2/project', { key: Z, name: 'Target ' + Z, projectTypeKey: 'kanban', access: 'private' });
const bob = (await api('GET', '/rest/api/2/user/search?query=bob')).find((u) => u.emailAddress === 'bob@x.io');
await api('PUT', `/rest/trackr/1.0/project/${A}/access/members/${bob.accountId}`, { role: 'member' });
const keys = [];
for (const s of ['Alpha', 'Bravo', 'Charlie', 'Delta']) keys.push((await api('POST', '/rest/api/2/issue', { fields: { project: { key: A }, summary: `${s} bulk ${n}`, issuetype: { name: 'Task' } } })).key);
const f = async (k) => (await api('GET', `/rest/api/2/issue/${k}`)).fields;

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const ctx = await b.newContext({ viewport: { width: 1400, height: 950 } });
const p = await ctx.newPage(); p.setDefaultTimeout(10000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const signIn = async (email, pw) => {
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
};
const list = async () => { await p.goto(`${B}/issues?jql=${encodeURIComponent(`project = ${A} ORDER BY key ASC`)}`); await p.getByLabel(`Select ${keys[0]}`).waitFor(); };
const pick = async (...ks) => { for (const k of ks) await p.getByLabel(`Select ${k}`).check(); };
const open = async (count) => { await p.getByRole('button', { name: `Change ${count} issue${count === 1 ? '' : 's'}` }).first().click(); return p.getByRole('dialog', { name: new RegExp(`Change ${count} issue`) }); };
const done = async () => { const d = p.getByRole('dialog', { name: 'Bulk change done' }); await d.waitFor(); const text = await d.innerText(); await d.getByRole('button', { name: 'Done' }).click(); return text; };
await signIn('ada@x.io', 'password1');

await step('select all on the page; assign to Bob and add a label', async () => {
  await list();
  await p.getByLabel('Select all issues on this page').check();
  await p.getByText('4 selected').waitFor();
  const dlg = await open(4);
  await dlg.getByLabel('Change assignee').check();
  await dlg.getByRole('combobox', { name: 'New assignee' }).click();
  await p.getByRole('option', { name: 'Bob Builder' }).click();
  await dlg.getByLabel('Change add labels').check();
  await dlg.locator('#bulk-labels-add').fill('wave-2');
  await dlg.locator('#bulk-labels-add').press('Enter');
  await p.screenshot({ path: `${D}/bulk-edit.png` });
  await dlg.getByRole('button', { name: 'Change 4 issues' }).click();
  const text = await done();
  if (!/4\s+of 4 issues changed/.test(text)) throw new Error(text);
  for (const k of keys) { const x = await f(k); if (x.assignee?.accountId !== bob.accountId || !x.labels.includes('wave-2')) throw new Error(`${k} not changed`); }
  await p.getByText('4 selected').waitFor({ state: 'detached' });
});
await step('change status with a comment, without emails', async () => {
  await list();
  await pick(keys[0], keys[1]);
  const dlg = await open(2);
  await dlg.getByLabel('Change status').check();
  await dlg.getByRole('combobox', { name: 'Status to move to' }).click();
  await p.getByRole('option', { name: 'Done', exact: true }).click();
  await dlg.getByLabel('Comment on each issue').fill('Closed in the bulk test');
  await dlg.getByLabel('Send notification emails').uncheck();
  await dlg.getByRole('button', { name: 'Change 2 issues' }).click();
  await done();
  if ((await f(keys[0])).status.name !== 'Done' || (await f(keys[1])).status.name !== 'Done') throw new Error('not done');
  const c = await api('GET', `/rest/api/2/issue/${keys[1]}/comment`);
  if (c.comments.at(-1)?.body !== 'Closed in the bulk test') throw new Error('no comment');
});
await step('Ada moves two to another project: new keys, the old ones still open', async () => {
  await list();
  await pick(keys[2], keys[3]);
  const dlg = await open(2);
  await dlg.getByLabel('Move to another project').check();
  await dlg.getByRole('combobox', { name: 'Project to move to' }).click();
  await p.getByRole('option', { name: new RegExp(`Target ${Z}`) }).click();
  await dlg.getByRole('button', { name: 'Change 2 issues' }).click();
  const text = await done();
  const m = text.match(new RegExp(`${keys[2]} → (${Z}-\\d+)`));
  if (!m) throw new Error(text);
  const moved = await api('GET', `/rest/api/2/issue/${keys[2]}`);
  if (moved.key !== m[1] || moved.fields.project.key !== Z) throw new Error(JSON.stringify(moved.key));
  await p.goto(`${B}/browse/${keys[2]}`);
  await p.getByText(m[1]).first().waitFor();
});
await step('a refused one is listed with the reason; the rest are changed', async () => {
  await ctx.clearCookies(); await p.evaluate(() => localStorage.clear());
  await signIn('bob@x.io', 'password2');
  await list();
  await pick(keys[0], keys[1]);
  const dlg = await open(2);
  await dlg.getByLabel('Delete').check();
  await dlg.getByLabel('I understand they can\'t be brought back').check();
  await dlg.getByRole('button', { name: 'Delete 2 issues' }).click();
  const d = p.getByRole('dialog', { name: 'Bulk change done' });
  await d.getByText(/permission|delete/i).first().waitFor();
  await p.screenshot({ path: `${D}/bulk-refused.png` });
  await d.getByRole('button', { name: 'Done' }).click();
  if (!(await api('GET', `/rest/api/2/issue/${keys[0]}`))?.key) throw new Error('Bob deleted it');
});
await step('Ada deletes them', async () => {
  await ctx.clearCookies(); await p.evaluate(() => localStorage.clear());
  await signIn('ada@x.io', 'password1');
  await list();
  await pick(keys[0], keys[1]);
  const dlg = await open(2);
  await dlg.getByLabel('Delete').check();
  await dlg.getByLabel('I understand they can\'t be brought back').check();
  await dlg.getByRole('button', { name: 'Delete 2 issues' }).click();
  await done();
  const r = await fetch(`${B}/rest/api/2/issue/${keys[0]}`, { headers: H });
  if (r.status !== 404) throw new Error(`still there: ${r.status}`);
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
