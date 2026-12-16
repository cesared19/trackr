// The timeline: Ada plans a project's epics on the time bar. Bars show where the dates are; dragging one moves both
// dates by whole days; dragging its end changes the due date; arrow keys move it; clicking an empty row schedules
// it; a "blocks" link draws a line, red while the blocker ends too late; an epic is created inline; zoom levels work.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const H = { authorization: 'Basic ' + btoa('ada@x.io:password1'), 'content-type': 'application/json' };
const api = async (m, u, body) => { const r = await fetch(B + u, { method: m, headers: H, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const KEY = 'TL' + (Date.now() % 10000);
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Roadmap ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const day = (n) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const make = async (summary, fields) => (await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary, issuetype: { name: 'Story' }, ...fields } })).key;
const epic = await make('Checkout revamp', { issuetype: { name: 'Epic' }, startDate: day(0), duedate: day(34) });
const pay = await make('Pay by card', { parent: { key: epic }, startDate: day(2), duedate: day(9) });
const receipt = await make('Email the receipt', { parent: { key: epic }, startDate: day(5), duedate: day(14) });
const unplanned = await make('Refunds', { parent: { key: epic } });
await api('POST', '/rest/api/2/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: receipt }, outwardIssue: { key: pay } }); // receipt ends after pay starts
const dates = async (k) => { const f = (await api('GET', `/rest/api/2/issue/${k}`)).fields; return [f.startDate, f.duedate]; };

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1400, height: 900 } }); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const until = async (fn, what) => { for (let i = 0; i < 40; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 150)); } throw new Error(`timed out: ${what}`); };
await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
await p.evaluate(() => localStorage.setItem('trackr.timeline.zoom', 'weeks'));
const bar = (k) => p.getByRole('button', { name: new RegExp(`^${k} `) });

await step('the sidebar leads to the timeline; epics and their issues are bars', async () => {
  await p.goto(`${B}/projects/${KEY}`);
  await p.getByRole('link', { name: 'Timeline' }).click();
  await p.waitForURL(/\/timeline$/);
  for (const k of [epic, pay, receipt]) await bar(k).waitFor();
  if (await bar(unplanned).count()) throw new Error('an issue without dates has a bar');
  await p.getByText('1 dependency problem').waitFor();
  if (!(await p.locator('path.tl-link.late').count())) throw new Error('no late dependency line');
  await p.screenshot({ path: `${D}/timeline.png` });
});
await step('dragging a bar moves both dates by whole days (and clears the late dependency)', async () => {
  const box = await bar(pay).boundingBox();
  await p.mouse.move(box.x + 30, box.y + box.height / 2);
  await p.mouse.down();
  await p.mouse.move(box.x + 130, box.y + box.height / 2, { steps: 8 });
  await p.mouse.move(box.x + 30 + 14 * 30, box.y + box.height / 2, { steps: 8 });
  await p.mouse.up();
  await until(async () => (await dates(pay))[0] === day(16), 'Pay moved two weeks');
  if ((await dates(pay))[1] !== day(23)) throw new Error(`due: ${(await dates(pay))[1]}`);
  await p.getByText('1 dependency problem').waitFor({ state: 'detached' }); // moved after the receipt: no longer late
});
await step('dragging the end changes only the due date', async () => {
  const box = await bar(receipt).boundingBox();
  await p.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width - 3 + 3 * 30, box.y + box.height / 2, { steps: 6 });
  await p.mouse.up();
  await until(async () => (await dates(receipt))[1] === day(17), 'receipt due 3 days later');
  if ((await dates(receipt))[0] !== day(5)) throw new Error('the start moved too');
  await p.getByText('1 dependency problem').waitFor(); // now it ends after Pay starts again
});
await step('arrow keys move a focused bar; Shift+arrow its end', async () => {
  await bar(epic).focus();
  await p.keyboard.press('ArrowRight');
  await until(async () => (await dates(epic))[0] === day(1), 'epic a day later');
  await bar(epic).focus();
  await p.keyboard.press('Shift+ArrowLeft');
  await until(async () => (await dates(epic))[1] === day(34), 'epic end a day earlier');
});
await step('clicking an empty row schedules the issue there', async () => {
  const row = p.getByRole('row').filter({ hasText: 'Refunds' });
  const track = row.locator('.tl-track');
  const today = await p.locator('.tl-today').boundingBox();
  const tb = await track.boundingBox();
  await track.click({ position: { x: today.x - tb.x + 10 * 30, y: tb.height / 2 } });
  await until(async () => (await dates(unplanned))[0] === day(10), 'Refunds scheduled');
  if ((await dates(unplanned))[1] !== day(14)) throw new Error(`due ${(await dates(unplanned))[1]}`);
  await bar(unplanned).waitFor();
});
await step('a click on a bar opens the issue; an epic is created inline; zoom levels', async () => {
  await bar(pay).click();
  await p.getByRole('dialog', { name: pay }).waitFor();
  await p.keyboard.press('Escape');
  await p.goto(`${B}/projects/${KEY}/timeline`);
  await p.getByRole('button', { name: 'Create epic' }).click();
  await p.getByLabel('New epic').fill('Gift cards');
  await p.getByLabel('New epic').press('Enter');
  await p.getByRole('rowheader', { name: /Gift cards/ }).waitFor();
  await p.getByRole('button', { name: 'Months', exact: true }).click();
  await p.locator('.tl-cell.sub', { hasText: /^Jan$|^Feb$|^Mar$|^Apr$|^May$|^Jun$|^Jul$|^Aug$|^Sep$|^Oct$|^Nov$|^Dec$/ }).first().waitFor();
  await p.getByRole('button', { name: 'Quarters', exact: true }).click();
  await p.locator('.tl-cell.sub', { hasText: /^Q[1-4]$/ }).first().waitFor();
  await p.screenshot({ path: `${D}/timeline-quarters.png` });
  await p.getByRole('button', { name: 'Weeks', exact: true }).click();
});
await step('the collapse button hides an epic\'s issues', async () => {
  await p.getByRole('button', { name: `Collapse ${epic}` }).click();
  await bar(pay).waitFor({ state: 'detached' });
  await p.getByRole('button', { name: `Expand ${epic}` }).click();
  await bar(pay).waitFor();
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
