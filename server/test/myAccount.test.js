// Profile → Security and Preferences: changing your password needs the current one, the theme is saved per person,
// and signing out elsewhere ends every other sign-in but keeps this one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base, bea;
const call = async (method, path, body, token) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
before(() => {
  bea = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES ('bea@acme.com','Bea',?, 'member')").run(hashPassword('password1')).lastInsertRowid);
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('a new password needs the current one', async () => {
  const t = createSession(bea);
  assert.equal((await call('PUT', '/rest/trackr/1.0/myself/password', { current: 'wrong', password: 'newpassword1' }, t)).status, 400);
  assert.equal((await call('PUT', '/rest/trackr/1.0/myself/password', { current: 'password1', password: 'short' }, t)).status, 400);
  assert.equal((await call('PUT', '/rest/trackr/1.0/myself/password', { current: 'password1', password: 'newpassword1' }, t)).status, 200);
  const login = await fetch(`${base}/rest/auth/1/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'bea@acme.com', password: 'newpassword1' }) });
  assert.equal(login.status, 200);
  const audit = db.prepare("SELECT action FROM audit_log WHERE action = 'Changed their password'").all();
  assert.equal(audit.length, 1);
});

test('the theme is each person\'s', async () => {
  const t = createSession(bea);
  assert.equal((await call('GET', '/rest/api/2/myself', null, t)).body.theme, 'system');
  assert.equal((await call('PUT', `/rest/api/2/user/${bea}`, { theme: 'purple' }, t)).status, 400);
  await call('PUT', `/rest/api/2/user/${bea}`, { theme: 'dark' }, t);
  assert.equal((await call('GET', '/rest/api/2/myself', null, t)).body.theme, 'dark');
});

test('sign out everywhere else keeps this sign-in', async () => {
  const here = createSession(bea); const phone = createSession(bea); const laptop = createSession(bea);
  const s = (await call('GET', '/rest/trackr/1.0/myself/security', null, here)).body;
  assert.equal(s.hasPassword, true);
  assert.ok(s.otherSessions >= 2);
  const r = await call('POST', '/rest/trackr/1.0/myself/sign-out-others', null, here);
  assert.ok(r.body.signedOut >= 2);
  assert.equal((await call('GET', '/rest/api/2/myself', null, here)).status, 200);
  assert.equal((await call('GET', '/rest/api/2/myself', null, phone)).status, 401);
  assert.equal((await call('GET', '/rest/api/2/myself', null, laptop)).status, 401);
  assert.equal((await call('GET', '/rest/trackr/1.0/myself/security', null, here)).body.otherSessions, 0);
});
