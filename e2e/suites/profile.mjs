// Profile settings: sections on the left (Profile, Preferences, Notifications, Security, API tokens); the theme is
// saved with the person; a new password needs the current one; signing out everywhere else keeps this sign-in.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const login = async (email, pw, opts = {}) => {
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 }, ...opts })).newPage(); p.setDefaultTimeout(20000);
  p.on('pageerror', (e) => errs.push(`${email}: ${e.message}`));
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in', exact: true }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  return p;
};
const rest = (p, method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);

const p = await login('cy@x.io', 'password3');
const side = () => p.getByRole('complementary', { name: 'Your settings' });

await step('the sections are on the left, one at a time', async () => {
  await p.goto(`${B}/profile`);
  await p.getByRole('heading', { name: 'Profile', level: 1 }).waitFor();
  for (const [link, heading] of [['Preferences', 'Preferences'], ['Notifications', 'Notifications'], ['Security', 'Security'], ['API tokens', 'API tokens']]) {
    await side().getByRole('link', { name: link }).click();
    await p.getByRole('heading', { name: heading, level: 1 }).waitFor();
  }
  await p.screenshot({ path: `${D}/profile-1-tokens.png` });
});

await step('a new name is saved', async () => {
  await p.goto(`${B}/profile`);
  await p.getByLabel('Full name').fill('Cy Profile');
  await p.getByRole('button', { name: 'Save', exact: true }).click();
  await p.getByText('Profile saved').waitFor();
  if ((await rest(p, 'GET', '/rest/api/2/myself')).body.displayName !== 'Cy Profile') throw new Error('not saved');
  await rest(p, 'PUT', `/rest/api/2/user/${(await rest(p, 'GET', '/rest/api/2/myself')).body.accountId}`, { displayName: 'Cy Cobb' });
});

await step('the theme is saved with the person and follows them to another browser', async () => {
  await p.goto(`${B}/profile/preferences`);
  await p.locator('.settings-main').getByRole('radio', { name: 'Dark' }).check();
  await p.waitForFunction(() => document.documentElement.classList.contains('dark'));
  await p.screenshot({ path: `${D}/profile-2-preferences.png` });
  for (let i = 0; i < 20 && (await rest(p, 'GET', '/rest/api/2/myself')).body.theme !== 'dark'; i++) await p.waitForTimeout(150);
  const other = await login('cy@x.io', 'password3');
  await other.waitForFunction(() => document.documentElement.classList.contains('dark'));
  // and the top bar's switch saves it too
  await other.getByRole('radio', { name: 'Light' }).first().click();
  await other.waitForFunction(() => !document.documentElement.classList.contains('dark'));
  for (let i = 0; i < 20 && (await rest(other, 'GET', '/rest/api/2/myself')).body.theme !== 'light'; i++) await other.waitForTimeout(150);
  if ((await rest(other, 'GET', '/rest/api/2/myself')).body.theme !== 'light') throw new Error('top bar choice not saved');
  await other.context().close();
  await rest(p, 'PUT', `/rest/api/2/user/${(await rest(p, 'GET', '/rest/api/2/myself')).body.accountId}`, { theme: 'system' });
});

await step('a new password needs the current one', async () => {
  await p.goto(`${B}/profile/security`);
  await p.getByRole('heading', { name: 'Ways to sign in' }).waitFor();
  await p.getByLabel('Current password').fill('not-it');
  await p.getByLabel('New password', { exact: true }).fill('password3b');
  await p.getByLabel('Confirm new password').fill('password3b');
  await p.getByRole('button', { name: 'Change password' }).click();
  await p.getByText('Your current password is not right.').waitFor();
  await p.getByLabel('Current password').fill('password3');
  await p.getByRole('button', { name: 'Change password' }).click();
  await p.getByText('Password changed.').waitFor();
  const again = await login('cy@x.io', 'password3b'); // the new one works
  await again.context().close();
});

await step('sign out everywhere else: the other browser is signed out, this one stays', async () => {
  const other = await login('cy@x.io', 'password3b');
  await p.goto(`${B}/profile/security`);
  await p.getByText(/other sign-in/).first().waitFor();
  p.once('dialog', (d) => d.accept());
  await p.getByRole('button', { name: 'Sign out everywhere else' }).click();
  await p.getByText(/Signed out of \d+ other place/).waitFor();
  await p.getByText('Only this one').waitFor();
  await p.screenshot({ path: `${D}/profile-3-security.png` });
  if ((await rest(other, 'GET', '/rest/api/2/myself')).status !== 401) throw new Error('the other browser is still signed in');
  if ((await rest(p, 'GET', '/rest/api/2/myself')).status !== 200) throw new Error('this browser was signed out');
  await other.context().close();
  // back to the fixture's password
  await rest(p, 'PUT', '/rest/trackr/1.0/myself/password', { current: 'password3b', password: 'password3' });
});

await step('API tokens: make one, see it once, revoke it', async () => {
  await p.goto(`${B}/profile/tokens`);
  await p.getByLabel('Label').fill('e2e script');
  await p.getByRole('button', { name: 'Create token' }).click();
  await p.getByRole('dialog', { name: 'Copy your new API token' }).waitFor();
  await p.keyboard.press('Escape');
  await p.getByText('e2e script').waitFor();
  p.once('dialog', (d) => d.accept());
  await p.getByRole('button', { name: 'Revoke' }).first().click();
  await p.getByText('No tokens.').waitFor();
});

await step('phone: the sections become a row at the top', async () => {
  const ph = await login('cy@x.io', 'password3', { viewport: { width: 390, height: 844 }, isMobile: true });
  await ph.goto(`${B}/profile/preferences`);
  await ph.getByRole('heading', { name: 'Preferences', level: 1 }).waitFor();
  const overflow = await ph.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) throw new Error('the page is wider than the phone');
  await ph.screenshot({ path: `${D}/profile-4-phone.png` });
});

console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors');
await b.close();
if (failed || errs.length) { console.log(failed, 'FAILED'); process.exit(1); }
