// Each person's language (Profile → Language): one setting for the parts of Trackr that speak more than one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
before(() => {
  for (const [k, role] of [['ada', 'admin'], ['bea', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('English until the person picks Español; only English and Spanish; only for themselves', async () => {
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'bea')).body.language, 'en');
  assert.equal((await call('PUT', `/rest/api/2/user/${ID.bea}`, { language: 'es' }, 'bea')).status, 200);
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'bea')).body.language, 'es');
  assert.equal((await call('GET', '/rest/api/3/myself', null, 'bea')).body.locale, 'es_ES');
  assert.equal((await call('PUT', `/rest/api/2/user/${ID.bea}`, { language: 'fr' }, 'bea')).status, 400);
  // an admin editing someone else doesn't change their language
  await call('PUT', `/rest/api/2/user/${ID.bea}`, { language: 'en' }, 'ada');
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'bea')).body.language, 'es');
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'ada')).body.language, 'en');
});
