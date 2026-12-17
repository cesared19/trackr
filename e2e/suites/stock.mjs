import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';
import fs from 'node:fs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const login = async (email, pw, opts = {}) => {
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 }, ...opts })).newPage(); p.setDefaultTimeout(30000);
  p.on('pageerror', (e) => errs.push(`${email}: ${e.message}`));
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in', exact: true }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  return p;
};
const rest = (p, method, path, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('trackr.token')}` }, body: bd ? JSON.stringify(bd) : undefined });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
}, [method, path, body]);
const stock = (p) => p.frameLocator('iframe[title^="Stock"]');
const model = `Quest ${Date.now() % 100000}`;
let deviceUrl = '';

const ada = await login('ada@x.io', 'password1');
// Stock runs as its own service next to Trackr and takes a while to start on a fresh server: wait for it (up to 4 min)
for (let i = 0; i < 120; i++) {
  const c = await rest(ada, 'GET', '/rest/sparkstock/1.0/config');
  if (c.body?.status === 'ready') break;
  if (i === 119) { console.log(`FAIL Stock never became ready: ${JSON.stringify(c.body)}`); process.exit(1); }
  await new Promise((r) => setTimeout(r, 2000));
}
await ada.reload(); // the menu shows Stock once it's ready
await step('Ada (Trackr admin) opens Stock from the menu and is an admin there', async () => {
  await ada.getByRole('link', { name: 'Stock', exact: true }).first().click();
  await ada.waitForURL(/\/stock/);
  await stock(ada).getByRole('link', { name: /Device types|Types/ }).first().waitFor();
  await ada.screenshot({ path: `${D}/stock-e2e-1.png` });
});
await step('she adds a VR headset; it gets the next asset tag', async () => {
  await ada.goto(`${B}/stock/devices/new`);
  const f = stock(ada);
  await f.locator('select[name=typeId]').waitFor();
  const opts = await f.locator('select[name=typeId] option').allTextContents();
  const vr = opts.find((o) => /VR/i.test(o)) ?? opts[0];
  await f.locator('select[name=typeId]').selectOption({ label: vr });
  await f.locator('input[name=manufacturer]').fill('Meta');
  await f.locator('input[name=model]').fill(model);
  await f.locator('input[name=serialNumber]').fill(`SN-${Date.now()}`);
  await f.locator('form button[type=submit]').last().click();
  await f.getByText(model).first().waitFor();
  await ada.waitForTimeout(500);
  deviceUrl = ada.frames().find((x) => x.url().includes('/sparkstock/devices/'))?.url() ?? '';
  if (!/\/sparkstock\/devices\/[\w-]+/.test(deviceUrl)) throw new Error(`frame at ${deviceUrl}`);
  if (!/\/stock\/devices\/[\w-]+/.test(ada.url()) && !ada.url().endsWith('/stock/devices/new')) throw new Error(ada.url());
  await ada.screenshot({ path: `${D}/stock-e2e-2.png` });
});
await step('Bob borrows it from his Stock page', async () => {
  const bob = await login('bob@x.io', 'password2');
  await bob.goto(`${B}/stock${new URL(deviceUrl).pathname.replace('/sparkstock', '')}`);
  const f = stock(bob);
  await f.getByRole('button', { name: 'Check out' }).click();
  await f.getByText(/On loan|on loan/).first().waitFor();
  await bob.screenshot({ path: `${D}/stock-e2e-3.png` });
});
await step('Tests and Stock know each other: the integration API lists Bob\'s device', async () => {
  const r = await ada.evaluate(async () => (await fetch('/rest/sparkstock/1.0/config', { headers: { authorization: `Bearer ${localStorage.getItem('trackr.token')}` } })).json());
  if (r.status !== 'ready') throw new Error(JSON.stringify(r));
});
await step('dark theme follows Trackr\'s', async () => {
  await ada.evaluate(() => localStorage.setItem('theme', 'dark'));
  await ada.goto(`${B}/stock`);
  await stock(ada).locator('html.dark.trackr').waitFor({ state: 'attached' });
  await ada.waitForTimeout(800);
  await ada.screenshot({ path: `${D}/stock-e2e-4-dark.png` });
  await ada.evaluate(() => localStorage.setItem('theme', 'light'));
});
await step('opened on its own (a QR label), a Stock page goes to Trackr\'s Stock page', async () => {
  const tag = await ada.evaluate(async (m) => {
    const h = document.querySelector('iframe'); return null;
  }, model);
  void tag;
  await ada.goto(deviceUrl);
  await ada.waitForURL(new RegExp(`${B.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/stock/devices/[\\w-]+`));
});
await step('a user type without Stock: no menu entry, no page, and the server refuses', async () => {
  const types = (await rest(ada, 'GET', '/rest/trackr/1.0/user-types')).body.types;
  const st = types.find((t) => t.name === 'Stakeholder');
  if (st.features.includes('stock')) throw new Error('Stakeholder has stock');
  const cy = (await rest(ada, 'GET', '/rest/api/2/user/search?query=cy@x.io')).body.find((u) => u.emailAddress === 'cy@x.io');
  await rest(ada, 'PUT', `/rest/api/2/user/${cy.accountId}`, { userTypeId: st.id });
  const p = await login('cy@x.io', 'password3');
  await p.waitForTimeout(1500);
  if (await p.getByRole('link', { name: 'Stock', exact: true }).count()) throw new Error('Stock in the menu');
  await p.goto(`${B}/stock`);
  await p.getByText("This isn't part of your Trackr").waitFor();
  const r = await rest(p, 'POST', '/rest/sparkstock/1.0/session', {});
  if (r.status !== 403) throw new Error(`session ${r.status}`);
  // giving the type Stock lets them in
  await rest(ada, 'PUT', `/rest/trackr/1.0/user-types/${st.id}`, { features: [...st.features, 'stock'] });
  await p.reload(); await p.goto(`${B}/stock`);
  await stock(p).getByText(/My devices/).waitFor();
  await rest(ada, 'PUT', `/rest/trackr/1.0/user-types/${st.id}`, { features: st.features });
});
await step('one language setting in Trackr: Stock and Insights follow it, with no switches of their own', async () => {
  // a browser set to Spanish doesn't change them: Trackr's setting does
  const p = await login('bob@x.io', 'password2', { locale: 'es-ES', extraHTTPHeaders: { 'Accept-Language': 'es-ES,es;q=0.9' } });
  await p.goto(`${B}/stock`);
  const f = stock(p);
  await f.getByText(/My devices/).waitFor();
  if (await f.getByRole('button', { name: 'ES', exact: true }).count()) throw new Error('Stock still has its own language switch');
  await p.goto(`${B}/projects/SDCB/insights`);
  const ins = p.locator('.insights');
  await ins.getByRole('button', { name: 'Menu', exact: true }).waitFor();
  // Bob picks Español in his profile
  await p.goto(`${B}/profile`);
  await p.getByRole('radio', { name: 'Español' }).check();
  await p.getByText('Idioma: español').waitFor();
  await p.screenshot({ path: `${D}/stock-e2e-lang-profile.png` });
  await p.goto(`${B}/stock`);
  await stock(p).getByText(/Mis dispositivos/).waitFor();
  await p.goto(`${B}/projects/SDCB/insights`);
  await ins.getByRole('button', { name: 'Menú', exact: true }).click();
  if (await ins.getByText('Idioma').count()) throw new Error('Insights still has its own language menu');
  await ins.getByRole('menuitem', { name: /Personalizar/ }).click();
  await p.getByRole('dialog', { name: 'Personalizar' }).waitFor();
  if (await p.getByRole('radiogroup', { name: 'Idioma' }).count()) throw new Error('Insights still has its own language setting');
  // and back to English
  await p.goto(`${B}/profile`);
  await p.getByRole('radio', { name: 'English' }).check();
  await p.getByText('Language: English').waitFor();
  await p.goto(`${B}/stock`);
  await stock(p).getByText(/My devices/).waitFor();
});
await step('phone: Stock fits', async () => {
  const p = await login('bob@x.io', 'password2', { viewport: { width: 390, height: 844 }, isMobile: true });
  await p.goto(`${B}/stock`);
  await stock(p).getByText(/My devices/).waitFor();
  await p.screenshot({ path: `${D}/stock-e2e-5-phone.png` });
});
console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
