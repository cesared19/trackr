// Profile photos: Bob uploads a picture in his profile (cropped to a square from its middle); it shows in the top
// bar and on his issues for others; a file that isn't a picture is refused; removing goes back to initials.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { B, D } from '../support/env.mjs';
const auth = (u, pw) => ({ authorization: 'Basic ' + btoa(`${u}:${pw}`), 'content-type': 'application/json' });
const H = auth('ada@x.io', 'password1');
const api = async (m, u, body, h = H) => { const r = await fetch(B + u, { method: m, headers: h, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
// a 300 × 200 picture: blue, with a yellow circle in the middle
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAASwAAADICAIAAADdvUsCAAAD8klEQVR4nO3ZsW3cMBiAUTvIMK4yS4ZJ4SEyjMdw7YlSpDnAsHHSSfoo8b3aBUn8n0icn19e35+Azo96ATA7EUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQEyHERAixn/UCWODj95/7//jX29/9VsKGnl9e3+s18KVF1X1Pk8MS4Yg2bO8zNY5GhAPZtb3P1DgIEQ7h4PxuSTEnwliY3y0phkSYGSS/W1JMiDAwYH63pHgw/6w/2uAFPp1hhRfjJjzO6YbblXgMN+FBTlfg0znXfEYiPMJ5p/m8Kz8Rz9F9XWaIPU334ybc0WUKfLrWXkYjwr1cb2qvt6NBiHAXV53Xq+6rJcLtXXtSr727hAg3NsOMzrDHI4kQYiLc0jxXxDw7PYAINzPbXM623/2IcBtzTuScu96cCCEmwg3MfCHMvPetiPBRptAJPEiEEBPhQ1wC/zmHR4gQYiJcz+f/ltNYTYQQE+FKPvyfOZN1RAgxEa7hk/8VJ7OCCCEmQoiJcDEvru85n6VECDERQkyEy3hr3cMpLSJCiIkQYiKEmAghJsIF/N5wP2d1PxFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQE+ECv97+1ks4DWd1PxFCTIQQEyHERAgxES7j94Z7OKVFRAgxEUJMhIt5a33P+SwlQoiJEGIiXMOL6ytOZgURQkyEK/nkf+ZM1hEhxES4ng//LaexmgghJsKH+Pz/5xweIUKIifBRLgEn8CARbmDmKZx571sRIcREuI05L4Q5d705EW5mtomcbb/7EeGW5pnLeXZ6ABFCTIQbm+GKmGGPRxLh9q49o9feXUKEu7jqpF51Xy0R7uV683q9HQ1ChDu60tReaS+jeX55fa/XcH0fv//US1hPfntzEx7hvHN83pWfiAgPcsZpPuOaz8hz9GineJrK70huwqONP9/jr/Bi3ISZAa9E+SVEGBskRfmFRDiEMEX55UQ4kINTlN8gRDiiXWvU3mhEOLQNa9TesER4JouaVN1ZiBBi/lkPMRFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxEQIMRFCTIQQEyHERAgxEUJMhBATIcRECDERQkyEEBMhxP4BErrOn/X+JZ8AAAAASUVORK5CYII=', 'base64');
const bob = (await api('GET', '/rest/api/2/user/search?query=bob')).find((u) => u.emailAddress === 'bob@x.io');
const KEY = (await api('POST', '/rest/api/2/issue', { fields: { project: { key: 'SDCB' }, summary: 'Bob has a face now', issuetype: { name: 'Task' }, assignee: { accountId: bob.accountId } } })).key;

const b = await chromium.launch(); const errs = []; let failed = 0; const log = (...a) => console.log(...a);
const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } });
const p = await ctx.newPage(); p.setDefaultTimeout(10000);
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
const step = async (name, fn) => { try { await fn(); log('ok', name); } catch (e) { failed++; log('FAIL', name, e.message.split('\n')[0]); await p.screenshot({ path: `${D}/fail-${name.replace(/\W+/g, '-')}.png`, fullPage: true }); } };
const signIn = async (email, pw) => {
  await ctx.clearCookies(); await p.goto(`${B}/login`); await p.evaluate(() => localStorage.clear());
  await p.goto(`${B}/login`); await p.getByLabel('Email').fill(email); await p.getByLabel('Password').fill(pw);
  await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL(/your-work|projects/);
};
await signIn('bob@x.io', 'password2');

await step('Bob uploads a photo; it becomes a square and shows in his profile and the top bar', async () => {
  await p.goto(`${B}/profile`);
  await p.getByLabel('Photo file').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PICTURE });
  await p.getByText('Photo saved.').waitFor();
  const img = p.locator('.photo-section .avatar img');
  await img.waitFor();
  await p.waitForFunction(() => document.querySelector('.photo-section .avatar img')?.complete && document.querySelector('.photo-section .avatar img').naturalWidth > 0); // loaded
  const size = await img.evaluate((i) => [i.naturalWidth, i.naturalHeight]);
  if (size[0] !== 256 || size[1] !== 256) throw new Error(`not a 256 square: ${size}`);
  await p.locator('header .avatar img, .topnav .avatar img').first().waitFor();
  await p.getByRole('button', { name: 'Change photo' }).waitFor();
  await p.locator('.photo-section').screenshot({ path: `${D}/photo-profile.png` });
});
await step('a file that is not a picture is refused', async () => {
  await p.getByLabel('Photo file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await p.getByText(/Choose a PNG, JPEG, WebP or GIF picture/).waitFor();
});
await step('Ada sees the photo on Bob\'s issue', async () => {
  await signIn('ada@x.io', 'password1');
  await p.goto(`${B}/browse/${KEY}`);
  await p.locator('.avatar[title="Bob Builder"] img').first().waitFor();
});
await step('Bob removes it: initials again', async () => {
  await signIn('bob@x.io', 'password2');
  await p.goto(`${B}/profile`);
  await p.getByRole('button', { name: 'Remove' }).click();
  await p.getByText('Photo removed.').waitFor();
  if (await p.locator('.photo-section .avatar img').count()) throw new Error('still a photo');
  await p.locator('.photo-section .avatar', { hasText: 'BB' }).waitFor();
});
log(errs.length ? `page errors:\n${errs.join('\n')}` : 'no page errors', failed ? `\n${failed} FAILED` : '\nall passed');
await b.close();
process.exitCode = failed || errs.length ? 1 : 0;
