import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const H = { authorization: 'Basic ' + btoa('ada@x.io:password1'), 'content-type': 'application/json' };
const api = async (m, u, body) => { const r = await fetch(B + u, { method: m, headers: H, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const KEY = 'S' + (Date.now() % 10000);
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Screens ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const b = await chromium.launch(); const errs = []; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1360, height: 900 } }); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); p.on('dialog', (d) => d.accept());
p.on('console', (m) => { if (m.type() === 'error' && !/status of 400/.test(m.text())) errs.push('console ' + m.text()); });
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png` }); } };
const pick = async (label, option) => { await p.getByRole('combobox', { name: label, exact: true }).click(); await p.getByRole('option', { name: option, exact: true }).click(); };
await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);

await step('set screens: bugs need a description and severity; fix versions wait for the issue', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=fields`);
  await p.getByRole('heading', { name: 'Screens' }).scrollIntoViewIfNeeded();
  await pick('Description for Bug', 'Required');
  await pick('Severity for Bug', 'Required');
  await pick('Fix versions for every issue type', 'Issue only');
  await p.getByRole('heading', { name: 'Screens' }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${D}/screens.png`, fullPage: true });
  await p.getByRole('button', { name: 'Save screens' }).click();
  await p.getByText('Screens saved').waitFor();
  const m = await api('GET', `/rest/api/2/project/${KEY}/fieldconfig`);
  if (m.screens.description.Bug !== 'required' || m.screens.fixVersions.Story !== 'view') throw new Error(JSON.stringify(m.screens.fixVersions));
});
await step('Create: required fields marked and checked; issue-only fields left out', async () => {
  await p.goto(`${B}/projects/${KEY}/board`);
  await p.getByRole('button', { name: 'Create', exact: true }).first().click();
  const dlg = p.getByRole('dialog');
  await pick('Issue type', 'Bug').catch(async () => { await dlg.getByText('Story').first().click(); await p.getByRole('option', { name: /Bug/ }).click(); });
  await dlg.getByLabel(/^Summary/).fill('Login button does nothing');
  if (await dlg.getByText('Fix versions', { exact: true }).count()) throw new Error('fix versions on Create');
  await dlg.locator('label', { hasText: 'Description' }).locator('.req').waitFor();
  await p.screenshot({ path: `${D}/create.png` });
  await dlg.getByRole('button', { name: 'Create', exact: true }).click();
  await dlg.getByText(/Fill in Description, Severity/).waitFor();
  await dlg.getByLabel(/^Description/).fill('Nothing happens on tap.');
  await pick('Severity', 'Major').catch(async () => { await dlg.locator('#create-severity').click(); await p.getByRole('option', { name: 'Major' }).click(); });
  await dlg.getByRole('button', { name: 'Create', exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
});
log(errs.length ? errs.join('\n') : 'no errors');
await b.close();
