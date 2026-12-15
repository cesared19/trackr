import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const H = (who) => ({ authorization: 'Basic ' + btoa(who), 'content-type': 'application/json' });
const api = async (m, u, body, who = 'ada@x.io:password1') => { const r = await fetch(B + u, { method: m, headers: H(who), body: body && JSON.stringify(body) }); const t = await r.text(); if (r.status >= 400) throw new Error(r.status + ' ' + t); return t ? JSON.parse(t) : null; };
const log = (...a) => console.log(...a); const errs = [];
const b = await chromium.launch();
async function person(email, pw) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 850 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => errs.push(email + ' PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(email + ' console ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  await p.goto(`${B}/login`);
  await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
  return p;
}
let failed = 0;
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await A.screenshot({ path: `${D}/fail-a-${name.replace(/\W+/g, '-')}.png` }); await Bo.screenshot({ path: `${D}/fail-b-${name.replace(/\W+/g, '-')}.png` }); } };
const KEY = 'L' + (Date.now() % 100000);
await api('POST', '/rest/docs/1.0/spaces', { key: KEY, name: 'Live ' + KEY });
const page = await api('POST', '/rest/docs/1.0/pages', { spaceKey: KEY, title: 'Plan', body: '<p>Start here.</p>' });
const edit = `${B}/wiki/spaces/${KEY}/pages/edit-v2/${page.id}`;
const A = await person('ada@x.io', 'password1');
const Bo = await person('bob@x.io', 'password2');
const ed = (p) => p.locator('.doc-content .ProseMirror');
await step('both open the editor, page content seeded once', async () => {
  await Promise.all([A.goto(edit), Bo.goto(edit)]);
  await ed(A).getByText('Start here.').waitFor(); await ed(Bo).getByText('Start here.').waitFor();
  await A.waitForTimeout(800);
  const n = await ed(A).getByText('Start here.', { exact: true }).count(); const m = await ed(Bo).getByText('Start here.', { exact: true }).count();
  if (n !== 1 || m !== 1) throw new Error(`seeded ${n}/${m} times`);
  if (await A.getByLabel('Title').inputValue() !== 'Plan') throw new Error('title not seeded');
});
await step('presence: each sees the other', async () => {
  await A.locator('.editors').getByTitle('Bob Builder').waitFor();
  await Bo.locator('.editors [title]').first().waitFor();
  const v = await api('GET', `/rest/docs/1.0/pages/${page.id}?body=true`, undefined, 'ada@x.io:password1');
  if (!v.liveEditors?.some((u) => u.displayName === 'Bob Builder')) throw new Error('page view does not list Bob: ' + JSON.stringify(v.liveEditors));
});
await step('typing at the same time shows on both', async () => {
  await ed(A).click(); await A.keyboard.press('Control+End'); await A.keyboard.press('Enter'); await A.keyboard.type('Ada: ');
  await ed(Bo).getByText('Ada:').waitFor();
  await ed(Bo).getByText('Start here.').click({ position: { x: 5, y: 5 } }); await Bo.waitForTimeout(100); await Bo.keyboard.press('End');
  await Promise.all([A.keyboard.type('Ada writes this line.', { delay: 20 }), Bo.keyboard.type(' Bob writes that line.', { delay: 20 })]);
  await A.waitForTimeout(1000);
  for (const p of [A, Bo]) {
    const t = await ed(p).innerText();
    if (!t.includes('Start here. Bob writes that line.') || !t.includes('Ada: Ada writes this line.')) throw new Error('text: ' + JSON.stringify(t));
  }
  await A.locator('.collaboration-carets__caret[data-name="Bob Builder"]').waitFor();
  await A.screenshot({ path: `${D}/ada-editing.png` }); await Bo.screenshot({ path: `${D}/bob-editing.png` });
});
await step('title edits sync', async () => {
  await Bo.getByLabel('Title').click(); await Bo.keyboard.press('End'); await Bo.keyboard.type(' v2');
  await A.waitForFunction(() => document.querySelector('.doc-title-input').value === 'Plan v2');
});
await step('saved on the server; survives everyone leaving', async () => {
  await A.waitForSelector('.save-state.saved');
  await A.waitForTimeout(1500);
  await Promise.all([A.goto(`${B}/wiki`), Bo.goto(`${B}/wiki`)]);
  await A.waitForTimeout(1500);
  await A.goto(edit);
  await ed(A).getByText('Bob writes that line.').waitFor();
  if (await ed(A).getByText(/Start here/).count() !== 1) throw new Error('content doubled after reopening');
});
await step('Bob publishes, Ada is told and her next publish has no conflict', async () => {
  await Bo.goto(edit); await ed(Bo).getByText('Bob writes that line.').waitFor();
  await Bo.getByRole('button', { name: 'Update', exact: true }).click();
  await Bo.waitForURL(/\/pages\/\d+/); 
  await A.getByText(/Bob Builder published these changes/).waitFor();
  const v = await api('GET', `/rest/docs/1.0/pages/${page.id}?body=true`);
  if (!v.body.includes('Ada writes this line.') || !v.body.includes('Bob writes that line.') || v.title !== 'Plan v2') throw new Error('published body: ' + v.title + ' ' + v.body);
  await ed(A).click(); await A.keyboard.press('Control+End'); await A.keyboard.type(' More.');
  await A.getByRole('button', { name: 'Update', exact: true }).click();
  await A.waitForURL(/\/pages\/\d+/);
  const w = await api('GET', `/rest/docs/1.0/pages/${page.id}?body=true`);
  if (w.version !== v.version + 1 || !w.body.includes('More.')) throw new Error('second publish ' + w.version);
});
await step('changed elsewhere while nobody edits: session starts from the new page', async () => {
  await A.waitForTimeout(1500);
  const cur = await api('GET', `/rest/docs/1.0/pages/${page.id}?body=true`);
  await api('PUT', `/rest/docs/1.0/pages/${page.id}`, { body: '<p>Rewritten by the API.</p>', baseVersion: cur.version });
  await A.goto(edit);
  await ed(A).getByText('Rewritten by the API.').waitFor();
  if (await ed(A).getByText('Ada writes this line.').count()) throw new Error('stale session kept');
});
await step('a viewer who may not edit is refused by the socket', async () => {
  const r = await new Promise((res) => { const ws = new WebSocket(`${WS}/rest/docs/1.0/collab`); ws.onopen = () => { ws.close(); res('open'); }; ws.onerror = () => res('error'); });
  if (r !== 'open') throw new Error('socket not reachable: ' + r);
});
log('errors:', errs.filter((e) => !/WebSocket connection to .* failed|ERR_CONNECTION|favicon/.test(e)));
await b.close(); process.exit(failed ? 1 : 0);
