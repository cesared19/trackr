// SCIM 2.0 provisioning (scim.js) with requests shaped the way Okta and Microsoft Entra send them; plus how long a
// sign-in lasts and the limits on guessing passwords.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession, sessionKey } = await import('../src/auth.js');
const { resetLimits } = await import('../src/rateLimit.js');

let server, base, scimToken;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada', headers = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, type: res.headers.get('content-type') };
};
const scim = async (method, path, body, token = scimToken) => {
  const res = await fetch(`${base}/scim/v2${path}`, { method, headers: { 'content-type': 'application/scim+json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, type: res.headers.get('content-type') };
};
const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  ID.ada = add('ada@acme.com', 'Ada', 'admin'); T.ada = createSession(ID.ada);
  ID.bob = add('bob@acme.com', 'Bob', 'member'); T.bob = createSession(ID.bob);
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('tokens: admins make one (shown once), SCIM refuses anything else', async () => {
  assert.equal((await call('POST', '/rest/trackr/1.0/scim-tokens', { label: 'Okta' }, 'bob')).status, 403);
  const r = await call('POST', '/rest/trackr/1.0/scim-tokens', { label: 'Okta' });
  assert.equal(r.status, 201);
  assert.match(r.body.token, /^scim_/);
  assert.equal(r.body.baseUrl.endsWith('/scim/v2'), true);
  scimToken = r.body.token;
  assert.ok(!db.prepare('SELECT token_hash FROM scim_tokens').get().token_hash.includes(scimToken.slice(5)), 'stored hashed');
  assert.ok(!JSON.stringify((await call('GET', '/rest/trackr/1.0/scim-tokens')).body).includes(scimToken));
  const no = await scim('GET', '/Users', null, 'scim_wrong');
  assert.equal(no.status, 401);
  assert.equal(no.body.schemas[0], 'urn:ietf:params:scim:api:messages:2.0:Error');
  assert.equal((await scim('GET', '/Users', null, T.ada)).status, 401, 'a person\'s session isn\'t a SCIM token');
  const cfg = await scim('GET', '/ServiceProviderConfig');
  assert.equal(cfg.body.patch.supported, true);
  assert.match(cfg.type, /application\/scim\+json/);
  assert.ok((await call('GET', '/rest/trackr/1.0/scim-tokens')).body.tokens[0].lastUsed);
});

test('Okta-style users: look up, create, update, deactivate', async () => {
  const none = await scim('GET', '/Users?filter=userName%20eq%20%22new%40acme.com%22&startIndex=1&count=100');
  assert.deepEqual([none.body.totalResults, none.body.Resources], [0, []]);
  const c = await scim('POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'new@acme.com', externalId: 'okta-1',
    name: { givenName: 'Nia', familyName: 'New' }, emails: [{ value: 'new@acme.com', primary: true, type: 'work' }], active: true });
  assert.equal(c.status, 201);
  assert.deepEqual([c.body.userName, c.body.displayName, c.body.active, c.body.externalId], ['new@acme.com', 'Nia New', true, 'okta-1']);
  const id = c.body.id;
  assert.equal(db.prepare('SELECT password_hash FROM users WHERE id = ?').get(Number(id)).password_hash, '', 'signs in with SSO');
  assert.equal((await scim('GET', '/Users?filter=userName%20eq%20%22NEW%40acme.com%22')).body.totalResults, 1, 'case doesn\'t matter');
  assert.equal((await scim('GET', '/Users?filter=externalId%20eq%20%22okta-1%22')).body.Resources[0].id, id);
  // Okta updates with PUT
  const put = await scim('PUT', `/Users/${id}`, { userName: 'nia@acme.com', name: { givenName: 'Nia', familyName: 'Newton' }, emails: [{ value: 'nia@acme.com', primary: true }], active: true });
  assert.deepEqual([put.body.userName, put.body.displayName], ['nia@acme.com', 'Nia Newton']);
  // a session is cut when the provider deactivates them
  T.nia = createSession(Number(id));
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'nia')).status, 200);
  const off = await scim('PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { active: false } }] });
  assert.equal(off.body.active, false);
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'nia')).status, 401);
  // someone already in Trackr is taken over, not duplicated
  const bob = await scim('POST', '/Users', { userName: 'BOB@acme.com', externalId: 'okta-2', displayName: 'Bob Builder', active: true });
  assert.equal(bob.status, 200);
  assert.equal(bob.body.id, String(ID.bob));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE lower(email) = ?').get('bob@acme.com').n, 1);
  // unsupported filters say so
  const bad = await scim('GET', '/Users?filter=userName%20sw%20%22a%22');
  assert.deepEqual([bad.status, bad.body.scimType], [400, 'invalidFilter']);
  // a clash
  const dup = await scim('PUT', `/Users/${id}`, { userName: 'ada@acme.com', active: true });
  assert.deepEqual([dup.status, dup.body.scimType], [409, 'uniqueness']);
});

test('Entra-style PATCH: capitalised ops, string booleans, paths; delete deactivates; the last admin is protected', async () => {
  const c = await scim('POST', '/Users', { userName: 'eve@acme.com', active: true, displayName: 'Eve' });
  const id = c.body.id;
  const r = await scim('PATCH', `/Users/${id}`, { schemas: [PATCH], Operations: [
    { op: 'Replace', path: 'displayName', value: 'Eve Entra' },
    { op: 'Replace', path: 'emails[type eq "work"].value', value: 'eve.entra@acme.com' },
    { op: 'Replace', path: 'active', value: 'False' },
    { op: 'Add', path: 'title', value: 'Engineer' },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.displayName, r.body.userName, r.body.active], ['Eve Entra', 'eve.entra@acme.com', false]);
  assert.equal((await scim('DELETE', `/Users/${id}`)).status, 204);
  assert.equal(db.prepare('SELECT active FROM users WHERE id = ?').get(Number(id)).active, 0, 'kept, deactivated');
  const last = await scim('PATCH', `/Users/${ID.ada}`, { schemas: [PATCH], Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
  assert.equal(last.status, 400);
  assert.match(last.body.detail, /last active Trackr administrator/);
  assert.equal((await scim('GET', '/Users/99999')).status, 404);
});

test('groups: created, members added and removed both ways, renamed, deleted; read-only in Trackr', async () => {
  const c = await scim('POST', '/Groups', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], displayName: 'Engineering', externalId: 'grp-1', members: [{ value: String(ID.bob) }] });
  assert.equal(c.status, 201);
  const gid = c.body.id;
  assert.deepEqual(c.body.members.map((m) => m.display), ['Bob Builder']);
  assert.equal((await scim('GET', '/Groups?filter=displayName%20eq%20%22engineering%22&excludedAttributes=members')).body.Resources[0].members, undefined);
  // Okta adds and removes with value lists; Entra removes with a filter path
  await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'add', path: 'members', value: [{ value: String(ID.ada), display: 'Ada' }] }] });
  assert.equal((await scim('GET', `/Groups/${gid}`)).body.members.length, 2);
  await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'Remove', path: `members[value eq "${ID.bob}"]` }] });
  assert.deepEqual((await scim('GET', `/Groups/${gid}`)).body.members.map((m) => m.value), [String(ID.ada)]);
  await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'replace', value: { id: gid, displayName: 'Eng' } }] });
  // in Trackr: marked, and its people can't be changed by hand; project access works through it
  const g = (await call('GET', `/rest/trackr/1.0/groups/${gid}`)).body;
  assert.deepEqual([g.name, g.source], ['Eng', 'scim']);
  assert.equal((await call('PUT', `/rest/trackr/1.0/groups/${gid}/members/${ID.bob}`)).status, 409);
  await call('POST', '/rest/api/2/project', { key: 'SEC', name: 'Secret', access: 'private', leadAccountId: String(ID.ada) });
  await call('PUT', `/rest/trackr/1.0/project/SEC/access/groups/${gid}`, { role: 'viewer' });
  await scim('PATCH', `/Groups/${gid}`, { schemas: [PATCH], Operations: [{ op: 'add', path: 'members', value: [{ value: String(ID.bob) }] }] });
  assert.equal((await call('GET', '/rest/api/2/project/SEC', null, 'bob')).status, 200);
  // a group kept in step with Google isn't SCIM's to change
  const google = Number(db.prepare("INSERT INTO groups (name, kind, source, source_id) VALUES ('From Google', 'group', 'google', 'g9')").run().lastInsertRowid);
  assert.equal((await scim('PATCH', `/Groups/${google}`, { schemas: [PATCH], Operations: [{ op: 'add', path: 'members', value: [{ value: String(ID.bob) }] }] })).status, 409);
  assert.equal((await scim('DELETE', `/Groups/${gid}`)).status, 204);
  assert.equal((await call('GET', `/rest/trackr/1.0/groups/${gid}`)).status, 404);
  const tokens = (await call('GET', '/rest/trackr/1.0/scim-tokens')).body;
  assert.equal(tokens.managed.users >= 2, true);
  await call('DELETE', `/rest/trackr/1.0/scim-tokens/${tokens.tokens[0].id}`);
  assert.equal((await scim('GET', '/Users')).status, 401, 'revoked');
});

test('sign-ins expire after the chosen number of days', async () => {
  T.old = createSession(ID.bob);
  db.prepare("UPDATE sessions SET created_at = '2020-01-01T00:00:00.000Z' WHERE token = ?").run(sessionKey(T.old));
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'old')).status, 200, 'never, by default');
  assert.equal((await call('PUT', '/rest/trackr/1.0/sign-in/sessions', { sessionMaxDays: 400 })).status, 400);
  assert.equal((await call('PUT', '/rest/trackr/1.0/sign-in/sessions', { sessionMaxDays: 30 })).body.sessionMaxDays, 30);
  const r = await call('GET', '/rest/api/2/myself', null, 'old');
  assert.equal(r.status, 401);
  assert.match(r.body.errorMessages[0], /expired/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token = ?').get(sessionKey(T.old)).n, 0);
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'bob')).status, 200, 'recent sign-ins carry on');
  await call('PUT', '/rest/trackr/1.0/sign-in/sessions', { sessionMaxDays: 0 });
});

test('guessing passwords is slowed down; API tokens still work', async () => {
  resetLimits();
  const login = (password) => call('POST', '/rest/auth/1/session', { email: 'bob@acme.com', password }, null);
  for (let i = 0; i < 10; i++) assert.equal((await login('nope')).status, 401);
  const blocked = await login('password1');
  assert.equal(blocked.status, 429, 'even the right password waits');
  assert.match(blocked.body.errorMessages[0], /Too many wrong passwords. Try again in 15 minutes/);
  assert.equal((await call('POST', '/rest/auth/1/session', { email: 'ada@acme.com', password: 'password1' }, null)).status, 200, 'other accounts are fine');
  const basic = await call('GET', '/rest/api/2/myself', null, null, { authorization: `Basic ${Buffer.from('bob@acme.com:password1').toString('base64')}` });
  assert.equal(basic.status, 429);
  const { createApiToken } = await import('../src/auth.js');
  const { token } = createApiToken(ID.bob, 'ci');
  assert.equal((await call('GET', '/rest/api/2/myself', null, null, { authorization: `Basic ${Buffer.from(`bob@acme.com:${token}`).toString('base64')}` })).status, 200);
  resetLimits();
  assert.equal((await login('password1')).status, 200);
});
