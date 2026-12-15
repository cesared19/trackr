import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';
const H = { authorization: 'Basic ' + btoa('ada@x.io:password1') };
const get = async (u) => (await fetch(B + u, { headers: H })).json();
const b = await chromium.launch(); const errs = []; const log = (...a) => console.log(...a);
const dark = process.argv[2] === 'dark';
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await p.goto(`${B}/login`); await p.evaluate((d) => localStorage.setItem('theme', d ? 'dark' : 'light'), dark);
await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
await p.goto(`${B}/projects/SDCB/board`); await p.waitForTimeout(800);
await p.getByRole('button', { name: 'Create', exact: true }).click();
const dlg = p.getByRole('dialog');
await dlg.getByRole('combobox', { name: 'Issue type' }).click();
log('type options', await p.getByRole('option').allTextContents());
await p.screenshot({ path: `${D}/sel-type-${dark ? 'd' : 'l'}.png` });
await p.getByRole('option', { name: 'Bug' }).click();
log('type now', await dlg.getByRole('combobox', { name: 'Issue type' }).textContent());
await p.getByLabel('Summary').fill('Select E2E ' + (dark ? 'dark' : 'light'));
// keyboard: priority
const pr = dlg.getByRole('combobox', { name: 'Priority' }); await pr.focus(); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('Enter');
log('priority now', await pr.textContent());
// Escape closes the menu, not the modal
await pr.click(); await p.keyboard.press('Escape'); log('modal still open', await dlg.count(), 'menu open', await p.locator('.select-menu').count());
// type-ahead on severity
const sev = dlg.locator('#create-severity'); await sev.focus(); await p.keyboard.type('mi'); await p.keyboard.press('Enter'); log('severity search mi ->', await sev.textContent());
await p.getByLabel('Story points').fill('2').catch(() => {});
// link
await dlg.getByRole('combobox', { name: 'Link type' }).click(); await p.getByRole('option', { name: 'is blocked by' }).click();
await dlg.getByLabel('Issue to link').fill('SDCB-7'); await p.waitForTimeout(600);
await p.getByRole('option').first().click(); await p.waitForTimeout(200);
log('pending links', await dlg.locator('.pending-links li').allTextContents());
await dlg.locator('.modal-body').evaluate((e) => e.scrollTo(0, 9999));
await p.screenshot({ path: `${D}/sel-create-${dark ? 'd' : 'l'}.png` });
await p.getByRole('button', { name: 'Create', exact: true }).last().click(); await p.waitForTimeout(1500);
const iss = (await get(`/rest/api/2/search?jql=${encodeURIComponent(`summary ~ "Select E2E ${dark ? 'dark' : 'light'}" ORDER BY created DESC`)}`)).issues[0];
const full = await get(`/rest/api/3/issue/${iss.key}?fields=issuetype,priority,customfield_10200,issuelinks`);
log('created', iss.key, full.fields.issuetype.name, full.fields.priority.name, JSON.stringify(full.fields.issuelinks.map((l) => [l.type.name, l.inwardIssue?.key, l.outwardIssue?.key])));
// detail panel selects
await p.goto(`${B}/browse/${iss.key}`); await p.waitForTimeout(1200);
await p.getByRole('combobox', { name: 'Assignee' }).click(); await p.waitForTimeout(200);
await p.screenshot({ path: `${D}/sel-detail-${dark ? 'd' : 'l'}.png` });
await p.getByRole('option').nth(1).click(); await p.waitForTimeout(600);
await p.getByRole('combobox', { name: 'Severity' }).click(); await p.getByRole('option', { name: 'Critical' }).click(); await p.waitForTimeout(600);
const after = await get(`/rest/api/2/issue/${iss.key}`);
log('after detail', after.fields.assignee?.displayName, after.fields.severity);
// issue navigator basic filters
await p.goto(`${B}/issues`); await p.waitForTimeout(1000);
await p.screenshot({ path: `${D}/sel-nav-${dark ? 'd' : 'l'}.png` });
log('native selects left', await p.locator('select').count());
log('errors', errs); await b.close();
