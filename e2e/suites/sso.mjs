import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const page = async (viewport = { width: 1300, height: 900 }) => {
  const ctx = await b.newContext({ viewport });
  const p = await ctx.newPage(); p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/401|403|400/.test(m.text()) && errs.push(`console: ${m.text()}`));
  return p;
};
const passwordLogin = async (p, email, pw) => {
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in', exact: true }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
};
/** On the stand-in provider's page: choose an account. */
const atProvider = async (p, email, hd, name) => {
  await p.waitForURL(/127\.0\.0\.1:8199\/authorize/);
  await p.getByLabel('Email').fill(email);
  if (name) await p.getByLabel('Name').fill(name);
  if (hd) await p.getByLabel('Workspace domain').fill(hd);
  await p.getByRole('button', { name: 'Continue' }).click();
};
const rest = (p, method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);

const ada = await page();
await passwordLogin(ada, 'ada@x.io', 'password1');
// clean start: Google off, nobody linked, no "dee"
await rest(ada, 'PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'everyone' });
await rest(ada, 'PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: false, autoCreate: false, clientId: '', allowedDomains: '' });
for (const id of [1, 2]) await rest(ada, 'DELETE', `/rest/trackr/1.0/sign-in/identities/${id}/google`);

await step('Ada sets up Google in System settings → Sign-in and runs a test sign-in', async () => {
  await ada.goto(`${B}/admin/sign-in`);
  await ada.getByRole('heading', { name: 'Google', exact: true }).waitFor();
  await ada.getByText('How to get a client ID and secret').click();
  await ada.getByLabel('Client ID').first().fill('e2e-client.apps.example');
  await ada.getByLabel('Client secret').first().fill('e2e-secret');
  await ada.getByLabel(/Allowed Google Workspace domains/).fill('x.io');
  await ada.getByRole('button', { name: 'Save' }).first().click();
  await ada.getByText('Google settings saved.').waitFor();
  await ada.screenshot({ path: `${D}/sso-1-settings.png`, fullPage: true });
  await ada.getByRole('button', { name: 'Test sign-in' }).first().click();
  await atProvider(ada, 'ada@x.io', 'x.io', 'Ada Admin');
  await ada.waitForURL(/\/admin\/sign-in/);
  await ada.getByText('Test sign-in worked').waitFor();
  await ada.getByText(/Ada Admin \(linked on first sign-in, by email\)/).waitFor();
  await ada.screenshot({ path: `${D}/sso-2-test.png` });
  if ((await rest(ada, 'GET', '/rest/auth/1/config')).body.sso.length) throw new Error('offered before it was turned on');
  await ada.getByLabel(/Show “Continue with Google”/).check();
  await ada.getByRole('button', { name: 'Save' }).first().click();
  await ada.getByText('On', { exact: true }).waitFor();
});

await step('Bob signs in with Google from the sign-in page and lands where he was going', async () => {
  const bob = await page();
  await bob.goto(`${B}/projects`);
  await bob.waitForURL(/\/login\?next=/);
  await bob.getByRole('button', { name: 'Continue with Google' }).waitFor();
  await bob.screenshot({ path: `${D}/sso-3-login.png` });
  await bob.getByRole('button', { name: 'Continue with Google' }).click();
  await atProvider(bob, 'bob@x.io', 'x.io');
  await bob.waitForURL(`${B}/projects`);
  await bob.getByRole('heading', { name: 'Projects' }).waitFor();
  const me = await rest(bob, 'GET', '/rest/api/2/myself');
  if (me.body.emailAddress !== 'bob@x.io') throw new Error(JSON.stringify(me.body));
  if (/sso=/.test(bob.url())) throw new Error('code left in the address');
});

await step('someone outside the Workspace is refused with a clear message', async () => {
  const eve = await page();
  await eve.goto(`${B}/login`);
  await eve.getByRole('button', { name: 'Continue with Google' }).click();
  await atProvider(eve, 'eve@gmail.com', '');
  await eve.waitForURL(/\/login/);
  await eve.getByText('Use your x.io Google account.').waitFor();
  await eve.screenshot({ path: `${D}/sso-4-refused.png` });
});

await step('with "create accounts" on, a new colleague gets an account with the chosen type', async () => {
  await ada.goto(`${B}/admin/sign-in`);
  await ada.getByLabel(/Create a Trackr account the first time/).first().check();
  await ada.getByRole('combobox', { name: 'User type for new people' }).click();
  await ada.getByRole('option', { name: 'Stakeholder' }).click();
  await ada.getByRole('button', { name: 'Save' }).first().click();
  await ada.getByText('Google settings saved.').first().waitFor();
  const dee = await page();
  await dee.goto(`${B}/login`);
  await dee.getByRole('button', { name: 'Continue with Google' }).click();
  await atProvider(dee, `dee${Date.now()}@x.io`, 'x.io', 'Dee Newcomer');
  await dee.waitForURL((u) => !u.pathname.startsWith('/login'));
  const me = await rest(dee, 'GET', '/rest/api/2/myself');
  if (me.body.displayName !== 'Dee Newcomer' || me.body.userType.name !== 'Stakeholder') throw new Error(JSON.stringify([me.body.displayName, me.body.userType]));
  await ada.reload();
  await ada.getByRole('cell', { name: /Dee Newcomer/ }).first().waitFor();
  await ada.getByText('Account created').first().waitFor();
  await ada.screenshot({ path: `${D}/sso-5-log.png`, fullPage: true });
  await ada.goto(`${B}/people`);
  await ada.getByRole('row', { name: /Bob/ }).getByText('Google').waitFor();
  await ada.screenshot({ path: `${D}/sso-6-people.png` });
});

await step('passwords for admins only: the sign-in page leads with Google; admins keep a way in', async () => {
  await ada.goto(`${B}/admin/sign-in`);
  await ada.getByRole('radio', { name: /passwords for administrators only/ }).click();
  await ada.getByText('Only administrators can use passwords now.').waitFor();
  const p = await page({ width: 390, height: 844 });
  await p.goto(`${B}/login`);
  await p.getByRole('button', { name: 'Continue with Google' }).waitFor();
  if (await p.getByLabel('Password').count()) throw new Error('password box shown');
  await p.screenshot({ path: `${D}/sso-7-ssoonly-phone.png` });
  await p.getByRole('button', { name: /Administrator\? Log in with a password/ }).click();
  await p.getByLabel('Email').fill('bob@x.io'); await p.getByLabel('Password').fill('password2');
  await p.getByRole('button', { name: 'Log in', exact: true }).click();
  await p.getByText(/passwords are for administrators only/).waitFor();
  await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
  await p.getByRole('button', { name: 'Log in', exact: true }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/login'));
});

// leave things as they were
await rest(ada, 'PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'everyone' });
await rest(ada, 'PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: false, autoCreate: false });
console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
