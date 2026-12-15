import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const login = async (email, pw, viewport = { width: 1300, height: 900 }) => {
  const ctx = await b.newContext({ viewport });
  const p = await ctx.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errs.push(`${email}: ${e.message}`));
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  return p;
};
const rest = (p, method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);

const ada = await login('ada@x.io', 'password1');
// clean start: no PRV, no Acme groups; Cy exists (in no group)
await rest(ada, 'DELETE', '/rest/api/2/project/PRV');
for (const g of (await rest(ada, 'GET', '/rest/trackr/1.0/groups')).body.groups) await rest(ada, 'DELETE', `/rest/trackr/1.0/groups/${g.id}`);
await rest(ada, 'POST', '/rest/api/2/user', { emailAddress: 'cy@x.io', displayName: 'Cy Outside', password: 'password3' });
await rest(ada, 'POST', '/rest/api/2/project', { key: 'PRV', name: 'Private Ops', access: 'private' });
await rest(ada, 'POST', '/rest/api/2/issue', { fields: { project: { key: 'PRV' }, summary: 'Rotate the keys', issuetype: { name: 'Task' } } });
const sprint = (await rest(ada, 'GET', '/rest/agile/1.0/board/PRV/sprint')).body.values[0];
await rest(ada, 'POST', `/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: ['PRV-1'] });
await rest(ada, 'POST', `/rest/agile/1.0/sprint/${sprint.id}`, { state: 'active', startDate: new Date().toISOString(), endDate: new Date(Date.now() + 864e5 * 14).toISOString() });
const bob = await login('bob@x.io', 'password2');

await step('Ada builds Acme > Platform in System settings → Groups and puts Bob in Platform', async () => {
  await ada.goto(`${B}/admin/groups`);
  await ada.getByRole('button', { name: 'New' }).click();
  await ada.getByLabel('Name').fill('Acme');
  await ada.getByRole('button', { name: 'Save' }).click();
  await ada.getByRole('heading', { name: 'Acme', exact: true }).waitFor();
  await ada.getByRole('button', { name: 'Team', exact: true }).click();
  await ada.getByLabel('Name').fill('Platform');
  await ada.getByRole('button', { name: 'Save' }).click();
  await ada.getByRole('heading', { name: 'Platform', exact: true }).waitFor();
  await ada.getByText('Acme › Team').waitFor();
  await ada.getByRole('combobox', { name: 'Person to add to Platform' }).click();
  await ada.getByRole('option', { name: 'Bob Builder' }).click();
  await ada.getByRole('button', { name: 'Add', exact: true }).click();
  await ada.getByRole('cell', { name: /Bob Builder/ }).waitFor();
  await ada.getByRole('button', { name: /Acme\s*1/ }).click(); // the tree counts Bob in Acme too
  await ada.getByText(/1 person \(0 directly/).waitFor();
  await ada.screenshot({ path: `${D}/grp-1-groups.png`, fullPage: true });
});

await step('Ada gives the Acme org Viewer on PRV from its Access tab', async () => {
  await ada.goto(`${B}/projects/PRV/settings?tab=access`);
  await ada.getByRole('combobox', { name: 'Person or group to add' }).click();
  await ada.getByRole('option', { name: /Acme/ }).click();
  await ada.getByRole('combobox', { name: 'Role for the new member' }).click();
  await ada.getByRole('option', { name: 'Viewer' }).click();
  await ada.getByRole('button', { name: 'Add', exact: true }).click();
  await ada.getByRole('row', { name: /Acme.*organization/ }).waitFor();
  await ada.screenshot({ path: `${D}/grp-2-access.png`, fullPage: true });
});

await step('Bob (Platform, inside Acme) views PRV: no drag on the board, no sprint actions or inline create', async () => {
  await bob.goto(`${B}/projects`);
  await bob.getByRole('row', { name: /Private Ops/ }).waitFor();
  await bob.goto(`${B}/projects/PRV/board`);
  const card = bob.locator('.card').first();
  await card.waitFor();
  if ((await card.getAttribute('draggable')) !== 'false') throw new Error('card draggable for a viewer');
  if (await bob.getByRole('button', { name: 'Complete sprint' }).count()) throw new Error('Complete sprint shown');
  await bob.screenshot({ path: `${D}/grp-3-board-viewer.png` });
  await bob.goto(`${B}/projects/PRV/backlog`);
  await bob.locator('.issue-row').first().waitFor();
  if ((await bob.locator('.issue-row').first().getAttribute('draggable')) !== 'false') throw new Error('backlog row draggable');
  if (await bob.getByText('Create issue').count()) throw new Error('inline create shown');
  if (await bob.getByRole('button', { name: 'Create sprint' }).count()) throw new Error('Create sprint shown');
});

await step('Platform made Member: Bob can drag; assignees are only people who can work in PRV', async () => {
  await rest(ada, 'PUT', `/rest/trackr/1.0/project/PRV/access/groups/${(await rest(ada, 'GET', '/rest/trackr/1.0/groups')).body.groups.find((g) => g.name === 'Platform').id}`, { role: 'member' });
  await bob.goto(`${B}/projects`);
  await bob.goto(`${B}/projects/PRV/board`);
  await bob.locator('.card[draggable="true"]').first().waitFor();
  await bob.getByRole('button', { name: 'Complete sprint' }).waitFor();
  await bob.goto(`${B}/browse/PRV-1`);
  await bob.getByRole('combobox', { name: 'Assignee' }).click();
  await bob.getByRole('option', { name: 'Bob Builder' }).waitFor();
  const names = await bob.getByRole('option').allTextContents();
  if (names.some((n) => n.includes('Cy Outside'))) throw new Error(`Cy offered: ${names}`);
  await bob.screenshot({ path: `${D}/grp-4-assignee.png` });
  await bob.keyboard.press('Escape');
  // the Create dialog limits assignees the same way
  await bob.getByRole('button', { name: 'Create', exact: true }).click();
  const proj = bob.getByRole('dialog').getByRole('combobox').first();
  await proj.click(); await bob.getByRole('option', { name: /Private Ops/ }).click();
  await bob.getByRole('dialog').locator('label', { hasText: 'Assignee' }).getByRole('combobox').click();
  await bob.getByRole('option', { name: 'Bob Builder' }).waitFor();
  if (await bob.getByRole('option', { name: 'Cy Outside' }).count()) throw new Error('Cy offered in Create');
  await bob.keyboard.press('Escape'); await bob.keyboard.press('Escape');
});

await step('Bob shares a filter with the Platform team', async () => {
  for (const f of (await rest(bob, 'GET', '/rest/api/2/filter/my')).body) await rest(bob, 'DELETE', `/rest/api/2/filter/${f.id}`);
  await bob.goto(`${B}/issues?jql=${encodeURIComponent('project = PRV')}`);
  await bob.getByRole('button', { name: 'Save filter' }).click();
  await bob.getByLabel('Name').fill('PRV for Platform');
  await bob.getByRole('radio', { name: /Projects, teams and people/ }).check();
  await bob.locator('#share-groups').click();
  await bob.getByRole('option', { name: /Platform/ }).click();
  await bob.screenshot({ path: `${D}/grp-5-share.png` });
  await bob.getByRole('button', { name: 'Save', exact: true }).click();
  await bob.getByText(/Platform$/).first().waitFor();
});

await step('phone: groups page fits', async () => {
  const p = await login('ada@x.io', 'password1', { width: 390, height: 844 });
  await p.goto(`${B}/admin/groups`); await p.getByText('All groups').waitFor();
  await p.screenshot({ path: `${D}/grp-6-phone.png`, fullPage: true });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (over > 2) throw new Error(`overflows by ${over}px`);
});

console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
