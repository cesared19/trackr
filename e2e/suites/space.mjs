import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';

const KEY = 'P' + (Date.now() % 100000);
const b = await chromium.launch(); const errs = []; const log = (...a) => console.log(...a);
const session = async (email, pw) => {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errs.push(email + ' PAGEERROR ' + e.message)); p.on('dialog', (d) => d.accept());
  p.on('console', (m) => { if (m.type() === 'error' && !/404|403/.test(m.text())) errs.push(email + ' console ' + m.text()); });
  await p.goto(`${B}/login`);
  await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
  return p;
};
let p;
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png` }); } };
const ada = await session('ada@x.io', 'password1');
p = ada;
await step('create a private space', async () => {
  await p.goto(`${B}/wiki`);
  await p.getByRole('button', { name: /Create (your first )?space/ }).first().click();
  await p.getByLabel('Name').fill('Secret ' + KEY);
  await p.getByLabel('Space key').fill(KEY);
  await p.getByRole('combobox', { name: 'Who can see it' }).click(); await p.getByRole('option', { name: /Private/ }).click();
  await p.screenshot({ path: `${D}/create.png` });
  await p.getByRole('dialog', { name: 'Create a space' }).getByRole('button', { name: 'Create space' }).click();
  await p.waitForURL(new RegExp(`/wiki/spaces/${KEY}/overview`));
  await p.locator('.docs-sidebar .space-access-badge', { hasText: 'Private' }).waitFor();
});
await step('add Bob as a viewer in space settings', async () => {
  await p.getByRole('link', { name: 'Space settings' }).click();
  await p.getByRole('heading', { name: 'Access' }).waitFor();
  await p.getByRole('combobox', { name: 'Person or group to add' }).click(); await p.getByRole('option', { name: /^Bob/ }).click();
  await p.getByRole('combobox', { name: 'Role for the new member' }).click(); await p.getByRole('option', { name: 'Viewer', exact: true }).click();
  await p.getByRole('button', { name: 'Add', exact: true }).click();
  await p.getByRole('combobox', { name: /Role of Bob/ }).waitFor();
  await p.getByRole('heading', { name: 'Access' }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${D}/access.png`, fullPage: true });
});
const bob = await session('bob@x.io', 'password2');
p = bob;
await step('Bob reads but cannot write', async () => {
  await p.goto(`${B}/wiki/spaces/${KEY}/overview`);
  await p.getByText('Read and comment', { exact: true }).waitFor();
  if (await p.getByRole('button', { name: 'Link an issue' }).count()) throw new Error('Link shown to a viewer');
  await p.getByPlaceholder(/Add a comment/).waitFor();
  if (await p.getByRole('link', { name: 'Edit', exact: true }).count()) throw new Error('Edit button shown to a viewer');
  if (await p.getByRole('button', { name: 'Create a page' }).count()) throw new Error('Create shown to a viewer');
  if (await p.getByRole('link', { name: 'Space settings' }).count()) throw new Error('settings shown');
  await p.screenshot({ path: `${D}/viewer.png` });
});
const cy = await session('cy@x.io', 'password3');
p = cy;
await step('Cy cannot see it', async () => {
  await p.goto(`${B}/wiki`);
  await p.waitForTimeout(800);
  if (await p.getByText('Secret ' + KEY).count()) throw new Error('listed for cy');
  await p.goto(`${B}/wiki/spaces/${KEY}/overview`);
  await p.getByText(/No space with the key/).waitFor();
  await p.screenshot({ path: `${D}/hidden.png` });
});
p = ada;
await step('make it limited: Cy reads, badge shows', async () => {
  await p.getByRole('radio', { name: /Limited/ }).click({ force: true }); await p.getByText(/is now limited/).waitFor();
  await p.waitForTimeout(500);
  await cy.goto(`${B}/wiki`);
  await cy.locator('.space-card', { hasText: 'Secret ' + KEY }).locator('.space-access-badge', { hasText: 'Limited' }).waitFor();
});
log(errs.length ? errs.join('\n') : 'no errors');
await b.close();
