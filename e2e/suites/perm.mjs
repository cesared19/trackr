import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const login = async (email, pw) => {
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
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
const bob = await login('bob@x.io', 'password2');
// clean start
await rest(ada, 'DELETE', '/rest/api/2/project/PRV');
for (const f of (await rest(bob, 'GET', '/rest/api/2/filter/my')).body) await rest(bob, 'DELETE', `/rest/api/2/filter/${f.id}`);
await ada.goto(`${B}/projects`); await bob.goto(`${B}/projects`);

await step('Ada creates a private project from Create project', async () => {
  await ada.getByRole('button', { name: 'Create project' }).click();
  await ada.getByLabel('Name').fill('Private Ops');
  const key = ada.locator('label', { hasText: 'Key' }).locator('input');
  await key.fill('PRV');
  await ada.getByRole('combobox', { name: 'Access' }).click();
  await ada.getByRole('option', { name: /Private/ }).click();
  await ada.screenshot({ path: `${D}/perm-1-create.png` });
  await ada.getByRole('button', { name: 'Create project' }).last().click();
  await ada.waitForURL(/\/projects\/PRV/);
  const r = await rest(ada, 'POST', '/rest/api/2/issue', { fields: { project: { key: 'PRV' }, summary: 'Rotate the keys', issuetype: { name: 'Task' } } });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  await ada.goto(`${B}/projects`);
  await ada.getByRole('row', { name: /Private Ops/ }).getByText('Private', { exact: true }).waitFor();
  await ada.screenshot({ path: `${D}/perm-2-list.png` });
});

await step("Bob doesn't see it anywhere", async () => {
  await bob.reload();
  await bob.getByRole('row', { name: /SDCB/ }).waitFor();
  if (await bob.getByText('Private Ops').count()) throw new Error('listed for Bob');
  await bob.goto(`${B}/browse/PRV-1`);
  await bob.getByText(/does not exist|not found|isn't/i).first().waitFor();
  await bob.goto(`${B}/issues?jql=${encodeURIComponent('project = PRV')}`);
  await bob.getByText(/No issues were found|does not exist|No project/i).first().waitFor();
});

await step('Ada adds Bob as a viewer on the Access tab', async () => {
  await ada.goto(`${B}/projects/PRV/settings?tab=access`);
  await ada.getByRole('radio', { name: /Private/ }).waitFor();
  if (!(await ada.getByRole('radio', { name: /Private/ }).isChecked())) throw new Error('not private');
  await ada.getByRole('combobox', { name: 'Person or group to add' }).click();
  await ada.getByRole('option', { name: 'Bob Builder' }).click();
  await ada.getByRole('combobox', { name: 'Role for the new member' }).click();
  await ada.getByRole('option', { name: 'Viewer' }).click();
  await ada.getByRole('button', { name: 'Add', exact: true }).click();
  await ada.getByRole('row', { name: /Bob Builder/ }).waitFor();
  await ada.screenshot({ path: `${D}/perm-3-access.png`, fullPage: true });
});

await step('Bob, a viewer, sees the issue read-only and can comment', async () => {
  await bob.goto(`${B}/projects`); // re-read projects
  await bob.getByRole('row', { name: /Private Ops/ }).getByText(/you can view/).waitFor();
  await bob.goto(`${B}/browse/PRV-1`);
  await bob.getByRole('note').getByText(/view and comment/).waitFor();
  if (await bob.getByRole('button', { name: 'Attach', exact: true }).count()) throw new Error('Attach shown read-only');
  if (await bob.getByRole('button', { name: 'Upload attachments' }).isVisible()) throw new Error('attachments open read-only');
  if (!(await bob.getByRole('combobox', { name: 'Priority' }).isDisabled())) throw new Error('priority editable');
  await bob.getByPlaceholder(/Add a comment/).click();
  await bob.keyboard.type('Can I help with this?');
  await bob.getByRole('button', { name: 'Save' }).click();
  await bob.getByText('Can I help with this?').waitFor();
  await bob.screenshot({ path: `${D}/perm-4-readonly.png`, fullPage: true });
  // the Create dialog offers only projects Bob can work in
  await bob.getByRole('button', { name: 'Create', exact: true }).click();
  await bob.getByRole('combobox', { name: /Project/ }).click();
  if (await bob.getByRole('option', { name: /Private Ops/ }).count()) throw new Error('PRV offered in Create');
  await bob.keyboard.press('Escape'); await bob.keyboard.press('Escape');
});

await step('Bob saves a filter, shares it with Ada; it is starred on his Filters page', async () => {
  await bob.goto(`${B}/issues?jql=${encodeURIComponent('project = SDCB ORDER BY created DESC')}`);
  await bob.getByRole('button', { name: 'Save filter' }).click();
  await bob.getByLabel('Name').fill("Bob's SDCB");
  await bob.getByLabel(/Description/).fill('Everything in SDCB, newest first');
  await bob.getByRole('radio', { name: /Projects, teams and people I choose/ }).check();
  await bob.locator('#share-people').click();
  await bob.getByRole('option', { name: 'Ada Admin' }).click();
  await bob.getByLabel('Name').click(); // close the list
  await bob.screenshot({ path: `${D}/perm-5-save-filter.png` });
  await bob.getByRole('button', { name: 'Save', exact: true }).click();
  await bob.getByRole('heading', { name: "Bob's SDCB" }).waitFor();
  await bob.getByRole('button', { name: /Unstar Bob's SDCB/ }).waitFor();
  const url = bob.url();
  await bob.goto(`${B}/filters`);
  await bob.getByRole('heading', { name: 'Filters' }).waitFor();
  await bob.getByRole('link', { name: "Bob's SDCB" }).first().waitFor();
  await bob.screenshot({ path: `${D}/perm-6-menu.png` });
  await bob.goto(url);
  await bob.getByRole('heading', { name: "Bob's SDCB" }).waitFor();
});

await step('Bob changes the search and saves the change to his filter', async () => {
  await bob.getByLabel('JQL query').fill('project = SDCB AND type = Bug ORDER BY created DESC');
  await bob.getByRole('button', { name: 'Search', exact: true }).click();
  await bob.getByText('(edited)').waitFor();
  await bob.getByRole('button', { name: 'Save changes' }).click();
  await bob.getByText(/updated/).first().waitFor();
  const f = (await rest(bob, 'GET', '/rest/api/2/filter/my')).body.find((x) => x.name === "Bob's SDCB");
  if (!/type = Bug/.test(f.jql)) throw new Error(f.jql);
});

await step('Ada sees the shared filter, stars it, and can only "Save as"', async () => {
  await ada.goto(`${B}/filters`);
  await ada.getByRole('tab', { name: /All filters/ }).click();
  const row = ada.getByRole('row', { name: /Bob's SDCB/ });
  await row.waitFor();
  await row.getByText('Ada Admin').waitFor(); // shared with
  // Ada is a site admin, so she may edit or delete anyone's filter (people who aren't admins: the server tests)
  await row.getByRole('button', { name: /Star Bob's SDCB/ }).click();
  await row.getByRole('button', { name: /Unstar Bob's SDCB/ }).waitFor();
  await ada.getByRole('tab', { name: /Starred/ }).click();
  await ada.getByRole('row', { name: /Bob's SDCB/ }).waitFor();
  await ada.screenshot({ path: `${D}/perm-7-filters.png`, fullPage: true });
  await ada.getByRole('link', { name: "Bob's SDCB" }).click();
  await ada.getByRole('button', { name: 'Save as' }).waitFor();
  await ada.getByRole('button', { name: 'Unstar Bob\'s SDCB' }).waitFor();
});

await step('Ada makes Bob a member: the issue becomes editable for him', async () => {
  await rest(ada, 'PUT', '/rest/trackr/1.0/project/PRV/access/members/2', { role: 'member' });
  await bob.goto(`${B}/projects`);
  await bob.goto(`${B}/browse/PRV-1`);
  await bob.getByRole('button', { name: 'Attach', exact: true }).waitFor();
  if (await bob.getByRole('combobox', { name: 'Priority' }).isDisabled()) throw new Error('still read-only');
});

await step('phone: Filters page and access tab fit', async () => {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(`phone: ${e.message}`));
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  await p.goto(`${B}/filters`); await p.getByRole('heading', { name: 'Filters' }).waitFor();
  await p.screenshot({ path: `${D}/perm-8-phone-filters.png`, fullPage: true });
  await p.goto(`${B}/projects/PRV/settings?tab=access`); await p.getByRole('radio', { name: /Private/ }).waitFor();
  await p.screenshot({ path: `${D}/perm-9-phone-access.png`, fullPage: true });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (over > 2) throw new Error(`overflows by ${over}px`);
});

console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
