import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.setDefaultTimeout(15000);
p.on('pageerror', (e) => errs.push(e.message));
await p.goto(`${B}/login`); await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in', exact: true }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
const scim = async (token, method, path, body) => { const r = await fetch(`${B}/scim/v2${path}`, { method, headers: { 'content-type': 'application/scim+json', authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
let token;
await step('Ada makes a SCIM token; it is shown once', async () => {
  await p.goto(`${B}/admin/sign-in`);
  await p.getByRole('heading', { name: 'Automatic provisioning (SCIM)' }).waitFor();
  await p.getByLabel('Token name').fill('Okta');
  await p.getByRole('button', { name: 'Make a token' }).click();
  token = await p.getByLabel('New SCIM token').inputValue();
  if (!token.startsWith('scim_')) throw new Error(token);
  await p.locator('section', { hasText: 'Automatic provisioning' }).screenshot({ path: `${D}/scim-1-token.png` });
});
await step('the identity provider creates a person and a group with that token', async () => {
  const u = await scim(token, 'POST', '/Users', { userName: `pat${Date.now()}@x.io`, name: { givenName: 'Pat', familyName: 'Provisioned' }, active: true, externalId: 'okta-pat' });
  if (u.status !== 201) throw new Error(JSON.stringify(u));
  const g = await scim(token, 'POST', '/Groups', { displayName: `Okta Engineering ${Date.now() % 1000}`, members: [{ value: u.body.id }] });
  if (g.status !== 201) throw new Error(JSON.stringify(g));
  await p.goto(`${B}/people`);
  await p.getByRole('row', { name: /Pat Provisioned/ }).first().getByText('Provisioned', { exact: true }).waitFor();
  await p.goto(`${B}/admin/groups?group=${g.body.id}`);
  await p.getByText('From your identity provider').waitFor();
  await p.getByText(/Pushed by your identity provider/).waitFor();
  await p.reload(); await p.goto(`${B}/admin/sign-in`);
  await p.getByText(/last used/).first().waitFor();
});
await step('sign-ins can be set to expire', async () => {
  await p.getByRole('combobox', { name: 'Sign people out' }).click();
  await p.getByRole('option', { name: 'After 30 days' }).click();
  await p.getByText(/Saved. Longer sign-ins end/).waitFor();
  await p.locator('section', { hasText: 'Sign-ins' }).last().screenshot({ path: `${D}/scim-2-sessions.png` });
  await p.getByRole('combobox', { name: 'Sign people out' }).click();
  await p.getByRole('option', { name: /Never/ }).click();
});
await step('revoking the token stops provisioning', async () => {
  p.once('dialog', (d) => d.accept());
  await p.getByRole('row', { name: /Okta/ }).first().getByRole('button', { name: 'Revoke' }).click();
  await p.waitForTimeout(500);
  if ((await scim(token, 'GET', '/Users')).status !== 401) throw new Error('still works');
});
console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
