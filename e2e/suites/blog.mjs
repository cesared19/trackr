// Docs blog and analytics: Bob writes a post from the space's Blog, it shows newest first and outside the page tree;
// Ada reads it; the post's Analytics shows the views and who read them; the space's Analytics shows the most read.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const KEY = 'BL' + (Date.now() % 10000);
const basic = (who) => ({ authorization: 'Basic ' + btoa(who), 'content-type': 'application/json' });
await fetch(`${B}/rest/docs/1.0/spaces`, { method: 'POST', headers: basic('ada@x.io:password1'), body: JSON.stringify({ key: KEY, name: 'News ' + KEY }) });

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
let current;
const signIn = async (email, pw) => {
  const p = await (await b.newContext({ viewport: { width: 1300, height: 900 } })).newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errs.push(`${email} PAGEERROR ${e.message}`));
  await p.goto(`${B}/login`);
  await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
  return p;
};
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await current?.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };

const bob = await signIn('bob@x.io', 'password2'); current = bob;
let postUrl;
await step('Bob writes a post from the Blog', async () => {
  await bob.goto(`${B}/wiki/spaces/${KEY}/overview`);
  await bob.getByRole('link', { name: /^Blog/ }).click();
  await bob.getByText('No posts yet').waitFor();
  await bob.getByRole('button', { name: 'Write a post' }).click();
  await bob.waitForURL(/edit-v2/);
  await bob.getByLabel('Title').fill('Release 4.2 is out');
  await bob.locator('.doc-content .ProseMirror').click();
  await bob.keyboard.type('Faster boards, workflows and security levels.');
  await bob.getByRole('button', { name: 'Publish' }).click();
  await bob.waitForURL(new RegExp(`/wiki/spaces/${KEY}/blog/\\d+`));
  postUrl = bob.url();
  await bob.getByRole('navigation', { name: 'Breadcrumbs' }).getByRole('link', { name: 'Blog' }).waitFor();
  const tree = await bob.locator('.docs-sidebar').textContent();
  if (tree.includes('Release 4.2 is out')) throw new Error('in the page tree');
});
await step('the Blog lists it', async () => {
  await bob.goto(`${B}/wiki/spaces/${KEY}/blog`);
  await bob.getByRole('link', { name: /Release 4\.2 is out/ }).waitFor();
  await bob.screenshot({ path: `${D}/blog.png`, fullPage: true });
});
const ada = await signIn('ada@x.io', 'password1'); current = ada;
await step('Ada reads it twice; its Analytics shows views and readers', async () => {
  await ada.goto(postUrl); await ada.getByText('Faster boards').waitFor();
  await ada.reload(); await ada.getByText('Faster boards').waitFor();
  await ada.getByRole('button', { name: 'More actions' }).click();
  await ada.getByRole('button', { name: 'Analytics' }).click();
  const dlg = ada.getByRole('dialog', { name: /Analytics/ });
  // Bob's own read after publishing counts too: 3 views by 2 people
  await dlg.locator('.stat-tile', { hasText: 'views' }).getByText('3', { exact: true }).waitFor();
  await dlg.locator('.stat-tile', { hasText: 'readers' }).getByText('2', { exact: true }).waitFor();
  await dlg.getByText('Ada Admin').waitFor();
  await dlg.locator('.vc-bar').last().hover({ force: true });
  await dlg.locator('.vc-tip').waitFor();
  await ada.screenshot({ path: `${D}/page-analytics.png` });
  await ada.keyboard.press('Escape');
});
await step('the space Analytics shows the post as most read', async () => {
  await ada.goto(`${B}/wiki/spaces/${KEY}/analytics`);
  await ada.getByRole('heading', { name: 'Most read' }).waitFor();
  await ada.getByRole('cell', { name: /Release 4\.2 is out/ }).waitFor();
  await ada.screenshot({ path: `${D}/space-analytics.png`, fullPage: true });
});
await step('Ada follows the blog and gets a feed address that lists the post', async () => {
  await ada.goto(`${B}/wiki/spaces/${KEY}/blog`);
  await ada.getByRole('button', { name: 'Follow the blog' }).click();
  await ada.getByRole('button', { name: 'Stop following' }).waitFor();
  await ada.getByRole('button', { name: 'Feed' }).click();
  await ada.getByRole('button', { name: 'Make my feed address' }).click();
  const url = await ada.getByLabel('Feed address', { exact: true }).inputValue();
  if (!url.includes(`/wiki/feeds/blog/${KEY}.rss?token=`)) throw new Error(url);
  await ada.screenshot({ path: `${D}/feed.png` });
  const xml = await (await fetch(url)).text();
  if (!xml.includes('Release 4.2 is out')) throw new Error(xml.slice(0, 200));
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
