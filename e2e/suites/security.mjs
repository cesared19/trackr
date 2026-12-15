// Issue security levels: an admin makes a level with Bob in it, files an issue in it from Create; Cy (in the
// project, not the level) can't find it anywhere; Bob can; taking the level off opens it to Cy.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const basic = (who) => ({ authorization: 'Basic ' + btoa(who), 'content-type': 'application/json' });
const api = async (who, m, u, body) => { const r = await fetch(B + u, { method: m, headers: basic(who), body: body && JSON.stringify(body) }); const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null }; };
const ADA = 'ada@x.io:password1', CY = 'cy@x.io:password3';
const KEY = 'SL' + (Date.now() % 10000);
await api(ADA, 'POST', '/rest/api/2/project', { key: KEY, name: 'Locked ' + KEY, projectTypeKey: 'kanban', access: 'open' });

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const pages = [];
const signIn = async (email, pw) => {
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errs.push(`${email} PAGEERROR ${e.message}`));
  pages.push(p);
  await p.goto(`${B}/login`);
  await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
  return p;
};
let current;
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await current?.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const pick = async (p, label, option) => { await p.getByRole('combobox', { name: label, exact: true }).click(); await (p.page?.() ?? p).getByRole('option', { name: option, exact: typeof option === 'string' }).first().click(); };

const ada = await signIn('ada@x.io', 'password1'); current = ada;
let key;
await step('Ada makes a "Security team" level with Bob in it', async () => {
  await ada.goto(`${B}/projects/${KEY}/settings?tab=security`);
  await ada.getByLabel('Name', { exact: true }).fill('Security team');
  await ada.getByLabel('Description').fill('Vulnerabilities until fixed');
  await ada.getByRole('button', { name: 'Add level' }).click();
  const card = ada.getByRole('region', { name: 'Security level Security team' });
  await card.waitFor();
  await pick(ada, 'Add to Security team', 'A person…');
  await pick(ada, 'Person', 'Bob Builder');
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await card.getByText('Bob Builder').waitFor();
  await ada.screenshot({ path: `${D}/levels.png`, fullPage: true });
});
await step('she files a bug in that level from Create', async () => {
  await ada.goto(`${B}/projects/${KEY}/board`);
  await ada.getByRole('button', { name: 'Create', exact: true }).first().click();
  const dlg = ada.getByRole('dialog', { name: 'Create issue' });
  await pick(dlg, 'Issue type', /Bug/);
  await dlg.getByLabel(/^Summary/).fill('Session tokens leak in logs');
  await pick(dlg, 'Security level', /^Security team/);
  await ada.screenshot({ path: `${D}/create.png` });
  await dlg.getByRole('button', { name: 'Create', exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
  key = (await api(ADA, 'POST', '/rest/api/2/search', { jql: `project = ${KEY} AND level = "Security team"` })).body.issues[0]?.key;
  if (!key) throw new Error('not created in the level');
  await ada.goto(`${B}/browse/${key}`);
  await ada.getByRole('button', { name: 'Security level: Security team' }).waitFor();
});
const cy = await signIn('cy@x.io', 'password3'); current = cy;
await step('Cy, in the project but not the level, can\'t find it', async () => {
  await cy.goto(`${B}/browse/${key}`);
  await cy.getByText(/does not exist|not found/i).first().waitFor();
  await cy.goto(`${B}/projects/${KEY}/board`);
  await cy.locator('.board').waitFor();
  if (await cy.getByText('Session tokens leak in logs').count()) throw new Error('on her board');
  const r = await api(CY, 'POST', '/rest/api/2/search', { jql: `project = ${KEY}` });
  if (r.body.issues.length) throw new Error('in her search');
  await cy.screenshot({ path: `${D}/cy-board.png` });
});
const bob = await signIn('bob@x.io', 'password2'); current = bob;
await step('Bob, in the level, sees it with its lock', async () => {
  await bob.goto(`${B}/browse/${key}`);
  await bob.getByRole('button', { name: 'Security level: Security team' }).waitFor();
  await bob.screenshot({ path: `${D}/bob-issue.png` });
});
current = ada;
await step('taking the level off opens it to Cy', async () => {
  await ada.getByRole('button', { name: 'Security level: Security team' }).click();
  await ada.getByRole('button', { name: 'Everyone in the project' }).click();
  await ada.getByRole('button', { name: 'Security level: Not restricted' }).waitFor();
  current = cy;
  await cy.goto(`${B}/browse/${key}`);
  await cy.getByText('Session tokens leak in logs').first().waitFor();
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
