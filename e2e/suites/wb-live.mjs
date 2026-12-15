import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
async function person(email, pw) {
  const ctx = await b.newContext({ viewport: { width: 1300, height: 850 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => errs.push(email + ' ' + e.message));
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
  await p.goto(`${B}/whiteboards`);
  await p.frameLocator('iframe[title^="Whiteboards"]').locator('text=Projects').first().waitFor();
  return p;
}
const frame = (p) => p.frames().find((x) => x.url().includes('/cobord'));
const A = await person('ada@x.io', 'password1'); const Bo = await person('bob@x.io', 'password2');
const bobId = (await frame(Bo).evaluate(() => fetch('/api/auth/me').then((r) => r.json()))).user.id;
const j = (f, u, m = 'GET', body) => f.evaluate(([u, m, body]) => fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => r.json()), [u, m, body]);
const proj = await j(frame(A), '/api/projects', 'POST', { name: 'Live test ' + Date.now(), description: '' });
const projId = proj.id ?? proj.project?.id;
await j(frame(A), `/api/projects/${projId}/members/${bobId}`, 'PUT', { role: 'editor' });
const board = await j(frame(A), `/api/projects/${projId}/boards`, 'POST', { name: 'Live board' });
const boardId = board.id ?? board.board?.id;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.split('\n')[0]); await A.screenshot({ path: `${D}/wb-fail-a.png` }); await Bo.screenshot({ path: `${D}/wb-fail-b.png` }); } };
const bf = (p) => p.frameLocator('iframe[title^="Whiteboards"]');
await step('both open the board through Trackr', async () => {
  await Promise.all([A.goto(`${B}/boards/${boardId}`), Bo.goto(`${B}/boards/${boardId}`)]);
  await bf(A).getByRole('button', { name: /Sticky note/ }).waitFor(); await bf(Bo).getByRole('button', { name: /Sticky note/ }).waitFor();
});
await step('each sees the other present', async () => {
  await bf(A).getByLabel(/Follow Bob Builder/).waitFor();
  await bf(Bo).getByLabel(/Follow Ada/).waitFor();
});
await step('a sticky note Ada adds shows up for Bob at once, and Bob\'s for Ada', async () => {
  await bf(A).getByRole('button', { name: /Sticky note/ }).click();
  await A.mouse.click(500, 400); await A.waitForTimeout(300); await A.keyboard.type('From Ada'); await A.keyboard.press('Escape');
  await bf(Bo).locator('[data-el]', { hasText: 'From Ada' }).first().waitFor();
  await bf(Bo).getByRole('button', { name: /Sticky note/ }).click();
  await Bo.mouse.click(850, 450); await Bo.waitForTimeout(300); await Bo.keyboard.type('From Bob'); await Bo.keyboard.press('Escape');
  await bf(A).locator('[data-el]', { hasText: 'From Bob' }).first().waitFor();
  await A.waitForTimeout(800);
  await A.screenshot({ path: `${D}/wb-ada.png` }); await Bo.screenshot({ path: `${D}/wb-bob.png` });
});
await step('kept after reload', async () => {
  await A.waitForTimeout(2500); await A.reload();
  await bf(A).locator('[data-el]', { hasText: 'From Bob' }).first().waitFor();
});
console.log('errors', errs); await b.close(); process.exit(failed ? 1 : 0);
