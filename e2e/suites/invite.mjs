import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const page = async (opts = {}) => { const c = await b.newContext({ viewport: { width: 1300, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], ...opts }); const p = await c.newPage(); p.setDefaultTimeout(20000); p.on('pageerror', (e) => errs.push(e.message)); return p; };
const rest = (p, method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);
const ada = await page();
await ada.goto(`${B}/login`); await ada.getByLabel('Email').fill('ada@x.io'); await ada.getByLabel('Password').fill('password1');
await ada.getByRole('button', { name: 'Log in', exact: true }).click(); await ada.waitForURL((u) => !u.pathname.startsWith('/login'));
const email = `gwen${Date.now() % 100000}@partner.io`;
let link = '';

await step('Ada invites a guest to one project from People', async () => {
  await ada.goto(`${B}/people`);
  await ada.getByRole('button', { name: 'Invite people' }).click();
  await ada.getByLabel('Email addresses').fill(email);
  // with a single project to offer, the dialog fills it in; otherwise add a row and choose it
  const projectPick = ada.getByRole('combobox', { name: 'Project', exact: true });
  if (!(await projectPick.count())) await ada.getByRole('button', { name: 'Add a project' }).click();
  if (!/SDCB/.test(await projectPick.first().textContent())) {
    await projectPick.first().click();
    await ada.getByRole('option', { name: /SDCB/ }).first().click();
  }
  await ada.getByLabel('Message').fill('Welcome to our tracker!');
  await ada.screenshot({ path: `${D}/inv-1-modal.png` });
  await ada.getByRole('button', { name: 'Send invitations' }).click();
  await ada.getByText('Invitations sent').waitFor();
  link = await ada.getByLabel(`Invitation link for ${email}`).inputValue();
  if (!/\/invite\/[\w-]+$/.test(link)) throw new Error(link);
  await ada.screenshot({ path: `${D}/inv-2-sent.png` });
  await ada.getByRole('button', { name: 'Done' }).click();
  await ada.getByRole('heading', { name: 'Invitations' }).waitFor();
  await ada.getByRole('row', { name: new RegExp(email) }).waitFor();
});

await step('the guest opens the link, chooses a password and lands in Trackr with only that project', async () => {
  const g = await page();
  await g.goto(link);
  await g.getByRole('heading', { name: 'Ada Admin invited you' }).waitFor();
  await g.getByText('Welcome to our tracker!').waitFor();
  await g.screenshot({ path: `${D}/inv-3-page.png` });
  await g.getByLabel('Your name').fill('Gwen Guest');
  await g.getByLabel('Password').fill('password9');
  await g.getByRole('button', { name: 'Join' }).click();
  await g.waitForURL((u) => !u.pathname.startsWith('/invite'));
  const projects = (await rest(g, 'GET', '/rest/api/2/project')).body.map((p) => p.key);
  if (projects.length !== 1 || projects[0] !== 'SDCB') throw new Error(projects.join(','));
  await g.waitForTimeout(800);
  for (const part of ['Whiteboards', 'Tests', 'Stock', 'People', 'Dashboards']) {
    if (await g.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: part, exact: true }).count()) throw new Error(`${part} in a guest's menu`);
  }
  { // Docs: only the spaces linked to the project she was given (not open ones); she can't create spaces
    const n = Date.now() % 100000;
    await rest(ada, 'POST', '/rest/docs/1.0/spaces', { key: `GL${n}`, name: `Linked ${n}`, projectKey: 'SDCB' });
    await rest(ada, 'POST', '/rest/docs/1.0/spaces', { key: `GO${n}`, name: `Open ${n}` });
    await g.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Docs', exact: true }).click();
    await g.locator('.space-card', { hasText: `Linked ${n}` }).waitFor();
    const subs = await g.locator('.space-card .muted.small').allTextContents();
    if (!subs.every((t) => t.includes('SDCB'))) throw new Error('a space not linked to her project: ' + subs.join(' | '));
    if (await g.getByRole('button', { name: /Create (your first )?space/ }).count()) throw new Error('guest can create spaces');
    await g.goBack();
  }
  await g.screenshot({ path: `${D}/inv-4-guest.png` });
  await g.goto(link);
  await g.getByText(/already accepted/).waitFor();
});

await step('People shows them as a guest; the invitation is no longer pending', async () => {
  await ada.goto(`${B}/people`);
  await ada.getByRole('row', { name: /Gwen Guest/ }).first().locator('.guest-chip').waitFor();
  if (await ada.getByRole('row', { name: new RegExp(email) }).filter({ hasText: 'Withdraw' }).count()) throw new Error('still pending');
});

await step('from a project\'s Access tab, invite by email with the project filled in; withdraw it', async () => {
  await ada.goto(`${B}/projects/SDCB/settings?tab=access`);
  await ada.getByRole('button', { name: 'Invite someone by email' }).click();
  await ada.getByLabel('Email addresses').fill(`later${Date.now() % 100000}@partner.io`);
  const chosen = await ada.getByRole('combobox', { name: 'Project', exact: true }).innerText();
  if (!/SDCB/.test(chosen)) throw new Error(`project not filled in: ${chosen}`);
  await ada.getByRole('button', { name: 'Send invitations' }).click();
  await ada.getByRole('button', { name: 'Done' }).click();
  await ada.getByRole('heading', { name: 'Invitations' }).waitFor();
  ada.once('dialog', (d) => d.accept());
  await ada.getByRole('button', { name: 'Withdraw' }).first().click();
  await ada.waitForTimeout(800);
  await ada.screenshot({ path: `${D}/inv-5-access.png`, fullPage: true });
});

await step('phone: the invitation page fits', async () => {
  const p = await page({ viewport: { width: 390, height: 844 }, isMobile: true });
  const r = await rest(ada, 'POST', '/rest/trackr/1.0/invitations', { emails: `ph${Date.now() % 100000}@partner.io`, kind: 'guest', projects: [{ key: 'SDCB', role: 'viewer' }] });
  await p.goto(r.body.sent[0].link);
  await p.getByRole('button', { name: 'Join' }).waitFor();
  await p.screenshot({ path: `${D}/inv-6-phone.png` });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (over > 2) throw new Error(`overflows by ${over}px`);
});
console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
