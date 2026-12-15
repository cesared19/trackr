import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const H = { authorization: 'Basic ' + btoa('ada@x.io:password1'), 'content-type': 'application/json' };
const api = async (m, u, body) => { const r = await fetch(B + u, { method: m, headers: H, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const KEY = 'W' + (Date.now() % 10000);
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Flow ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const mk = async (summary) => (await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary, issuetype: { name: 'Task' } } })).key;
const A = await mk('Write the spec'), Bk = await mk('Review the spec'), C = await mk('Ship it');
await api('PUT', `/rest/api/2/issue/${Bk}`, { fields: { status: { name: 'In Review' } } });
const b = await chromium.launch(); const errs = []; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1360, height: 900 } }); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); p.on('dialog', (d) => d.accept());
p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|409)/.test(m.text())) errs.push('console ' + m.text()); });
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png` }); } };
await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);

await step('edit the workflow: add QA, drop In Review, step by step, name a transition', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=workflow`);
  await p.getByText('uses the default workflow').waitFor();
  await p.getByLabel('New status', { exact: true }).fill('QA ' + KEY);
  await p.getByRole('button', { name: 'Add status' }).click();
  await p.getByRole('button', { name: `Move QA ${KEY} up` }).click(); // before Done
  await p.getByRole('button', { name: 'Remove In Review' }).click();
  await p.getByRole('button', { name: 'Step by step (next and back)' }).click();
  await p.getByRole('checkbox', { name: 'Any status to To Do' }).check();
  await p.getByLabel('Name of To Do to In Progress').fill('Start work');
  await p.screenshot({ path: `${D}/editor.png`, fullPage: true });
  await p.getByRole('button', { name: 'Save workflow' }).click();
  // In Review holds an issue: choose where it goes
  await p.getByRole('dialog', { name: /Move issues/ }).waitFor();
  await p.getByRole('combobox', { name: 'New status for issues in In Review' }).click();
  await p.getByRole('option', { name: 'In Progress', exact: true }).click();
  await p.screenshot({ path: `${D}/moves.png` });
  await p.getByRole('button', { name: 'Move and save' }).click();
  await p.getByText('This project has its own workflow.').waitFor();
});
await step('board columns follow the workflow; a step that is not allowed is refused', async () => {
  await p.goto(`${B}/projects/${KEY}/board`);
  await p.locator('.board-col-head').first().waitFor();
  const heads = (await p.locator('.board-col-head').allTextContents()).map((t) => t.replace(/\s*\d+\s*✓?$/, '').trim());
  if (heads.join('|') !== `To Do|In Progress|QA ${KEY}|Done`) throw new Error('columns ' + heads.join('|'));
  const card = p.locator('.card', { hasText: 'Write the spec' });
  await card.dragTo(p.locator(`.board-col[data-status="Done"]`));
  await p.waitForTimeout(600);
  if ((await api('GET', `/rest/api/2/issue/${A}`)).fields.status.name !== 'To Do') throw new Error('moved to Done');
  await card.dragTo(p.locator(`.board-col[data-status="In Progress"]`));
  await p.waitForTimeout(800);
  const st = (await api('GET', `/rest/api/2/issue/${A}`)).fields.status.name;
  if (st !== 'In Progress') throw new Error('not moved: ' + st);
  if ((await api('GET', `/rest/api/2/issue/${Bk}`)).fields.status.name !== 'In Progress') throw new Error('stranded issue not moved');
});
await step('dragging greys out the columns it cannot go to', async () => {
  const card = p.locator('.card', { hasText: 'Ship it' });
  const box = await card.boundingBox();
  await p.mouse.move(box.x + 20, box.y + 10); await p.mouse.down(); await p.mouse.move(box.x + 300, box.y + 40, { steps: 5 });
  await p.screenshot({ path: `${D}/drag.png` });
  await p.mouse.move(box.x + 20, box.y + 10, { steps: 5 }); await p.mouse.up();
});
await step('the issue view offers the named transitions only', async () => {
  const Dk = await mk('Plan the launch');
  await p.goto(`${B}/browse/${Dk}`);
  await p.locator('.status-btn').click();
  await p.getByRole('button', { name: /Start work/ }).waitFor();
  const items = await p.locator('.dropdown-menu .menu-item, .menu .menu-item').allTextContents();
  await p.screenshot({ path: `${D}/status-menu.png` });
  if (items.some((t) => /Done/.test(t))) throw new Error('Done offered from To Do: ' + items.join(' | '));
  await p.getByRole('button', { name: /Start work/ }).click();
  await p.locator('.status-btn', { hasText: 'In Progress' }).waitFor();
});
await step('a rule: moving to QA needs a comment, asked for in a form', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=workflow`);
  await p.getByRole('heading', { name: 'Names and rules' }).waitFor();
  await p.getByRole('button', { name: `Rules for In Progress to QA ${KEY}` }).click();
  const dlg = p.getByRole('dialog');
  await dlg.getByLabel('A comment').check();
  await p.screenshot({ path: `${D}/rules.png` });
  await dlg.getByRole('button', { name: 'Done' }).click();
  await p.getByText('needs comment').waitFor();
  await p.getByRole('button', { name: 'Save workflow' }).click();
  await p.getByText('Workflow saved').waitFor();
  const k = await mk('Needs a QA note');
  await api('POST', `/rest/api/2/issue/${k}/transitions`, { transition: { name: 'Start work' } });
  await p.goto(`${B}/browse/${k}`);
  await p.locator('.status-btn').click();
  await p.getByRole('button', { name: new RegExp(`QA ${KEY}`) }).click();
  const form = p.getByRole('dialog');
  await form.getByLabel('Comment').fill('Ready for QA: test on staging.');
  await p.screenshot({ path: `${D}/transition-form.png` });
  await form.getByRole('button', { name: `QA ${KEY}` }).click();
  await p.locator('.status-btn', { hasText: `QA ${KEY}` }).waitFor();
  await p.getByText('Ready for QA: test on staging.').waitFor();
});
await step('bugs get a workflow of their own; tasks keep the project\'s', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=workflow`);
  await p.getByRole('tab', { name: /Bug/ }).click();
  await p.getByText('Bugs follow the project\'s workflow').waitFor();
  await p.getByLabel('New status', { exact: true }).fill('Triage ' + KEY);
  await p.getByRole('button', { name: 'Add status' }).click();
  await p.getByRole('button', { name: 'Save workflow' }).click();
  await p.getByText('Workflow saved').waitFor();
  await p.getByRole('tab', { name: /Bug/ }).getByText('own').waitFor();
  const per = Object.fromEntries((await api('GET', `/rest/api/2/project/${KEY}/statuses`)).map((t) => [t.name, t.statuses.map((s) => s.name)]));
  if (!per.Bug.includes('Triage ' + KEY) || per.Task.includes('Triage ' + KEY)) throw new Error(JSON.stringify(per));
});
log(errs.length ? errs.join('\n') : 'no errors');
await b.close();
