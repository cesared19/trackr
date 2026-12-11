// The security pass: headers on every answer, sessions kept only as hashes, and a fresh server that can't be claimed
// through a reverse proxy without the setup code.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
process.env.TRACKR_SETUP_CODE = 'ABCDE-FGHIJ';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { createSession, sessionKey } = await import('../src/auth.js');
const { saveSettings } = await import('../src/settings.js');

let server, base;
before(() => { server = createApp().listen(0); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

const verify = (headers, body = {}) => fetch(`${base}/rest/setup/1.0/verify-code`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('a fresh server: the setup code is needed unless the browser is on the server itself', async () => {
  // a reverse proxy that adds no X-Forwarded-For: the connection is local, but the page isn't
  assert.equal((await verify({ origin: 'https://trackr.example.com' })).status, 403);
  assert.equal((await verify({ referer: 'https://trackr.example.com/setup' })).status, 403);
  assert.equal((await verify({ 'x-forwarded-for': '203.0.113.9' })).status, 403);
  assert.equal((await verify({ origin: 'https://trackr.example.com' }, { setupCode: 'abcde fghij' })).status, 200, 'with the code');
  assert.equal((await verify({ origin: base })).status, 200, 'a browser on this machine');
});

test('every answer carries the security headers; HTTPS adds HSTS', async () => {
  const r = await fetch(`${base}/rest/auth/1/config`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.equal(r.headers.get('strict-transport-security'), null, 'not over plain http');
  saveSettings({ appUrl: 'https://trackr.example.com' });
  assert.match((await fetch(`${base}/rest/auth/1/config`)).headers.get('strict-transport-security'), /max-age=\d+/);
  saveSettings({ appUrl: '' });
});

test('sessions are kept only as hashes', async () => {
  const id = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES ('a@x.io', 'A', '', 'admin')").run().lastInsertRowid);
  const token = createSession(id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token = ?').get(token).n, 0, 'the token itself is nowhere');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token = ?').get(sessionKey(token)).n, 1);
  const me = await fetch(`${base}/rest/api/2/myself`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(me.status, 200);
  // the stored value doesn't work as a token
  assert.equal((await fetch(`${base}/rest/api/2/myself`, { headers: { authorization: `Bearer ${sessionKey(token)}` } })).status, 401);
  // signing out ends it
  assert.equal((await fetch(`${base}/rest/auth/1/session`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })).status, 204);
  assert.equal((await fetch(`${base}/rest/api/2/myself`, { headers: { authorization: `Bearer ${token}` } })).status, 401);
});
