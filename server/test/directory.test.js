// Google Workspace groups kept in step with Trackr groups (directory.js), against a stand-in for Google's API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockDirectory } from './support/mockGoogleDirectory.js';

process.env.TRACKR_DB = ':memory:';
const g = await startMockDirectory();
process.env.TRACKR_TEST_GOOGLE_DIRECTORY = g.base;
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  for (const [k, role] of [['ada', 'admin'], ['tom', 'member'], ['gus', 'member']]) { ID[k] = add(`${k}@acme.com`, k[0].toUpperCase() + k.slice(1), role); T[k] = createSession(ID[k]); }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  g.state.groups = [
    { id: 'g1', email: 'platform@acme.com', name: 'Platform', description: 'Platform engineers', members: [{ email: 'Tom@acme.com' }, { email: 'gus@acme.com' }, { email: 'stranger@acme.com' }] },
    { id: 'g2', email: 'design@acme.com', name: 'Design', members: [{ email: 'ada@acme.com' }, { email: 'design-bots@acme.com', type: 'GROUP' }] },
    { id: 'g3', email: 'all@acme.com', name: 'Everyone', members: [] },
  ];
  await call('POST', '/rest/api/2/project', { key: 'SEC', name: 'Secret', access: 'private' });
  await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Hidden', issuetype: { name: 'Task' } } });
});
after(async () => { server.close(); await g.close(); });

test('connecting: the key is checked, kept encrypted, and never sent back', async () => {
  assert.equal((await call('PUT', '/rest/trackr/1.0/directory', { key: '{"type":"user"}' })).status, 400);
  assert.equal((await call('GET', '/rest/trackr/1.0/directory/google-groups')).status, 400, 'no key yet');
  const r = await call('PUT', '/rest/trackr/1.0/directory', { key: JSON.stringify(g.keyFile), adminEmail: 'someone@acme.com' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.serviceAccount, { email: g.keyFile.client_email, clientId: '1234567890' });
  assert.ok(!JSON.stringify(r.body).includes('PRIVATE KEY'));
  assert.ok(!db.prepare("SELECT key_enc FROM directory_sync WHERE id = 'google'").get().key_enc.includes('PRIVATE KEY'));
  // acting as someone the delegation doesn't allow
  const refused = await call('GET', '/rest/trackr/1.0/directory/google-groups');
  assert.equal(refused.status, 400);
  assert.match(refused.body.errorMessages[0], /Domain-wide delegation/);
  await call('PUT', '/rest/trackr/1.0/directory', { adminEmail: 'admin@acme.com' });
  const list = await call('GET', '/rest/trackr/1.0/directory/google-groups');
  assert.deepEqual(list.body.groups.map((x) => x.name), ['Design', 'Everyone', 'Platform'], 'all pages read');
  assert.equal((await call('GET', '/rest/trackr/1.0/directory', null, 'tom')).status, 403);
});

test('linked groups follow Google: people, name, and project access', async () => {
  const org = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Acme', kind: 'org' })).body;
  const design = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Designers', kind: 'team', parentId: org.id, memberAccountIds: [String(ID.gus)] })).body;
  await call('POST', '/rest/trackr/1.0/directory/links', { links: [
    { sourceId: 'g1', email: 'platform@acme.com', name: 'Platform', kind: 'team', parentId: org.id },
    { sourceId: 'g2', email: 'design@acme.com', groupId: design.id },
  ] });
  const r = await call('POST', '/rest/trackr/1.0/directory/sync');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.result.groups, r.body.result.added, r.body.result.removed], [2, 3, 1]);
  assert.deepEqual(r.body.result.notInTrackr, ['stranger@acme.com'], 'group members of groups are skipped; unknown people reported');
  const platform = (await call('GET', '/rest/trackr/1.0/groups')).body.groups.find((x) => x.name === 'Platform');
  assert.deepEqual([platform.source, platform.sourceEmail, platform.parentId, platform.kind], ['google', 'platform@acme.com', org.id, 'team']);
  const designNow = (await call('GET', `/rest/trackr/1.0/groups/${design.id}`)).body;
  assert.equal(designNow.name, 'Design', 'renamed after Google');
  assert.deepEqual(designNow.members.map((m) => m.displayName), ['Ada'], 'Gus was added by hand; Google decides now');
  // the project follows
  await call('PUT', `/rest/trackr/1.0/project/SEC/access/groups/${platform.id}`, { role: 'member' });
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'gus')).status, 200);
  g.state.groups[0].members = g.state.groups[0].members.filter((m) => m.email !== 'gus@acme.com');
  await call('POST', '/rest/trackr/1.0/directory/sync');
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'gus')).status, 404, 'removed in Google, gone in Trackr');
  // managed groups can't be changed by hand, but can be moved
  assert.equal((await call('PUT', `/rest/trackr/1.0/groups/${platform.id}/members/${ID.ada}`)).status, 409);
  assert.equal((await call('PUT', `/rest/trackr/1.0/groups/${platform.id}`, { name: 'Renamed' })).status, 409);
  assert.equal((await call('PUT', `/rest/trackr/1.0/groups/${platform.id}`, { description: 'x', parentId: null })).status, 200);
});

test('accounts for people from Google sign-in\'s allowed domains, when it creates accounts', async () => {
  db.prepare("INSERT INTO sso_providers (id, config) VALUES ('google', ?)").run(JSON.stringify({ enabled: false, autoCreate: true, allowedDomains: ['acme.com'] }));
  const r = await call('POST', '/rest/trackr/1.0/directory/sync');
  assert.equal(r.body.result.created, 1);
  assert.deepEqual(r.body.result.notInTrackr, []);
  assert.equal(db.prepare("SELECT password_hash FROM users WHERE email = 'stranger@acme.com'").get().password_hash, '');
});

test('a group deleted in Google stays in Trackr, no longer managed; unlinking; errors are reported', async () => {
  g.state.groups = g.state.groups.filter((x) => x.id !== 'g2');
  const r = await call('POST', '/rest/trackr/1.0/directory/sync');
  assert.deepEqual(r.body.result.unlinked, ['Design']);
  const design = (await call('GET', '/rest/trackr/1.0/groups')).body.groups.find((x) => x.name === 'Design');
  assert.equal(design.source, null);
  assert.equal(design.memberCount, 1, 'keeps its people');
  const platform = r.body.linked.find((x) => x.name === 'Platform');
  const un = await call('DELETE', `/rest/trackr/1.0/directory/links/${platform.id}`);
  assert.equal(un.body.linked.length, 0);
  // nothing linked: the run says so
  const none = await call('POST', '/rest/trackr/1.0/directory/sync');
  assert.equal(none.body.result.ok, false);
  assert.match(none.body.result.error, /No Google groups are linked/);
  assert.equal((await call('GET', '/rest/trackr/1.0/directory')).body.lastResult.ok, false);
});
