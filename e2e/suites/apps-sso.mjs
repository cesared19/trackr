import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';
import http from 'node:http'; import fs from 'node:fs'; import crypto from 'node:crypto';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const ctxPage = async (opts = {}) => { const c = await b.newContext({ viewport: { width: 1200, height: 860 }, ...opts }); const p = await c.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errs.push(e.message)); return p; };
const rest = (p, method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);
/** The "system browser": opens the start address, signs in at the stand-in Google, returns the trackr:// link it hands back. */
async function systemBrowser(url, email) {
  const p = await ctxPage();
  await p.goto(url);
  await p.getByLabel('Email').fill(email); await p.getByLabel('Workspace domain').fill('x.io');
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByRole('heading', { name: /Signed in|Couldn't sign in/ }).waitFor();
  await p.screenshot({ path: `${D}/apps-sso-browser.png` });
  const link = await p.locator('#back').getAttribute('href');
  await p.context().close();
  return link;
}

// Google on, for x.io
const admin = await ctxPage();
await admin.goto(`${B}/login`); await admin.getByLabel('Email').fill('ada@x.io'); await admin.getByLabel('Password').fill('password1');
await admin.getByRole('button', { name: 'Log in', exact: true }).click(); await admin.waitForURL((u) => !u.pathname.startsWith('/login'));
const on = await rest(admin, 'PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: true, clientId: 'e2e-client.apps.example', clientSecret: 'e2e-secret', allowedDomains: 'x.io', autoCreate: false });
if (on.status !== 200) throw new Error(JSON.stringify(on.body));

await step('desktop app: Continue with Google goes to the default browser, comes back signed in', async () => {
  const app = await ctxPage();
  // what preload.cjs + main.cjs do: keep a verifier, open the start address in the default browser
  await app.exposeFunction('__openExternal', (u) => { app.__opened = u; });
  await app.addInitScript(() => {
    window.trackrNative = { platform: 'darwin', signIn: async (provider, next) => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const verifier = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const ch = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      sessionStorage.setItem('v', verifier);
      window.__openExternal(`${location.origin}/auth/sso/${provider}/app?challenge=${ch}&returnTo=${encodeURIComponent(next)}`);
    } };
  });
  await app.goto(`${B}/dashboards`);
  await app.getByRole('button', { name: 'Continue with Google' }).click();
  await app.waitForFunction(() => true);
  for (let i = 0; i < 50 && !app.__opened; i++) await app.waitForTimeout(100);
  if (!app.__opened?.includes('/auth/sso/google/app?challenge=')) throw new Error(`opened ${app.__opened}`);
  if (!app.url().includes('/login')) throw new Error('the app window navigated away');
  const link = new URL(await systemBrowser(app.__opened, 'bob@x.io'));
  if (link.protocol !== 'trackr:' || !link.searchParams.get('code')) throw new Error(link.toString());
  // what main.cjs does with trackr://signed-in
  const verifier = await app.evaluate(() => sessionStorage.getItem('v'));
  await app.goto(`${B}/login?sso=${link.searchParams.get('code')}&next=${encodeURIComponent(link.searchParams.get('next'))}#verifier=${verifier}`);
  await app.waitForURL(`${B}/dashboards`);
  const me = await rest(app, 'GET', '/rest/api/2/myself');
  if (me.body.emailAddress !== 'bob@x.io') throw new Error(JSON.stringify(me.body));
});

await step("a code caught by another app (no verifier) doesn't sign in", async () => {
  const v = crypto.randomBytes(32).toString('base64url');
  const ch = crypto.createHash('sha256').update(v).digest('base64url');
  const link = new URL(await systemBrowser(`${B}/auth/sso/google/app?challenge=${ch}`, 'bob@x.io'));
  const thief = await ctxPage();
  await thief.goto(`${B}/login?sso=${link.searchParams.get('code')}`);
  await thief.getByText(/started by another app/).waitFor();
});

// the mobile app's own start page (www/index.html) at a local origin, with Capacitor's Browser and App plugins stubbed
const www = fs.readFileSync(`${ROOT}/apps/mobile/www/index.html`, 'utf8');
const local = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(www); }).listen(8301);

await step('mobile app: the sign-in page hands over to the app page, which opens the browser and finishes from the deep link', async () => {
  const app = await ctxPage({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Mobile TrackrApp/2 (mobile)' });
  await app.exposeFunction('__browserOpen', (u) => { app.__opened = u; });
  await app.addInitScript((base) => {
    if (location.port !== '8301') return;
    localStorage.setItem('trackr.server', base);
    window.Capacitor = { Plugins: {
      Browser: { open: async ({ url }) => window.__browserOpen(url), close: async () => {} },
      App: { addListener: (ev, fn) => { window.__deepLink = fn; }, getLaunchUrl: async () => null },
    } };
  }, B);
  // https://localhost (the Android app's own pages) isn't a real place in a test browser: send it to the stand-in app page
  await app.route(/^https:\/\/localhost\/.*/, (r) => r.fulfill({ status: 302, headers: { location: r.request().url().replace('https://localhost', 'http://localhost:8301') } }));
  await app.goto(`${B}/login?next=/projects`);
  await app.screenshot({ path: `${D}/apps-sso-mobile-login.png` });
  await app.getByRole('button', { name: 'Continue with Google' }).click();
  await app.waitForURL(/localhost:8301\/index.html\?sso=google/);
  await app.getByText('Finish signing in in your browser…').waitFor();
  await app.screenshot({ path: `${D}/apps-sso-mobile-waiting.png` });
  for (let i = 0; i < 50 && !app.__opened; i++) await app.waitForTimeout(100);
  if (!app.__opened?.startsWith(`${B}/auth/sso/google/app?challenge=`)) throw new Error(`opened ${app.__opened}`);
  const link = await systemBrowser(app.__opened, 'bob@x.io');
  await app.evaluate((l) => window.__deepLink({ url: l }), link);
  await app.waitForURL(`${B}/projects`);
  const me = await rest(app, 'GET', '/rest/api/2/myself');
  if (me.body.emailAddress !== 'bob@x.io') throw new Error(JSON.stringify(me.body));
  await app.screenshot({ path: `${D}/apps-sso-mobile-done.png` });
});

await step('mobile app: a refusal comes back to the app with the reason', async () => {
  const app = await ctxPage({ userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile TrackrApp/2 (mobile)' });
  await app.exposeFunction('__browserOpen', (u) => { app.__opened = u; });
  await app.addInitScript((base) => {
    if (location.port !== '8301') return;
    localStorage.setItem('trackr.server', base);
    window.Capacitor = { Plugins: { Browser: { open: async ({ url }) => window.__browserOpen(url), close: async () => {} }, App: { addListener: (ev, fn) => { window.__deepLink = fn; }, getLaunchUrl: async () => null } } };
  }, B);
  await app.route(/^https:\/\/localhost\/.*/, (r) => r.fulfill({ status: 302, headers: { location: r.request().url().replace('https://localhost', 'http://localhost:8301') } }));
  await app.goto(`${B}/login`);
  await app.getByRole('button', { name: 'Continue with Google' }).click();
  for (let i = 0; i < 50 && !app.__opened; i++) await app.waitForTimeout(100);
  const p = await ctxPage();
  await p.goto(app.__opened);
  await p.getByLabel('Email').fill('eve@gmail.com'); await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByRole('heading', { name: "Couldn't sign in" }).waitFor();
  const link = await p.locator('#back').getAttribute('href');
  await app.evaluate((l) => window.__deepLink({ url: l }), link);
  await app.getByText('Use your x.io Google account.').waitFor();
});

local.close();
await rest(admin, 'PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: false });
console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
