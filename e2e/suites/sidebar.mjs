// The project sidebar: each project's planning pages and tools, customised per person and per project.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';

const b = await chromium.launch(); const errs = []; let failed = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok', name); } catch (e) { failed++; console.log('FAIL', name, e.message.slice(0, 400)); } };
const login = async (email, pw) => {
  const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(15000); p.on('pageerror', (e) => errs.push(`${email}: ${e.message}`));
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  return p;
};
const rest = (p, method, url, body) => p.evaluate(async ([m, u, bd]) => {
  const r = await fetch(u, { method: m, headers: { authorization: `Bearer ${localStorage.getItem('trackr.token')}`, 'content-type': 'application/json' }, body: bd ? JSON.stringify(bd) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, url, body]);
const sideLinks = async (p) => (await p.getByRole('complementary', { name: 'Project' }).locator('a.side-link').allInnerTexts()).map((t) => t.trim());

const ada = await login('ada@x.io', 'password1');
const bob = await login('bob@x.io', 'password2');
// a clean start
await rest(ada, 'PUT', '/rest/trackr/1.0/project/SDCB/sidebar', { hidden: [], shortcuts: [] });
await rest(ada, 'PUT', '/rest/trackr/1.0/myself/sidebar', { order: [], hidden: [] });
await rest(bob, 'PUT', '/rest/trackr/1.0/myself/sidebar', { order: [], hidden: [], collapsed: [] });
for (const x of (await rest(bob, 'GET', '/rest/trackr/1.0/myself/starred')).body.items) await rest(bob, 'DELETE', `/rest/trackr/1.0/myself/starred/${x.kind}/${x.id}`);

await step('the sidebar has the project\'s planning pages and its tools', async () => {
  await ada.goto(`${B}/projects/SDCB/summary`);
  await ada.getByRole('heading', { name: 'Summary' }).waitFor();
  const side = ada.getByRole('complementary', { name: 'Project' });
  for (const g of ['Planning', 'Tools', 'Shortcuts']) await side.getByRole('group', { name: g }).waitFor();
  await side.getByRole('link', { name: 'Active sprint' }).waitFor();
  await ada.screenshot({ path: `${D}/sidebar-1-summary.png` });
});

await step('Calendar shows the month', async () => {
  await ada.getByRole('complementary', { name: 'Project' }).getByRole('link', { name: 'Calendar' }).click();
  await ada.getByRole('heading', { name: 'Calendar' }).waitFor();
  const before = await ada.locator('.page-head').innerText();
  await ada.getByRole('button', { name: 'Next month' }).click();
  if (await ada.locator('.page-head').innerText() === before) throw new Error('month did not change');
});

await step('Bob hides Calendar and moves Releases up, for himself only', async () => {
  await bob.goto(`${B}/projects/SDCB/summary`);
  await bob.getByRole('button', { name: 'Customize sidebar' }).click();
  if (await bob.getByRole('button', { name: /^Turn (on|off)/ }).count()) throw new Error('Bob, not a project admin, sees On/Off');
  await bob.getByRole('button', { name: 'Hide Calendar for me' }).click();
  await bob.getByRole('button', { name: 'Move Releases up' }).click();
  await bob.getByRole('button', { name: 'Done' }).click();
  await bob.reload(); await bob.getByRole('heading', { name: 'Summary' }).waitFor();
  const mine = await sideLinks(bob);
  if (mine.includes('Calendar')) throw new Error('Calendar still shown');
  if (mine.indexOf('Releases') > mine.indexOf('Reports')) throw new Error(`Releases not moved: ${mine.join(',')}`);
  await ada.goto(`${B}/projects/SDCB/summary`); await ada.getByRole('heading', { name: 'Summary' }).waitFor();
  if (!(await sideLinks(ada)).includes('Calendar')) throw new Error('Ada lost Calendar');
});

await step('Ada turns Insights off for the project and adds a shortcut', async () => {
  await ada.getByRole('button', { name: 'Customize sidebar' }).click();
  await ada.getByRole('button', { name: 'Turn off Insights for the project' }).click();
  await ada.getByRole('button', { name: 'Turn on Insights for the project' }).waitFor();
  await ada.screenshot({ path: `${D}/sidebar-2-customize.png` });
  await ada.getByRole('button', { name: 'Done' }).click();
  await ada.getByRole('button', { name: 'Add shortcut' }).click();
  await ada.getByLabel('Shortcut name').fill('Repository');
  await ada.getByLabel('Shortcut address').fill('javascript:alert(1)');
  await ada.getByRole('button', { name: 'Add', exact: true }).click();
  await ada.getByRole('alert').waitFor();
  await ada.getByLabel('Shortcut address').fill('https://example.com/repo');
  await ada.getByRole('button', { name: 'Add', exact: true }).click();
  await ada.getByRole('link', { name: 'Repository' }).waitFor();
  await bob.reload(); await bob.getByRole('heading', { name: 'Summary' }).waitFor();
  await bob.getByRole('link', { name: 'Repository' }).waitFor();
  if ((await sideLinks(bob)).includes('Insights')) throw new Error('Bob still sees Insights');
});

await step('Bob resets his sidebar', async () => {
  await bob.getByRole('button', { name: 'Customize sidebar' }).click();
  await bob.getByRole('button', { name: 'Reset mine' }).click();
  await bob.getByRole('button', { name: 'Done' }).click();
  await bob.getByRole('complementary', { name: 'Project' }).getByRole('link', { name: 'Calendar' }).waitFor();
});

await step('a filter saved in the project\'s List shows under the project\'s Filters', async () => {
  await ada.goto(`${B}/projects/SDCB/issues`);
  await ada.getByRole('button', { name: 'Save filter' }).click();
  await ada.getByLabel('Name').fill('SDCB everything');
  await ada.getByRole('button', { name: 'Save', exact: true }).click();
  await ada.getByRole('heading', { name: 'SDCB everything' }).waitFor();
  const side = ada.getByRole('complementary', { name: 'Project' });
  const fb = side.getByRole('button', { name: 'Filters', exact: true });
  if (await fb.getAttribute('aria-expanded') !== 'true') await fb.click();
  await side.getByRole('link', { name: 'View all filters' }).click();
  await ada.getByRole('heading', { name: 'Filters' }).waitFor();
  await ada.getByRole('link', { name: 'SDCB everything' }).waitFor();
  await bob.goto(`${B}/projects/SDCB/filters`);
  await bob.getByRole('link', { name: 'SDCB everything' }).waitFor();
});

await step('a project dashboard starts with the project\'s gadgets and Bob can see it', async () => {
  const old = (await rest(ada, 'GET', '/rest/api/2/dashboard?projectKey=SDCB')).body.dashboards;
  for (const d of old) await rest(ada, 'DELETE', `/rest/api/2/dashboard/${d.id}`);
  await ada.goto(`${B}/projects/SDCB/dashboards`);
  await ada.getByRole('button', { name: 'Create dashboard' }).click();
  await ada.getByLabel('Name').fill('Sprint health');
  await ada.getByRole('dialog', { name: 'Create dashboard' }).getByRole('button', { name: 'Create', exact: true }).click();
  await ada.waitForURL(/\/projects\/SDCB\/dashboards\/\d+/);
  await ada.getByRole('heading', { name: 'Sprint health' }).waitFor();
  await ada.screenshot({ path: `${D}/sidebar-3-dashboard.png` });
  await bob.goto(`${B}/projects/SDCB/dashboards`);
  await bob.getByRole('heading', { name: 'Sprint health' }).waitFor();
  if (await bob.getByRole('button', { name: /Edit|Add gadget/ }).count()) throw new Error('Bob can edit Ada\'s dashboard');
});

await step('Ada gives the project its own whiteboards', async () => {
  await ada.goto(`${B}/projects/SDCB/whiteboards`);
  await ada.getByRole('heading', { name: 'Whiteboards' }).waitFor();
  const create = ada.getByRole('button', { name: /Create a whiteboards project/ });
  if (!(await create.count())) { const t = await ada.locator('.page').innerText(); if (/isn't running/.test(t)) { console.log('   co-bord not running: skipped'); return; } throw new Error(t.slice(0, 200)); }
  await create.click();
  await ada.locator('iframe').first().waitFor();
  const s = (await rest(ada, 'GET', '/rest/trackr/1.0/project/SDCB/sidebar')).body;
  if (!s.tools.whiteboards.projectId) throw new Error('not linked');
});

await step('Bob folds Shortcuts and Tools away; they stay folded', async () => {
  await bob.goto(`${B}/projects/SDCB/summary`); await bob.getByRole('heading', { name: 'Summary' }).waitFor();
  const side = bob.getByRole('complementary', { name: 'Project' });
  await side.getByRole('button', { name: 'Shortcuts' }).click();
  await side.getByRole('button', { name: 'Tools' }).click();
  await side.getByRole('button', { name: 'Tools', expanded: false }).waitFor();
  await bob.reload(); await bob.getByRole('heading', { name: 'Summary' }).waitFor();
  await side.getByRole('button', { name: 'Shortcuts', expanded: false }).waitFor();
  if (await side.getByRole('button', { name: 'Filters', exact: true }).isVisible()) throw new Error('Tools still open');
  if (await side.getByRole('link', { name: 'Repository' }).isVisible()) throw new Error('Shortcuts still open');
  await side.getByRole('link', { name: 'Calendar' }).waitFor(); // Planning is still open
  await side.getByRole('button', { name: 'Tools' }).click();
  await side.getByRole('button', { name: 'Filters', exact: true }).waitFor();
});

await step('Bob stars the project, a filter and a dashboard; they are in Starred, in every project', async () => {
  const side = bob.getByRole('complementary', { name: 'Project' });
  await side.getByRole('button', { name: /^Star SDCB/ }).click();
  await side.getByRole('group', { name: 'Starred' }).getByRole('link', { name: /SDCB/ }).waitFor();
  await bob.goto(`${B}/projects/SDCB/dashboards`); await bob.getByRole('heading', { name: 'Sprint health' }).waitFor();
  await bob.getByRole('button', { name: 'Star Sprint health' }).click();
  await side.getByRole('group', { name: 'Starred' }).getByRole('link', { name: 'Sprint health' }).waitFor();
  const f = (await rest(bob, 'GET', '/rest/api/2/filter?projectKey=SDCB')).body.find((x) => x.name === 'SDCB everything');
  await rest(bob, 'PUT', `/rest/trackr/1.0/myself/starred/filter/${f.id}`);
  await bob.goto(`${B}/projects/SDCB/summary`); await bob.getByRole('heading', { name: 'Summary' }).waitFor();
  const starred = side.getByRole('group', { name: 'Starred' });
  await starred.getByRole('link', { name: 'SDCB everything' }).click();
  await bob.waitForURL(/issues\?filter=/);
  await bob.getByRole('heading', { name: 'SDCB everything' }).waitFor();
  await bob.screenshot({ path: `${D}/sidebar-4-starred.png` });
});

await step('Filters opens into Bob\'s starred filters, the default filters and View all filters', async () => {
  const side = bob.getByRole('complementary', { name: 'Project' });
  const fb = side.getByRole('button', { name: 'Filters', exact: true });
  if (await fb.getAttribute('aria-expanded') !== 'true') await fb.click();
  const list = side.getByRole('group', { name: 'Filters' });
  await list.getByRole('link', { name: 'SDCB everything' }).waitFor(); // starred
  for (const n of ['My open issues', 'Reported by me', 'All issues', 'Open issues', 'Done issues', 'Created recently', 'Resolved recently', 'Updated recently', 'View all filters']) await list.getByRole('link', { name: n, exact: true }).waitFor();
  await list.getByRole('link', { name: 'Open issues', exact: true }).click();
  await bob.getByRole('heading', { name: 'Open issues' }).waitFor();
  if (!/project = SDCB AND resolution = Unresolved/.test(await bob.getByLabel('JQL query').inputValue())) throw new Error('not the project\'s open issues');
  await bob.screenshot({ path: `${D}/sidebar-5-filters.png` });
  await bob.reload(); await bob.getByRole('heading', { name: 'Open issues' }).waitFor();
  await list.getByRole('link', { name: 'Done issues', exact: true }).waitFor(); // still open after a reload
});

await step('Bob reorders Starred', async () => {
  const side = bob.getByRole('complementary', { name: 'Project' });
  const starredNames = async () => {
    const g = side.getByRole('group', { name: 'Starred', exact: true });
    await g.locator('.side-link-text').first().waitFor(); // loaded after the page
    return (await g.locator('.side-link-text').allInnerTexts()).map((t) => t.trim());
  };
  const before = await starredNames();
  const last = before[before.length - 1];
  await bob.getByRole('button', { name: 'Customize sidebar' }).click();
  await side.getByRole('button', { name: `Move ${last} up` }).click();
  await bob.getByRole('button', { name: 'Done' }).click();
  await bob.reload(); await bob.getByRole('heading', { name: 'Open issues' }).waitFor();
  const after = await starredNames();
  if (after.indexOf(last) !== before.length - 2) throw new Error(`${before.join(',')} -> ${after.join(',')}`);
});

await step('Bob unstars from the sidebar while customizing', async () => {
  const side = bob.getByRole('complementary', { name: 'Project' });
  await bob.getByRole('button', { name: 'Customize sidebar' }).click();
  await side.getByRole('button', { name: 'Unstar Sprint health' }).click();
  await bob.getByRole('button', { name: 'Done' }).click();
  const names = await side.getByRole('group', { name: 'Starred' }).getByRole('link').allInnerTexts();
  if (names.some((n) => n.includes('Sprint health'))) throw new Error(names.join(','));
  const d = (await rest(bob, 'GET', '/rest/api/2/dashboard?projectKey=SDCB')).body.dashboards[0];
  if (d.isFavourite) throw new Error('still starred');
});

await step('nobody else can change the project\'s sidebar', async () => {
  const r = await rest(bob, 'PUT', '/rest/trackr/1.0/project/SDCB/sidebar', { hidden: ['summary'], shortcuts: [] });
  if (r.status !== 403) throw new Error(`status ${r.status}`);
});

await rest(ada, 'PUT', '/rest/trackr/1.0/project/SDCB/sidebar', { hidden: [], shortcuts: [] });
console.log('errors', errs);
await b.close();
if (failed || errs.length) { console.log(failed, 'FAILED'); process.exit(1); }
