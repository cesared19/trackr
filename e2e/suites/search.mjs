// The search palette: Ctrl+K from anywhere, results as you type (issues with highlighted text, Docs pages, projects),
// arrow keys and Enter to open; an issue key goes straight to the issue; a Stock device shows up too when Stock runs.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const H = { authorization: 'Basic ' + btoa('ada@x.io:password1'), 'content-type': 'application/json' };
const api = async (m, u, body) => { const r = await fetch(B + u, { method: m, headers: H, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const n = Date.now() % 100000;
const word = `zephyr${n}`;
const key = (await api('POST', '/rest/api/2/issue', { fields: { project: { key: 'SDCB' }, summary: `Checkout ${word} timeout`, description: `The ${word} gateway times out after 30 seconds.`, issuetype: { name: 'Bug' } } })).key;
const spaces = await api('GET', '/rest/docs/1.0/spaces');
const spaceKey = spaces[0]?.key ?? (await api('POST', '/rest/docs/1.0/spaces', { key: `SR${n}`, name: 'Search space' })).key;
await api('POST', '/rest/docs/1.0/pages', { spaceKey, title: `Runbook for ${word}`, body: `<p>Restart the ${word} gateway.</p>` });

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1300, height: 900 } }); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);

await step('Ctrl+K, a word: the issue (text highlighted) and the Docs page', async () => {
  await p.goto(`${B}/projects`);
  await p.getByRole('link', { name: 'SDCB Demo' }).waitFor(); // the app is up
  await p.keyboard.press('Control+k');
  const box = p.getByRole('dialog', { name: 'Search' });
  await box.getByLabel('Search everything').fill(word.slice(0, -2)); // a prefix is enough
  await box.getByRole('option', { name: new RegExp(key) }).waitFor();
  await box.locator('mark', { hasText: word }).first().waitFor();
  await box.getByRole('option', { name: new RegExp(`Runbook for ${word}`) }).waitFor();
  await p.screenshot({ path: `${D}/palette.png` });
  await box.getByLabel('Search everything').press('Enter'); // the first result: the issue
  await p.waitForURL(new RegExp(`/browse/${key}`));
});
await step('an issue key goes straight to it; the arrow keys reach the page', async () => {
  await p.keyboard.press('Control+k');
  let box = p.getByRole('dialog', { name: 'Search' });
  await box.getByLabel('Search everything').fill(key.toLowerCase());
  await box.getByRole('option', { name: new RegExp(key) }).waitFor();
  await box.getByLabel('Search everything').press('Enter');
  await p.waitForURL(new RegExp(`/browse/${key}`));
  await p.keyboard.press('Control+k');
  box = p.getByRole('dialog', { name: 'Search' });
  await box.getByLabel('Search everything').fill(word);
  await box.getByRole('option', { name: new RegExp(`Runbook for ${word}`) }).waitFor();
  await box.getByLabel('Search everything').press('ArrowDown');
  await box.getByLabel('Search everything').press('Enter');
  await p.waitForURL(/\/wiki\/spaces\/.+\/pages\//);
});
await step('test cases are found too (when Tests runs)', async () => {
  let cfg;
  for (let i = 0; i < 90; i++) { cfg = await api('GET', '/rest/sparkytc/1.0/config'); if (cfg?.status === 'ready' || cfg?.status === 'off') break; await new Promise((r) => setTimeout(r, 2000)); }
  if (cfg?.status !== 'ready') { log('   (Tests is not running here: skipped)'); return; }
  // in Tests (inside Trackr) as Ada: a project and a test case, as a tester would make them
  const code = 'SQ' + String.fromCharCode(65 + (n % 26), 65 + (Math.floor(n / 26) % 26), 65 + (Math.floor(n / 676) % 26));
  const f = p.frameLocator('iframe[title^="Tests"]');
  p.setDefaultTimeout(30000);
  await p.goto(`${B}/tests/projects/new`);
  await p.waitForLoadState('networkidle');
  await f.locator('#title').fill(`Search tests ${n}`);
  await f.locator('#shortCode').fill(code);
  await f.locator('form:has(#shortCode) button[type=submit]').click();
  await f.getByRole('link', { name: `Search tests ${n}` }).first().waitFor();
  await p.goto(`${B}/tests/test-cases/${code}/new`);
  await p.waitForLoadState('networkidle'); // Tests' page must have loaded its scripts before the form is used
  await f.locator('#title').fill(`Pay with ${word} card`);
  await f.locator('#testInstructions').fill('Pay, then check the receipt.');
  await f.locator('button[type=submit]:text-is("Create")').click();
  await f.getByRole('cell', { name: `Pay with ${word} card` }).waitFor();
  p.setDefaultTimeout(8000);
  const r = await api('GET', `/rest/trackr/1.0/search?q=${word}`);
  if (!r.tests?.length) throw new Error(`no tests: ${JSON.stringify(r).slice(0, 300)}`);
  await p.goto(`${B}/projects`);
  await p.getByRole('link', { name: 'SDCB Demo' }).waitFor();
  await p.keyboard.press('Control+k');
  const box = p.getByRole('dialog', { name: 'Search' });
  await box.getByLabel('Search everything').fill(word);
  const hit = box.getByRole('option', { name: new RegExp(`Pay with ${word} card`) });
  await hit.waitFor();
  await p.screenshot({ path: `${D}/palette-tests.png` });
  await hit.click();
  await p.waitForURL(new RegExp(`/tests/test-cases/${code}/\\d+`));
});
await step('Stock devices are found too (when Stock runs)', async () => {
  const cfg = await api('GET', '/rest/sparkstock/1.0/config');
  if (cfg?.status !== 'ready') { log('   (Stock is not running here: skipped)'); return; }
  const r = await api('GET', '/rest/trackr/1.0/search?q=headset');
  if (!('devices' in r)) throw new Error(`no devices in the answer: ${JSON.stringify(Object.keys(r))}`);
  if (!r.devices.length) { log('   (no headset in Stock yet: the stock suite adds one; skipped)'); return; }
  await p.keyboard.press('Control+k');
  const box = p.getByRole('dialog', { name: 'Search' });
  await box.getByLabel('Search everything').fill('headset');
  await box.getByText('Stock', { exact: true }).waitFor();
  await p.screenshot({ path: `${D}/palette-stock.png` });
  await p.keyboard.press('Escape');
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
