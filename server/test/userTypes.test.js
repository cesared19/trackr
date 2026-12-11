// User types: admins choose which parts of Trackr each kind of person has; /myself reports them, the server refuses
// the parts with their own data, admins keep everything, and deleting a type moves its people to the default.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base, admin, member, memberId;
const call = async (method, path, body, token = admin) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(() => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  admin = createSession(add('ada@x.io', 'Ada', 'admin'));
  memberId = add('bo@x.io', 'Bo', 'member');
  member = createSession(memberId);
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('starts with example types; the default gives everything', async () => {
  const r = await call('GET', '/rest/trackr/1.0/user-types');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.types.map((t) => t.name), ['Full access', 'Stakeholder', 'Tester']);
  assert.ok(r.body.types[0].isDefault && r.body.types[0].allFeatures);
  assert.equal(r.body.types[0].userCount, 2);
  assert.ok(r.body.features.some((f) => f.key === 'docs'));
  const me = await call('GET', '/rest/api/2/myself', null, member);
  assert.equal(me.body.userType.name, 'Full access');
  assert.ok(me.body.features.includes('whiteboards') && me.body.features.includes('docs'));
  assert.equal((await call('GET', '/rest/trackr/1.0/user-types', null, member)).status, 403, 'only admins manage them');
});

test('a type with only some parts: /myself lists them, the server refuses the others', async () => {
  const t = await call('POST', '/rest/trackr/1.0/user-types', { name: 'Readers', description: 'Docs only', features: ['docs', 'createIssues'] });
  assert.equal(t.status, 201);
  // Create issues needs Projects and issues, so it doesn't count without it
  assert.deepEqual(t.body.effectiveFeatures, ['docs']);
  assert.equal((await call('POST', '/rest/trackr/1.0/user-types', { name: 'readers' })).body.errors.name, 'Another user type has this name.');
  await call('PUT', `/rest/api/2/user/${memberId}`, { userTypeId: t.body.id });
  const list = await call('GET', '/rest/api/2/user/search?includeInactive=1');
  assert.equal(list.body.find((u) => u.displayName === 'Bo').userTypeId, t.body.id);

  const me = await call('GET', '/rest/api/2/myself', null, member);
  assert.deepEqual(me.body.features, ['docs']);
  assert.equal(me.body.userType.name, 'Readers');
  assert.equal((await call('GET', '/rest/docs/1.0/spaces', null, member)).status, 200);
  const refused = await call('GET', '/rest/api/2/dashboard', null, member);
  assert.equal(refused.status, 403);
  assert.match(refused.body.errorMessages[0], /Dashboards isn't available to you/);
  assert.equal((await call('POST', '/rest/cobord/1.0/session', {}, member)).status, 403);
  assert.equal((await call('POST', '/rest/sparkytc/1.0/session', {}, member)).status, 403);
  // the rest of /rest is not caught by the dashboards guard
  assert.equal((await call('GET', '/rest/api/2/status', null, member)).status, 200);

  // admins keep everything whatever their type
  const ada = db.prepare("SELECT id FROM users WHERE email = 'ada@x.io'").get().id;
  await call('PUT', `/rest/api/2/user/${ada}`, { userTypeId: t.body.id });
  assert.ok((await call('GET', '/rest/api/2/myself')).body.features.includes('dashboards'));
  assert.equal((await call('GET', '/rest/api/2/dashboard')).status, 200);
});

test('switching on more parts takes effect at once; deleting a type moves its people to the default', async () => {
  const types = (await call('GET', '/rest/trackr/1.0/user-types')).body.types;
  const readers = types.find((t) => t.name === 'Readers');
  await call('PUT', `/rest/trackr/1.0/user-types/${readers.id}`, { features: ['docs', 'dashboards'] });
  assert.equal((await call('GET', '/rest/api/2/dashboard', null, member)).status, 200);

  assert.equal((await call('DELETE', `/rest/trackr/1.0/user-types/${types[0].id}`)).status, 400, 'not the default');
  assert.equal((await call('DELETE', `/rest/trackr/1.0/user-types/${readers.id}`)).status, 204);
  const me = await call('GET', '/rest/api/2/myself', null, member);
  assert.equal(me.body.userType.name, 'Full access');

  // another default
  const stake = types.find((t) => t.name === 'Stakeholder');
  await call('PUT', `/rest/trackr/1.0/user-types/${stake.id}`, { isDefault: true });
  const after = (await call('GET', '/rest/trackr/1.0/user-types')).body.types;
  assert.deepEqual(after.filter((t) => t.isDefault).map((t) => t.name), ['Stakeholder']);
  assert.equal((await call('GET', '/rest/api/2/myself', null, member)).body.userType.name, 'Stakeholder');
  assert.ok(!(await call('GET', '/rest/api/2/myself', null, member)).body.features.includes('whiteboards'));
});
