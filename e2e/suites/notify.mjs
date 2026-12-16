// Notification settings: Ada sends a project's comment emails to Cy too (Project settings → Notifications); Bob's
// comment then reaches Cy (in the delivery log). Cy chooses a daily digest in her profile: the next comment isn't
// emailed to her straight away.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const auth = (u, pw) => ({ authorization: 'Basic ' + btoa(`${u}:${pw}`), 'content-type': 'application/json' });
const H = auth('ada@x.io', 'password1');
const api = async (m, u, body, h = H) => { const r = await fetch(B + u, { method: m, headers: h, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const KEY = 'NO' + (Date.now() % 10000);
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Notify ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const issue = (await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary: 'Who hears about this', issuetype: { name: 'Task' } } })).key;
const mailsTo = async (who) => (await api('GET', '/rest/delivery/log?kind=email')).values.filter((v) => v.target === who && (v.description ?? '').includes(issue)).length;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const ctx = await b.newContext({ viewport: { width: 1400, height: 950 } });
const p = await ctx.newPage(); p.setDefaultTimeout(10000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); p.on('dialog', (d) => d.accept());
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const signIn = async (email, pw) => {
  await ctx.clearCookies(); await p.goto(`${B}/login`); await p.evaluate(() => localStorage.clear());
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
};
await signIn('ada@x.io', 'password1');

await step('Ada adds Cy to the people told about comments', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=notifications`);
  const add = p.getByRole('combobox', { name: 'Add to Comment added' });
  await add.click();
  await p.getByRole('option', { name: 'Cy', exact: false }).filter({ hasNotText: 'group' }).first().click();
  await p.getByRole('row', { name: /Comment added/ }).getByText(/^Cy/).waitFor();
  if (!(await p.getByLabel('Comment added: Watchers').isChecked())) throw new Error('defaults lost');
  await p.screenshot({ path: `${D}/notifications.png` });
});
await step('Bob comments: Cy gets an email', async () => {
  const before = await mailsTo('cy@x.io');
  await api('POST', `/rest/api/2/issue/${issue}/comment`, { body: 'Bob was here' }, auth('bob@x.io', 'password2'));
  for (let i = 0; i < 20 && (await mailsTo('cy@x.io')) === before; i++) await wait(150);
  if ((await mailsTo('cy@x.io')) !== before + 1) throw new Error('no email to Cy');
});
await step('Cy picks a daily digest; the next comment waits for it', async () => {
  await signIn('cy@x.io', 'password3');
  await p.goto(`${B}/profile`);
  await p.getByLabel('One email a day: a digest of everything since the last one').click();
  await p.getByText('You\'ll get one email a day').waitFor();
  const me = await api('GET', '/rest/api/2/myself', null, auth('cy@x.io', 'password3'));
  if (!me.emailDigest) throw new Error('not saved');
  const before = await mailsTo('cy@x.io');
  await api('POST', `/rest/api/2/issue/${issue}/comment`, { body: 'Again' }, auth('bob@x.io', 'password2'));
  await wait(800);
  if ((await mailsTo('cy@x.io')) !== before) throw new Error('emailed straight away');
  await p.getByLabel('Email me as things happen').click();
  await p.getByText('You\'ll get an email for each change').waitFor();
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
