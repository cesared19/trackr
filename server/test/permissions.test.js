// Per-project permissions: open, limited and private projects; members with viewer, member and admin roles; and
// every way to reach issues (search, the v2 and v3 APIs, links, boards, labels, the picker) answering the same.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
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
const keysOf = async (jql, who) => (await call('GET', `/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=100`, null, who)).body.issues.map((i) => i.key).sort();

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  for (const [k, role] of [['ada', 'admin'], ['lee', 'member'], ['vic', 'member'], ['out', 'member']]) {
    ID[k] = add(`${k}@x.io`, k[0].toUpperCase() + k.slice(1), role);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  // Lee leads SEC (private) and DOC (limited); PUB stays open
  for (const [key, access] of [['PUB', 'open'], ['SEC', 'private'], ['DOC', 'limited']]) {
    const r = await call('POST', '/rest/api/2/project', { key, name: key, leadAccountId: key === 'PUB' ? ID.ada : ID.lee, access });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  for (const key of ['PUB', 'SEC', 'DOC']) {
    const r = await call('POST', '/rest/api/2/issue', { fields: { project: { key }, summary: `${key} one`, issuetype: { name: 'Task' }, labels: [`${key.toLowerCase()}-label`] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
});
after(() => server.close());

test('a private project and its issues are invisible to people outside it', async () => {
  assert.deepEqual((await call('GET', '/rest/api/2/project', null, 'out')).body.map((p) => p.key).sort(), ['DOC', 'PUB']);
  assert.equal((await call('GET', '/rest/api/2/project/SEC', null, 'out')).status, 404);
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'out')).status, 404);
  assert.equal((await call('GET', '/rest/api/3/issue/SEC-1', null, 'out')).status, 404);
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1/comment', null, 'out')).status, 404);
  assert.equal((await call('PUT', '/rest/api/2/issue/SEC-1', { fields: { summary: 'x' } }, 'out')).status, 404);
  assert.deepEqual(await keysOf('ORDER BY key', 'out'), ['DOC-1', 'PUB-1']);
  assert.deepEqual(await keysOf('project = SEC', 'out'), []);
  assert.equal((await call('POST', '/rest/api/3/search/approximate-count', { jql: 'project = SEC' }, 'out')).body.count, 0);
  assert.ok(!(await call('GET', '/rest/api/2/label', null, 'out')).body.values.includes('sec-label'));
  assert.equal((await call('GET', '/rest/api/3/issue/picker?query=SEC', null, 'out')).body.sections[0].issues.length, 0);
  assert.equal((await call('GET', '/rest/agile/1.0/board/SEC/issue', null, 'out')).status, 404);
  assert.ok(!(await call('GET', '/rest/agile/1.0/board', null, 'out')).body.values.some((b) => b.key === 'SEC'));
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'sneak', issuetype: { name: 'Task' } } }, 'out')).status, 404);
  // its lead, and site admins, see it all
  assert.deepEqual(await keysOf('ORDER BY key', 'lee'), ['DOC-1', 'PUB-1', 'SEC-1']);
  assert.deepEqual(await keysOf('ORDER BY key', 'ada'), ['DOC-1', 'PUB-1', 'SEC-1']);
  assert.equal((await call('GET', '/rest/api/3/project', null, 'lee')).body.find((p) => p.key === 'SEC').isPrivate, true);
});

test('a limited project: everyone can read and comment; only members change things', async () => {
  assert.equal((await call('GET', '/rest/api/2/issue/DOC-1', null, 'out')).status, 200);
  assert.equal((await call('POST', '/rest/api/2/issue/DOC-1/comment', { body: 'a question' }, 'out')).status, 201);
  const edit = await call('PUT', '/rest/api/2/issue/DOC-1', { fields: { summary: 'changed' } }, 'out');
  assert.equal(edit.status, 403);
  assert.match(edit.body.errorMessages[0], /permission to change issues in DOC/);
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'DOC' }, summary: 'new', issuetype: { name: 'Task' } } }, 'out')).status, 403);
  assert.equal((await call('GET', '/rest/api/2/project/DOC', null, 'out')).body.myPermissions.work, false);
  // made a member, they can
  assert.equal((await call('PUT', `/rest/trackr/1.0/project/DOC/access/members/${ID.out}`, { role: 'member' }, 'lee')).status, 200);
  assert.equal((await call('PUT', '/rest/api/2/issue/DOC-1', { fields: { summary: 'changed' } }, 'out')).status, 200);
  assert.equal((await call('GET', '/rest/api/2/project/DOC', null, 'out')).body.myPermissions.work, true);
  // but not its settings
  assert.equal((await call('PUT', '/rest/api/2/project/DOC', { name: 'Renamed' }, 'out')).status, 403);
  assert.equal((await call('PUT', '/rest/trackr/1.0/project/DOC/access', { access: 'open' }, 'out')).status, 403);
  // the v3 create metadata only lists projects someone can create issues in
  const meta = await call('GET', '/rest/api/3/issue/createmeta', null, 'vic');
  assert.deepEqual(meta.body.projects.map((p) => p.key), ['PUB']);
  const perms = await call('GET', '/rest/api/3/mypermissions?projectKey=DOC&permissions=BROWSE_PROJECTS,CREATE_ISSUES,ADD_COMMENTS', null, 'vic');
  assert.deepEqual(Object.values(perms.body.permissions).map((p) => p.havePermission), [true, false, true]);
});

test('members: a private project opens up to its members, with their role; a project admin runs it', async () => {
  await call('PUT', `/rest/trackr/1.0/project/SEC/access/members/${ID.vic}`, { role: 'viewer' }, 'lee');
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-1', null, 'vic')).status, 200);
  assert.equal((await call('PUT', '/rest/api/2/issue/SEC-1', { fields: { summary: 'x' } }, 'vic')).status, 403);
  // a viewer can't be assigned the issue
  const assign = await call('PUT', '/rest/api/2/issue/SEC-1', { fields: { assignee: { accountId: String(ID.vic) } } }, 'lee');
  assert.equal(assign.status, 400);
  assert.match(assign.body.errors.assignee, /can't work on SEC/);
  const assignable = await call('GET', '/rest/api/3/user/assignable/search?project=SEC', null, 'lee');
  assert.deepEqual(assignable.body.map((u) => u.displayName).sort(), ['Ada', 'Lee']);

  await call('PUT', `/rest/trackr/1.0/project/SEC/access/members/${ID.vic}`, { role: 'admin' }, 'lee');
  const access = await call('GET', '/rest/trackr/1.0/project/SEC/access', null, 'vic');
  assert.equal(access.body.access, 'private');
  assert.deepEqual(access.body.members.map((m) => [m.displayName, m.projectRole]), [['Vic', 'admin']]);
  assert.equal((await call('PUT', '/rest/api/2/project/SEC', { description: 'secret things' }, 'vic')).status, 200);
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'two', issuetype: { name: 'Task' } } }, 'vic')).status, 201);
  // removed, it's gone again
  await call('DELETE', `/rest/trackr/1.0/project/SEC/access/members/${ID.vic}`, null, 'lee');
  assert.equal((await call('GET', '/rest/api/2/issue/SEC-2', null, 'vic')).status, 404);
  assert.equal((await call('GET', '/rest/trackr/1.0/project/SEC/access', null, 'vic')).status, 404);
});

test("links to an issue someone can't see are left out, and can't be made", async () => {
  assert.equal((await call('POST', '/rest/api/2/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: 'SEC-1' }, outwardIssue: { key: 'PUB-1' } }, 'lee')).status, 201);
  const forLee = await call('GET', '/rest/api/2/issue/PUB-1', null, 'lee');
  assert.equal(forLee.body.fields.issuelinks.length, 1);
  const forOut = await call('GET', '/rest/api/2/issue/PUB-1', null, 'out');
  assert.equal(forOut.body.fields.issuelinks.length, 0);
  assert.equal((await call('GET', '/rest/api/3/issue/PUB-1?fields=issuelinks', null, 'out')).body.fields.issuelinks.length, 0);
  assert.equal((await call('POST', '/rest/api/2/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: 'SEC-1' }, outwardIssue: { key: 'PUB-1' } }, 'out')).status, 404);
});

test('deleting an issue: project admins and its reporter; and an open project stays as it was', async () => {
  const mine = await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PUB' }, summary: 'mine', issuetype: { name: 'Task' } } }, 'out');
  assert.equal((await call('DELETE', `/rest/api/2/issue/${mine.body.key}`, null, 'vic')).status, 403);
  assert.equal((await call('DELETE', `/rest/api/2/issue/${mine.body.key}`, null, 'out')).status, 204);
  assert.equal((await call('PUT', '/rest/api/2/issue/PUB-1', { fields: { summary: 'open to all' } }, 'vic')).status, 200);
  assert.equal((await call('PUT', '/rest/trackr/1.0/project/PUB/access', { access: 'secret' })).status, 400);
});
