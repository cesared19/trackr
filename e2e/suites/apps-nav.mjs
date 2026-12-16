// Every page of Tests (SparkyTC) and Stock (SparkStock) inside Trackr, reached the way people do: by clicking their
// menus, in every order that returns to the home page. Their routers load each page's data from /<app>/<page>.data
// (and the home page's from /sparkstock.data or /sparkytc/_root.data); a response Trackr doesn't forward shows "Something went wrong".
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 500)); } };
const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.setDefaultTimeout(30000);
p.on('pageerror', (e) => errs.push(e.message));
const bad = [];
p.on('response', (r) => {
  const u = new URL(r.url());
  if (!/^\/(sparkytc|sparkstock)/.test(u.pathname)) return;
  const type = r.headers()['content-type'] ?? '';
  if (r.status() >= 500 || (u.pathname.endsWith('.data') && r.status() === 404) || (u.pathname.endsWith('.data') && !type.includes('text/x-script'))) bad.push(`${r.status()} ${u.pathname} ${type}`);
});
await p.goto(`${B}/login`); await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in', exact: true }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
const cfg = (path) => p.evaluate(async (u) => (await fetch(u, { headers: { authorization: `Bearer ${localStorage.getItem('trackr.token')}` } })).json().catch(() => null), path);

const broken = async (frame) => {
  const t = await frame.locator('body').innerText().catch(() => '');
  return /Something went wrong|Unable to decode|Algo salió mal|Application Error/i.test(t) ? t.slice(0, 200) : null;
};

// homeData: where each app's router loads its home page's data (React Router 7: <base>/_root.data; Remix 2: <base>.data)
for (const [name, page, base, config, homeData] of [['Tests', '/tests', '/sparkytc', '/rest/sparkytc/1.0/config', '/sparkytc/_root.data'], ['Stock', '/stock', '/sparkstock', '/rest/sparkstock/1.0/config', '/sparkstock.data']]) {
  let c;
  for (let i = 0; i < 120; i++) { c = await cfg(config); if (c?.status === 'ready' || c?.status === 'off') break; await new Promise((r) => setTimeout(r, 2000)); }
  if (c?.status !== 'ready') { console.log(`   (${name} is not running here: skipped)`); continue; }
  await step(`${name}: every page linked from its home page opens, and each goes back to the home page`, async () => {
    bad.length = 0;
    await p.goto(`${B}${page}`);
    const f = p.frameLocator(`iframe[title^="${name}"]`);
    await f.locator('a').first().waitFor();
    await p.waitForLoadState('networkidle');
    const hrefs = [...new Set(await f.locator(`a[href^="${base}"]`).evaluateAll((as) => as.map((a) => a.getAttribute('href')).filter((h) => !h.includes('/sso'))))];
    if (hrefs.length < 3) throw new Error(`only ${hrefs.length} menu links: ${hrefs.join(', ')}`);
    const home = hrefs.find((h) => h === base || h === `${base}/`) ?? `${base}/`;
    const visit = async (h) => {
      await f.locator(`a[href="${h}"]:visible`).first().click();
      await p.waitForLoadState('networkidle'); await p.waitForTimeout(300);
      const e = await broken(f);
      if (e) throw new Error(`${h}: ${e}`);
    };
    const seen = [];
    for (const h of hrefs.filter((x) => x !== home)) { await visit(h); seen.push(h); await visit(home); }
    if (bad.length) throw new Error(`responses not forwarded: ${[...new Set(bad)].join('; ')}`);
    console.log(`   ${seen.length} pages: ${seen.join(' ')}`);
  });
  await step(`${name}: its home page's data comes from the app, not Trackr`, async () => {
    const r = await p.evaluate(async (u) => { const x = await fetch(u); return { s: x.status, t: x.headers.get('content-type'), b: (await x.text()).slice(0, 200) }; }, homeData);
    if (!String(r.t).includes('text/x-script') || r.s === 404 || /No route matches/.test(r.b)) throw new Error(`${homeData}: ${r.s} ${r.t} ${r.b}`);
  });
}
await p.screenshot({ path: `${D}/apps-nav.png` });
console.log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors');
await b.close();
if (failed || errs.length) { console.log(failed, 'FAILED'); process.exit(1); }
