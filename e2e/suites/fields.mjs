// Fields end to end: field settings (severity options, on/off), Screens, a project field, components and versions,
// then a bug created with them and an attachment, work logged, an issue linked and a comment with files.
// Runs on a fresh project each time (ada@x.io / password1, from e2e/run.mjs).
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';
import fs from 'node:fs';
fs.writeFileSync(`${D}/notes.txt`, 'build log line 1\nline 2\n'); // the file it attaches

const H = { authorization: 'Basic ' + btoa('ada@x.io:password1'), 'content-type': 'application/json' };
const api = async (m, u, body) => { const r = await fetch(B + u, { method: m, headers: H, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
const get = (u) => api('GET', u);
const KEY = 'F' + (Date.now() % 10000), N = Date.now() % 1000;
const SEV = 'Blocker' + N, CUSTOMER = 'Customer' + N, COMP = 'Backend' + N, VER = '2.' + N;
await api('POST', '/rest/api/2/project', { key: KEY, name: 'Fields ' + KEY, projectTypeKey: 'kanban', access: 'open' });
const other = (await api('POST', '/rest/api/2/issue', { fields: { project: { key: KEY }, summary: 'Something to link to', issuetype: { name: 'Task' } } })).key;

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); p.on('dialog', (d) => d.accept());
p.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/rest/')) errs.push(r.status() + ' ' + r.request().method() + ' ' + r.url()); });
const step = async (name, fn) => {
  try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); }
};
const expect = (cond, what) => { if (!cond) throw new Error(what); };
const pick = async (label, option, scope = p) => { await scope.getByRole('combobox', { name: label, exact: true }).click(); await p.getByRole('option', { name: option, exact: true }).click(); };

await p.goto(`${B}/login`);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);

await step('field settings: a severity option, Environment off and on again', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=fields`);
  await p.getByLabel('New option for Severity options').fill(SEV); await p.keyboard.press('Enter');
  await p.getByRole('switch', { name: 'Use Environment' }).click();
  await p.getByRole('switch', { name: 'Use Environment' }).click();
  await p.screenshot({ path: `${D}/settings-fields.png`, fullPage: true });
  await p.getByRole('button', { name: 'Save fields' }).click();
  await p.getByText('Fields saved').waitFor();
  const fc = await get(`/rest/api/2/project/${KEY}/fieldconfig`);
  expect(fc.fields.find((f) => f.id === 'severity').options.includes(SEV), 'severity option not saved');
  expect(fc.fields.find((f) => f.id === 'environment').on, 'environment left off');
});
await step('Screens: story points required for bugs', async () => {
  await pick('Story points for Bug', 'Required');
  await p.getByRole('button', { name: 'Save screens' }).click();
  await p.getByText('Screens saved').waitFor();
  expect((await get(`/rest/api/2/project/${KEY}/fieldconfig`)).screens.storyPoints.Bug === 'required', 'not saved');
});
await step('a project field', async () => {
  await p.getByRole('button', { name: 'Add field' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.getByLabel('Name').fill(CUSTOMER);
  await dlg.getByRole('button', { name: /^(Add|Save|Create)/ }).last().click();
  await dlg.waitFor({ state: 'detached' });
  expect((await get(`/rest/api/2/project/${KEY}/fieldconfig`)).custom.some((c) => c.name === CUSTOMER), 'custom field missing');
});
await step('a component and a version', async () => {
  await p.goto(`${B}/projects/${KEY}/settings?tab=components`);
  await p.getByRole('button', { name: /Add component|Create component|New component/i }).first().click();
  await p.getByLabel('Name').last().fill(COMP); await p.getByRole('button', { name: /^(Add|Save|Create)/ }).last().click();
  await p.getByText(COMP).first().waitFor();
  await p.goto(`${B}/projects/${KEY}/settings?tab=versions`);
  await p.getByRole('button', { name: /Add version|Create version|New version/i }).first().click();
  await p.getByLabel('Name').last().fill(VER); await p.getByRole('button', { name: /^(Add|Save|Create)/ }).last().click();
  await p.getByText(VER, { exact: true }).first().waitFor();
  await p.screenshot({ path: `${D}/settings-versions.png` });
});
let bug;
await step('create a bug: new severity, component, required story points, project field, attachment', async () => {
  await p.goto(`${B}/projects/${KEY}/board`);
  await p.getByRole('button', { name: 'Create', exact: true }).first().click();
  const dlg = p.getByRole('dialog', { name: 'Create issue' });
  await pick('Issue type', 'Bug', dlg);
  await dlg.getByLabel(/^Summary/).fill('Fields E2E bug');
  await pick('Severity', SEV, dlg);
  await dlg.getByRole('combobox', { name: /Components/ }).click(); await p.getByRole('option', { name: COMP }).click(); await p.keyboard.press('Escape');
  await dlg.getByLabel(CUSTOMER).fill('Acme');
  await dlg.locator('input[type=file]').setInputFiles(`${D}/notes.txt`);
  await dlg.getByRole('button', { name: 'Create', exact: true }).click();
  await dlg.getByText(/Fill in Story points/).waitFor(); // required by the Screens step
  await dlg.getByLabel(/^Story points/).fill('3');
  await p.screenshot({ path: `${D}/create.png` });
  await dlg.getByRole('button', { name: 'Create', exact: true }).click();
  await dlg.waitFor({ state: 'detached', timeout: 15000 });
  const iss = (await get(`/rest/api/2/search?jql=${encodeURIComponent(`project = ${KEY} AND summary ~ "Fields E2E bug"`)}&fields=*all`)).issues[0];
  expect(iss, 'not created');
  bug = iss.key;
  const f = (await get(`/rest/api/2/issue/${bug}?fields=*all`)).fields, cf = (await get(`/rest/api/2/project/${KEY}/fieldconfig`)).custom.find((c) => c.name === CUSTOMER).key;
  expect(f.issuetype.name === 'Bug', 'type ' + f.issuetype.name);
  expect((f.severity?.value ?? f.severity) === SEV, 'severity ' + JSON.stringify(f.severity));
  expect(f.components.map((c) => c.name).join() === COMP, 'components ' + JSON.stringify(f.components));
  expect((f.custom?.[cf] ?? f[cf]) === 'Acme', 'project field ' + JSON.stringify(f.custom)); // v2 keeps project fields under fields.custom
  expect(Number(f.customfield_10016 ?? f.storyPoints) === 3, 'story points');
  const files = await get(`/rest/api/2/issue/${bug}/attachments`); // v2 issues don't carry attachments; this lists them
  const fnames = (files.attachments ?? files).map((a) => a.filename);
  expect(fnames.join() === 'notes.txt', 'attachment ' + fnames.join());
});
await step('issue view: log work, link an issue, comment with a file and a pasted image', async () => {
  await p.goto(`${B}/browse/${bug}`);
  await p.getByRole('button', { name: /Log work/ }).click();
  await p.getByLabel('Time spent').fill('2h'); await p.getByRole('button', { name: 'Log', exact: true }).click();
  await p.getByRole('button', { name: /Link issue/ }).first().click();
  await p.getByLabel('Issue to link').fill(other); await p.locator('[role=option]', { hasText: other }).first().click();
  await p.getByRole('button', { name: 'Link', exact: true }).click();
  await p.getByRole('link', { name: other }).first().waitFor();
  const box = p.getByLabel('Add a comment'); await box.click(); await box.fill('See attached log');
  await p.getByLabel('Attach files to this comment').locator('xpath=following-sibling::input[@type="file"] | ../input[@type="file"]').first().setInputFiles(`${D}/notes.txt`)
    .catch(() => p.locator('.composer input[type=file]').setInputFiles(`${D}/notes.txt`));
  await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 40; c.height = 30; const g = c.getContext('2d'); g.fillStyle = 'red'; g.fillRect(0, 0, 40, 30);
    return new Promise((res) => c.toBlob((bl) => { const dt = new DataTransfer(); dt.items.add(new File([bl], 'image.png', { type: 'image/png' }));
      document.querySelector('textarea[aria-label="Add a comment"]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); res(); })); });
  await p.screenshot({ path: `${D}/composer.png`, fullPage: true });
  await p.getByRole('button', { name: /^(Save|Comment|Add comment)$/ }).first().click();
  await p.getByText('See attached log').last().waitFor();
  await p.waitForTimeout(500);
  const after = await get(`/rest/api/2/issue/${bug}?fields=*all`);
  expect(after.fields.timetracking.timeSpent === '2h', 'time ' + JSON.stringify(after.fields.timetracking));
  expect(after.fields.issuelinks.length === 1, 'links ' + after.fields.issuelinks.length);
  const c = (await get(`/rest/api/2/issue/${bug}/comment`)).comments.at(-1);
  expect(c?.body.includes('See attached log'), 'comment body ' + c?.body);
  const names = (c.attachments ?? []).map((a) => a.filename);
  expect(names.length === 2 && names.includes('notes.txt') && names.some((n) => /^screenshot-.*\.png$/.test(n)), 'comment files ' + names.join()); // pasted images are named screenshot-<time>.png
  await p.screenshot({ path: `${D}/detail.png`, fullPage: true });
});
await step('phone, dark: issue and field settings fit the screen', async () => {
  await p.evaluate(() => localStorage.setItem('theme', 'dark')); await p.setViewportSize({ width: 390, height: 844 });
  await p.reload(); await p.getByText('See attached log').last().waitFor();
  await p.screenshot({ path: `${D}/detail-dark-mobile.png`, fullPage: true });
  expect(await p.evaluate(() => document.documentElement.scrollWidth) <= 390, 'issue page overflows');
  await p.goto(`${B}/projects/${KEY}/settings?tab=fields`); await p.getByRole('heading', { name: 'Screens' }).waitFor();
  await p.screenshot({ path: `${D}/settings-dark-mobile.png` });
  expect(await p.evaluate(() => document.documentElement.scrollWidth) <= 390, 'settings page overflows');
  await p.evaluate(() => localStorage.removeItem('theme'));
});
// the 400 from the first Create (story points missing) is expected
const unexpected = errs.filter((e) => !/^400 POST .*\/rest\/api\/2\/issue$/.test(e));
log(unexpected.length ? unexpected.join('\n') : 'no errors');
log(failed || unexpected.length ? `${failed} FAILED` : 'all passed');
await b.close();
process.exitCode = failed || unexpected.length ? 1 : 0;
