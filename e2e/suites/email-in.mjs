// Incoming email: Ada sets the address and makes a webhook address in System settings → Incoming email; a message
// from Bob to trackr+SDCB@ becomes an issue, his reply a comment, and both show under Recent mail.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); p.on('dialog', (d) => d.accept());
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const n = Date.now() % 100000;
const message = ({ subject, text, id }) => [
  'From: Bob Builder <bob@x.io>', 'To: trackr+sdcb@x.io', `Subject: ${subject}`, `Message-ID: <${id}.${n}@mail.test>`,
  'Date: ' + new Date().toUTCString(), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text, '',
].join('\r\n');

await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);

let hook, key;
// what a mail service does with an address like https://inbound:TOKEN@host/…: the credentials go in a header
const hookUrl = () => { const u = new URL(hook); u.username = ''; u.password = ''; return u.href; };
const hookAuth = () => { const u = new URL(hook); return `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}`; };
await step('Ada sets the address and makes a webhook address', async () => {
  await p.goto(`${B}/admin/incoming-email`);
  await p.getByLabel('The address people write to').fill('trackr@x.io');
  await p.getByRole('button', { name: 'Save', exact: true }).click();
  await p.getByText('Address saved.').waitFor();
  await p.getByText('trackr+KEY@x.io').first().waitFor();
  await p.getByRole('button', { name: /Make a (new )?webhook address/ }).click();
  hook = await p.getByLabel('Webhook address', { exact: true }).inputValue();
  // the token is the address's password: never in the query string, where logs keep it
  const u = new URL(hook);
  if (u.pathname !== '/rest/trackr/1.0/inbound-email' || u.search || u.username !== 'inbound' || !u.password) throw new Error(hook);
  await p.screenshot({ path: `${D}/settings.png`, fullPage: true });
});
await step('a message from Bob to trackr+SDCB@ becomes an issue', async () => {
  const r = await (await fetch(hookUrl(), { method: 'POST', headers: { 'content-type': 'message/rfc822', authorization: hookAuth() }, body: message({ subject: `Search ignores accents ${n}`, text: 'Searching "cafe" misses "café".', id: 'a' }) })).json();
  if (r.status !== 'issue') throw new Error(JSON.stringify(r));
  key = r.key;
  await p.goto(`${B}/browse/${key}`);
  await p.getByText(`Search ignores accents ${n}`, { exact: true }).first().waitFor();
  await p.getByText('Bob Builder').first().waitFor();
});
await step('his reply to the notification becomes a comment', async () => {
  const r = await (await fetch(hookUrl(), { method: 'POST', headers: { 'content-type': 'message/rfc822', authorization: hookAuth() },
    body: message({ subject: `Re: [Trackr] (${key}) Search ignores accents ${n}`, text: `Also "jalapeno".\r\n\r\nOn Mon, Ada wrote:\r\n> quoted`, id: 'b' }) })).json();
  if (r.status !== 'comment') throw new Error(JSON.stringify(r));
  await p.reload();
  await p.getByText('Also "jalapeno".').waitFor();
  if (await p.getByText('quoted').count()) throw new Error('quoted text kept');
});
await step('Recent mail lists both, linked to the issue', async () => {
  await p.goto(`${B}/admin/incoming-email`);
  await p.getByRole('cell', { name: `Search ignores accents ${n}`, exact: true }).waitFor();
  await p.getByRole('link', { name: key }).first().waitFor();
  await p.getByText('Comment', { exact: true }).first().waitFor();
  await p.getByRole('heading', { name: 'Recent mail' }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${D}/recent.png`, fullPage: true });
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
