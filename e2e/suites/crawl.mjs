import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D, WS, SA_KEY, ROOT } from '../support/env.mjs';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 900 } }); const errs = [];
p.on('pageerror', (e) => errs.push(p.url() + ' ' + e.message));
await p.goto(`${B}/login`); await p.getByLabel('Email').fill('ada@x.io'); await p.getByLabel('Password').fill('password1');
await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
for (const u of ['/projects/SDCB/backlog', '/projects/SDCB/board', '/projects/SDCB/reports', '/projects/SDCB/settings', '/projects/SDCB/settings?tab=fields', '/people', '/admin', '/dashboards', '/issues', '/projects/SDCB/insights', '/admin/import']) {
  await p.goto(B + u); await p.waitForTimeout(900);
  const basic = p.getByRole('button', { name: 'Basic' }); if (u === '/issues' && await basic.count()) { await basic.first().click(); await p.waitForTimeout(300); }
  console.log(u, 'native', await p.locator('select').count(), 'trackr', await p.locator('button.select').count());
}
await p.goto(B + '/projects/SDCB/backlog'); await p.waitForTimeout(800);
console.log('errors', errs); await b.close();
