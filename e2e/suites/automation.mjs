// Automation: Ada builds a rule in Project settings → Automation (new bugs with high priority get a label and a
// comment); a bug filed through the API gets them; the run log says what the rule did; switching it off stops it.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const H = { authorization: 'Basic ' + btoa('ada@x.io:password1'), 'content-type': 'application/json' };
const api = async (m, u, body) => { const r = await fetch(B + u, { method: m, headers: H, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const KEY = 'AU' + (Date.now() % 10000);
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Auto ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); p.on('dialog', (d) => d.accept());
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const pick = async (label, option) => { await p.getByRole('combobox', { name: label, exact: true }).click(); await p.getByRole('option', { name: option }).first().click(); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);

await step('Ada builds a rule: new high-priority bugs get a label and a comment', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=automation`);
  await p.getByRole('button', { name: 'Add rule' }).click();
  const dlg = p.getByRole('dialog', { name: 'New rule' });
  await dlg.getByLabel('Name').fill('Triage urgent bugs');
  await dlg.getByRole('button', { name: /Bug/ }).click();
  await dlg.getByLabel('Condition').fill('priority in (Highest, High)');
  await pick('Action 1', /^Add a label/);
  await dlg.getByLabel('Label for action 1').fill('urgent');
  await dlg.getByRole('button', { name: 'Add action' }).click();
  await pick('Action 2', /^Add a comment/);
  await dlg.getByLabel('Comment for action 2').fill('Thanks {{actor}}: {{issue.key}} is flagged urgent.');
  await p.screenshot({ path: `${D}/editor.png` });
  await dlg.getByRole('button', { name: 'Save rule' }).click();
  await p.getByText('When an issue is created (Bug), if priority in (Highest, High): add label urgent, comment.').waitFor();
});
let bug;
await step('a high-priority bug gets the label and the comment; a low one does not', async () => {
  bug = (await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary: 'Payments fail', issuetype: { name: 'Bug' }, priority: { name: 'High' } } })).key;
  const low = (await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary: 'Typo', issuetype: { name: 'Bug' }, priority: { name: 'Low' } } })).key;
  await wait(300);
  const f = (await api('GET', `/rest/api/2/issue/${bug}`)).fields;
  if (!f.labels.includes('urgent')) throw new Error(JSON.stringify(f.labels));
  if ((await api('GET', `/rest/api/2/issue/${low}`)).fields.labels.length) throw new Error('low bug labelled');
  await p.goto(`${B}/browse/${bug}`);
  await p.getByText(`Thanks Ada Admin: ${bug} is flagged urgent.`).waitFor();
});
await step('the run log says what it did; switched off, it stops', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=automation`);
  await p.getByRole('button', { name: 'Run log of Triage urgent bugs' }).click();
  await p.getByRole('dialog').getByText(/added label urgent, commented/).waitFor();
  await p.screenshot({ path: `${D}/runlog.png` });
  await p.keyboard.press('Escape');
  await p.getByRole('switch', { name: 'Rule Triage urgent bugs on' }).click();
  await p.getByText('Triage urgent bugs is off.').waitFor();
  const k = (await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary: 'Another', issuetype: { name: 'Bug' }, priority: { name: 'Highest' } } })).key;
  await wait(300);
  if ((await api('GET', `/rest/api/2/issue/${k}`)).fields.labels.length) throw new Error('rule still running');
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
