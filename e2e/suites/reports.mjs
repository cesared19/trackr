// Flow reports on a project's Reports page: the cumulative flow diagram (with a hover tooltip and a table view) and
// the control chart (cycle and lead time, summary numbers, a tooltip per issue), for a period chosen above both.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const H = { authorization: 'Basic ' + btoa('ada@x.io:password1'), 'content-type': 'application/json' };
const api = async (m, u, body) => { const r = await fetch(B + u, { method: m, headers: H, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const KEY = 'RP' + (Date.now() % 10000);
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Reports ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const keys = [];
for (const s of ['One', 'Two', 'Three', 'Four', 'Five']) keys.push((await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary: `${s} flow`, issuetype: { name: 'Task' } } })).key);
const move = async (k, name) => {
  const t = (await api('GET', `/rest/api/2/issue/${k}/transitions`)).transitions.find((x) => x.to.name === name);
  await api('POST', `/rest/api/2/issue/${k}/transitions`, { transition: { id: t.id } });
};
for (const k of keys.slice(0, 3)) await move(k, 'In Progress');
for (const k of keys.slice(0, 2)) await move(k, 'Done');

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1300, height: 1000 } }); p.setDefaultTimeout(10000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);

await step('cumulative flow: today\'s counts at the band ends, a tooltip, a table', async () => {
  await p.goto(`${B}/projects/${KEY}/reports`);
  const cfd = p.locator('.report-card', { has: p.getByRole('heading', { name: /Cumulative flow/ }) });
  await cfd.getByRole('img', { name: 'Cumulative flow diagram' }).waitFor();
  for (const t of ['Done 2', 'In Progress 1', 'To Do 2']) await cfd.locator('text.direct-label', { hasText: t }).waitFor();
  const box = await cfd.locator('svg').boundingBox();
  await p.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
  await cfd.locator('.tooltip').waitFor();
  await cfd.getByRole('button', { name: 'Table' }).click();
  await cfd.getByRole('columnheader', { name: 'In Progress' }).waitFor();
  await cfd.getByRole('button', { name: 'Chart' }).click();
});
await step('control chart: two resolved issues, summary numbers, lead time, a tooltip', async () => {
  const cc = p.locator('.report-card', { has: p.getByRole('heading', { name: /Control chart/ }) });
  await cc.getByRole('img', { name: 'Control chart, cycle time' }).waitFor();
  if (await cc.locator('circle.dot').count() !== 2) throw new Error(`${await cc.locator('circle.dot').count()} dots`);
  await cc.locator('.stat-tile', { hasText: 'Issues' }).getByText('2', { exact: true }).waitFor();
  await cc.getByRole('button', { name: 'Lead time' }).click();
  await cc.getByRole('img', { name: 'Control chart, lead time' }).waitFor();
  await cc.locator('circle.hit-dot').last().hover(); // both resolved today: the dots overlap
  await cc.locator('.tooltip', { hasText: /Cycle time: .* days · Lead time/ }).waitFor();
});
await step('the period applies to both; the demo project\'s reports', async () => {
  await p.getByRole('button', { name: '90 days' }).click();
  await p.locator('.report-card', { has: p.getByRole('heading', { name: /Cumulative flow/ }) }).getByRole('img').waitFor();
  await p.goto(`${B}/projects/SDCB/reports`);
  await p.getByRole('img', { name: 'Cumulative flow diagram' }).waitFor();
  await p.getByRole('img', { name: /Control chart/ }).or(p.getByText('No issues were resolved in this period.')).first().waitFor();
  await p.locator('.report-card', { has: p.getByRole('heading', { name: /Cumulative flow/ }) }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${D}/reports-flow.png`, fullPage: true });
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
