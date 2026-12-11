// Groups: orgs hold teams, teams hold groups. A group's project role reaches everyone in it and in what sits inside
// it; filters can be shared with groups; JQL has membersOf(); and Jira's group endpoints answer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base;
const T = {}, ID = {}, G = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  for (const [k, role] of [['ada', 'admin'], ['tom', 'member'], ['gus', 'member'], ['out', 'member']]) {
    ID[k] = add(`${k}@x.io`, k[0].toUpperCase() + k.slice(1), role);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'SEC', name: 'Secret', access: 'private' });
  await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Hidden', issuetype: { name: 'Task' } } });
});
after(() => server.close());

test('admins build org > team > group; the nesting is checked', async () => {
  G.acme = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Acme', kind: 'org' })).body;
  G.platform = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Platform', kind: 'team', parentId: G.acme.id, memberAccountIds: [String(ID.tom)] })).body;
  G.oncall = (await call('POST', '/rest/trackr/1.0/groups', { name: 'On-call', kind: 'group', parentId: G.platform.id })).body;
  await call('PUT', `/rest/trackr/1.0/groups/${G.oncall.id}/members/${ID.gus}`);
  assert.deepEqual(G.oncall.path, ['Acme', 'Platform']);
  const acme = await call('GET', `/rest/trackr/1.0/groups/${G.acme.id}`);
  assert.equal(acme.body.memberCount, 2, 'people in its teams count');
  assert.equal(acme.body.directMemberCount, 0);
  // a team can't hold an org; a group can't hold anything; no loops
  assert.equal((await call('POST', '/rest/trackr/1.0/groups', { name: 'X', kind: 'org', parentId: G.platform.id })).status, 400);
  assert.equal((await call('POST', '/rest/trackr/1.0/groups', { name: 'Y', kind: 'team', parentId: G.oncall.id })).status, 400);
  assert.equal((await call('PUT', `/rest/trackr/1.0/groups/${G.platform.id}`, { kind: 'group' })).status, 400, 'its group would sit in a group');
  assert.equal((await call('POST', '/rest/trackr/1.0/groups', { name: 'platform', kind: 'team', parentId: G.acme.id })).body.errors.name, 'There is already a group with this name here.');
  assert.equal((await call('POST', '/rest/trackr/1.0/groups', { name: 'Z', kind: 'team' }, 'tom')).status, 403, 'only admins');
  assert.equal((await call('GET', '/rest/trackr/1.0/groups', null, 'tom')).body.groups.length, 3, 'everyone can list them');
  assert.deepEqual((await call('GET', '/rest/trackr/1.0/groups?mine=true', null, 'gus')).body.groups.map((g) => g.name).sort(), ['Acme', 'On-call', 'Platform']);
});

test("a group's project role reaches everyone in it and below it", async () => {
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'gus')).status, 404);
  const r = await call('PUT', `/rest/trackr/1.0/project/SEC/access/groups/${G.acme.id}`, { role: 'viewer' });
  assert.deepEqual(r.body.groups.map((g) => [g.name, g.projectRole, g.memberCount]), [['Acme', 'viewer', 2]]);
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'gus')).status, 200, 'On-call is in Platform, which is in Acme');
  assert.equal((await call('GET', `/rest/api/2/search?jql=${encodeURIComponent('project = SEC')}`, null, 'tom')).body.total, 1);
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'out')).status, 404);
  assert.equal((await call('PUT', '/rest/api/2/issue/SEC-1', { fields: { summary: 'x' } }, 'tom')).status, 403);
  // a higher role for the team: its people work, the rest of the org still views
  await call('PUT', `/rest/trackr/1.0/project/SEC/access/groups/${G.platform.id}`, { role: 'member' });
  assert.equal((await call('PUT', '/rest/api/2/issue/SEC-1', { fields: { summary: 'Now seen' } }, 'tom')).status, 200);
  const assignable = await call('GET', '/rest/api/3/user/assignable/search?project=SEC', null, 'tom');
  assert.deepEqual(assignable.body.map((u) => u.displayName).sort(), ['Ada', 'Gus', 'Tom']);
  const g = await call('GET', `/rest/trackr/1.0/groups/${G.oncall.id}`, null, 'gus');
  assert.deepEqual(g.body.projects.map((p) => [p.key, p.role, p.through]).sort(), [['SEC', 'member', 'Platform'], ['SEC', 'viewer', 'Acme']]);
  // leaving the group takes it away
  await call('DELETE', `/rest/trackr/1.0/groups/${G.oncall.id}/members/${ID.gus}`);
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'gus')).status, 404);
  await call('PUT', `/rest/trackr/1.0/groups/${G.oncall.id}/members/${ID.gus}`);
});

test('filters shared with a group; JQL membersOf; Jira group endpoints', async () => {
  const f = await call('POST', '/rest/api/2/filter', { name: 'Team view', jql: 'project = SEC', sharePermissions: [{ type: 'group', group: { name: 'Platform' } }] }, 'ada');
  assert.equal(f.status, 201, JSON.stringify(f.body));
  assert.equal(f.body.sharePermissions[0].group.name, 'Platform');
  assert.equal((await call('GET', `/rest/api/2/filter/${f.body.id}`, null, 'gus')).status, 200, 'On-call sits in Platform');
  assert.equal((await call('GET', `/rest/api/2/filter/${f.body.id}`, null, 'out')).status, 404);

  await call('PUT', '/rest/api/2/issue/SEC-1', { fields: { assignee: { accountId: String(ID.gus) } } }, 'ada');
  const s = await call('GET', `/rest/api/2/search?jql=${encodeURIComponent('assignee in membersOf("Acme")')}`, null, 'ada');
  assert.deepEqual(s.body.issues.map((i) => i.key), ['SEC-1']);
  const none = await call('GET', `/rest/api/2/search?jql=${encodeURIComponent('assignee = membersOf("On-call") AND assignee != currentUser()')}`, null, 'ada');
  assert.equal(none.body.total, 1);
  assert.equal((await call('GET', `/rest/api/2/search?jql=${encodeURIComponent('assignee in membersOf("Nope")')}`)).status, 400);

  const picker = await call('GET', '/rest/api/3/groups/picker?query=plat', null, 'tom');
  assert.deepEqual(picker.body.groups.map((g) => g.name), ['Platform']);
  const members = await call('GET', '/rest/api/3/group/member?groupname=Acme', null, 'tom');
  assert.deepEqual(members.body.values.map((u) => u.displayName).sort(), ['Gus', 'Tom']);
});

test('deleting a group moves what was inside it up a level', async () => {
  assert.equal((await call('DELETE', `/rest/trackr/1.0/groups/${G.platform.id}`)).status, 204);
  const oncall = await call('GET', `/rest/trackr/1.0/groups/${G.oncall.id}`);
  assert.equal(oncall.body.parentId, G.acme.id);
  // Gus still reaches SEC through Acme (viewer); Tom was only in Platform
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'gus')).status, 200);
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'tom')).status, 404);
});
