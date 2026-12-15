import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.setDefaultTimeout(15000);
p.on('pageerror', (e) => errs.push(e.message));
const rest = (method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);
await p.goto(`${B}/login`); await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in', exact: true }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
// clean: no synced groups, no Platform/Design from earlier runs
for (const g of (await rest('GET', '/rest/trackr/1.0/groups')).body.groups) if (['Platform', 'Design'].includes(g.name) || g.source) await rest('DELETE', `/rest/trackr/1.0/groups/${g.id}`);
await rest('PUT', '/rest/trackr/1.0/directory', { removeKey: true, adminEmail: '', enabled: false });

await step('Ada connects Google with the service account key and an admin to act as', async () => {
  await p.goto(`${B}/admin/sign-in`);
  await p.getByRole('heading', { name: 'Google groups' }).waitFor();
  await p.getByLabel('Service account key file').setInputFiles(SA_KEY);
  await p.getByText('Key ready to save.').waitFor();
  await p.getByLabel('Act as this Workspace administrator').fill('ada@x.io');
  await p.getByRole('button', { name: 'Save connection' }).click();
  await p.getByText(/Saved: trackr-sync@proj.iam.gserviceaccount.com/).waitFor();
});

await step('she chooses Platform as a new team in Acme and links Design to nothing', async () => {
  await p.getByRole('button', { name: 'Choose groups to sync' }).click();
  await p.getByRole('heading', { name: 'Groups in Google' }).waitFor();
  await p.getByRole('combobox', { name: 'Sync Platform as' }).click();
  await p.getByRole('option', { name: 'New team' }).click();
  await p.getByRole('combobox', { name: 'Where Platform sits' }).click();
  await p.getByRole('option', { name: 'Acme' }).click();
  await p.locator('section', { hasText: 'Groups in Google' }).screenshot({ path: `${D}/gsync-1-choose.png` });
  await p.getByRole('button', { name: /^Link 1 group$/ }).click();
  await p.getByText(/1 Google group linked/).waitFor();
});

await step('Sync now brings the people in and reports who is not in Trackr', async () => {
  await p.getByRole('button', { name: 'Sync now' }).click();
  await p.getByText('Synced with Google.').waitFor();
  await p.getByText(/1 group: 1 added, 0 removed/).waitFor();
  await p.getByText(/Not in Trackr yet \(1\): newbie@x.io/).waitFor();
  await p.getByRole('checkbox', { name: 'Sync every day' }).click();
  await p.waitForFunction(() => [...document.querySelectorAll('input[type=checkbox]')].some((c) => c.checked && c.parentElement.textContent.includes('Sync every day')));
  await p.locator('section', { hasText: 'Synced groups' }).last().screenshot({ path: `${D}/gsync-2-synced.png` });
});

await step('on the Groups page, Platform is marked From Google and its people can\'t be changed by hand', async () => {
  await p.goto(`${B}/admin/groups`);
  await p.getByRole('button', { name: /Platform/ }).click();
  await p.getByText('From Google').waitFor();
  await p.getByRole('cell', { name: /Bob Builder/ }).waitFor();
  if (await p.getByRole('combobox', { name: /Person to add to Platform/ }).count()) throw new Error('add person shown');
  if (await p.getByRole('button', { name: 'Remove' }).count()) throw new Error('remove shown');
  await p.screenshot({ path: `${D}/gsync-3-groups.png`, fullPage: true });
});

console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
