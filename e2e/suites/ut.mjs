import { createRequire } from 'node:module'; const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 400)); } };
const login = async (ctx, email, pw) => {
  const p = await ctx.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errs.push(`${email}: ${e.message}`));
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  return p;
};
const ada = await login(await b.newContext({ viewport: { width: 1300, height: 900 } }), 'ada@x.io', 'password1');

// a clean start: no "Docs reader" left from an earlier run
await ada.evaluate(async () => {
  const h = { authorization: `Bearer ${localStorage.getItem('trackr.token')}` };
  const d = await (await fetch('/rest/trackr/1.0/user-types', { headers: h })).json();
  for (const t of d.types.filter((x) => x.name === 'Docs reader')) await fetch(`/rest/trackr/1.0/user-types/${t.id}`, { method: 'DELETE', headers: h });
});
await step('admin sees the user types, with the three examples', async () => {
  await ada.goto(`${B}/admin/user-types`);
  for (const n of ['Full access', 'Stakeholder', 'Tester']) await ada.getByRole('heading', { name: new RegExp(n) }).waitFor();
  await ada.screenshot({ path: `${D}/ut-1.png`, fullPage: true });
});
await step('admin makes a "Docs reader" type with only Docs', async () => {
  await ada.getByRole('button', { name: 'New user type' }).click();
  await ada.getByLabel('Name').fill('Docs reader');
  await ada.getByLabel('Description').fill('Reads and writes pages, nothing else');
  // starts with Your work + Projects: turn them off, Docs on
  await ada.getByRole('checkbox', { name: /^Projects and issues/ }).uncheck();
  await ada.getByRole('checkbox', { name: /^Docs/ }).check();
  if (await ada.getByRole('checkbox', { name: /^Your work/ }).isChecked()) throw new Error('Your work should go with Projects');
  await ada.screenshot({ path: `${D}/ut-2.png` });
  await ada.getByRole('button', { name: 'Save' }).click();
  await ada.getByRole('heading', { name: /Docs reader/ }).waitFor();
});
await step('admin gives Bob that type in People', async () => {
  await ada.goto(`${B}/people`);
  await ada.getByRole('combobox', { name: /User type of Bob/ }).click();
  await ada.getByRole('option', { name: 'Docs reader' }).click();
  await ada.waitForTimeout(500);
  await ada.screenshot({ path: `${D}/ut-3.png` });
});

const bobCtx = await b.newContext({ viewport: { width: 1300, height: 900 } });
const loaded = [];
bobCtx.on('request', (r) => loaded.push(new URL(r.url()).pathname));
const bob = await login(bobCtx, 'bob@x.io', 'password2');
await step('Bob lands in Docs and only Docs is in his menus', async () => {
  await bob.waitForURL(/\/wiki/);
  await bob.waitForTimeout(1500);
  const nav = (await bob.locator('.topnav-links').innerText()).replace(/\s+/g, ' ').trim();
  if (nav !== 'Docs') throw new Error(`nav is "${nav}"`);
  if (await bob.locator('.topnav-search').count()) throw new Error('search box shown');
  await bob.screenshot({ path: `${D}/ut-4.png` });
});
await step("the code and data of the other parts were never downloaded", async () => {
  const chunks = loaded.filter((u) => u.startsWith('/assets/')).map((u) => u.split('/').pop().split('-')[0]);
  const bad = chunks.filter((c) => ['Board', 'Backlog', 'Dashboards', 'IssueNavigator', 'Whiteboards', 'Tests', 'InsightsApp', 'YourWork', 'Projects', 'CreateIssueModal', 'People', 'Admin'].includes(c));
  if (bad.length) throw new Error(`loaded ${bad.join(', ')}`);
  if (loaded.some((u) => u.startsWith('/rest/sparkytc'))) throw new Error('asked SparkyTC');
  console.log('   chunks loaded:', [...new Set(chunks)].join(' '));
});
await step('a link to another part says it is not part of his Trackr', async () => {
  await bob.goto(`${B}/dashboards`);
  await bob.getByRole('heading', { name: "This isn't part of your Trackr" }).waitFor();
  await bob.goto(`${B}/browse/SDCB-1`);
  await bob.getByRole('heading', { name: "This isn't part of your Trackr" }).waitFor();
  await bob.goto(`${B}/nonsense`);
  await bob.getByRole('heading', { name: 'Page not found' }).waitFor();
});
await step('admin adds Whiteboards; Bob gets it when he comes back to the tab', async () => {
  await bob.goto(`${B}/wiki`);
  await ada.goto(`${B}/admin/user-types`);
  await ada.locator('.ut-card', { hasText: 'Docs reader' }).getByRole('button', { name: 'Edit' }).click();
  await ada.getByRole('checkbox', { name: /^Whiteboards/ }).check();
  await ada.getByRole('button', { name: 'Save' }).click();
  await ada.locator('.ut-card', { hasText: 'Docs reader' }).getByText('Whiteboards').waitFor();
  await bob.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await bob.locator('.topnav-links').getByRole('link', { name: 'Whiteboards' }).waitFor();
});
await step('admins keep everything', async () => {
  await ada.goto(`${B}/your-work`);
  await ada.locator('.topnav-links').getByRole('button', { name: 'Create', exact: true }).waitFor();
  const nav = await ada.locator('.topnav-links').innerText();
  for (const x of ['Your work', 'Projects', 'Docs', 'People', 'Create']) if (!nav.includes(x)) throw new Error(`missing ${x}`);
  // the tools live in each project's sidebar, and across projects in the Projects menu
  await ada.locator('.topnav-links').getByRole('button', { name: /Projects/ }).click();
  for (const x of ['Filters', 'Dashboards', 'Whiteboards', 'Tests']) await ada.locator('.dropdown-menu').getByRole('link', { name: x, exact: true }).waitFor();
  await ada.keyboard.press('Escape');
  await ada.goto(`${B}/projects/SDCB/summary`);
  const side = ada.getByRole('complementary', { name: 'Project' });
  for (const x of ['Summary', 'Timeline', 'Backlog', 'Calendar', 'List', 'Releases', 'Dashboards', 'Docs', 'Whiteboards', 'Tests']) await side.getByRole('link', { name: x, exact: true }).waitFor();
  await side.getByRole('button', { name: 'Filters', exact: true }).waitFor(); // opens into starred and default filters
});
await step('on a phone, Bob\'s menu has only his parts', async () => {
  const ph = await login(await b.newContext({ ...devices['iPhone 13'] }), 'bob@x.io', 'password2');
  await ph.waitForURL(/\/wiki/); await ph.waitForLoadState('networkidle'); await ph.waitForTimeout(500); await ph.getByRole('button', { name: 'Menu' }).click();
  await ph.locator('.mobile-menu > a').first().waitFor();
  const items = (await ph.locator('.mobile-menu > a').allInnerTexts()).map((t) => t.trim());
  if (items.join(',') !== 'Docs,Whiteboards') throw new Error(items.join(','));
  if (await ph.locator('.mobile-menu').getByRole('button', { name: 'Create issue' }).count()) throw new Error('Create shown');
  await ph.screenshot({ path: `${D}/ut-5.png` });
});
await step('put Bob back on the default type', async () => {
  await ada.goto(`${B}/people`);
  await ada.getByRole('combobox', { name: /User type of Bob/ }).click();
  await ada.getByRole('option', { name: /\(default\)/ }).click();
  await ada.waitForTimeout(400);
});
console.log('errors', errs); await b.close(); process.exit(failed ? 1 : 0);
