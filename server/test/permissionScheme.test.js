// Permission schemes (permissions.js): each project permission has a least role; the defaults keep Trackr's old
// behaviour, project admins always have everything, and every route follows the scheme.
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
const P = '/rest/trackr/1.0/project/PS/permissions';
const scheme = (permissions) => call('PUT', P, { permissions }, 'lee');

before(async () => {
  // lee leads PS; mem is a member; vee a viewer
  for (const [k, role] of [['ada', 'admin'], ['lee', 'member'], ['mem', 'member'], ['vee', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'PS', name: 'Scheme', access: 'private', leadAccountId: String(ID.lee) });
  await call('PUT', `/rest/trackr/1.0/project/PS/access/members/${ID.mem}`, { role: 'member' });
  await call('PUT', `/rest/trackr/1.0/project/PS/access/members/${ID.vee}`, { role: 'viewer' });
});
after(() => server.close());

test('the scheme: defaults, who may change it, checked values', async () => {
  const s = (await call('GET', P, null, 'mem')).body;
  const least = Object.fromEntries(s.permissions.map((p) => [p.key, p.least]));
  assert.deepEqual([least.createIssues, least.addComments, least.deleteIssues, least.editAllComments, s.canEdit], ['member', 'viewer', 'admin', 'admin', false]);
  assert.equal((await call('PUT', P, { permissions: { createIssues: 'viewer' } }, 'mem')).status, 403);
  assert.equal((await scheme({ createIssues: 'boss' })).status, 400);
  assert.equal((await scheme({ nope: 'viewer' })).status, 400);
  const me = (await call('GET', '/rest/api/2/project/PS', null, 'vee')).body.myPermissions;
  assert.deepEqual([me.addComments, me.createIssues, me.deleteIssues], [true, false, false]);
});

test('every kind of action follows it', async () => {
  const key = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'One', issuetype: { name: 'Task' } } }, 'mem')).body.key;
  // comments for members only: the viewer can't comment any more
  await scheme({ addComments: 'member' });
  assert.equal((await call('POST', `/rest/api/2/issue/${key}/comment`, { body: 'hi' }, 'vee')).status, 403);
  const c = (await call('POST', `/rest/api/2/issue/${key}/comment`, { body: 'mine' }, 'mem')).body;
  // project admins edit anyone's comments by default; members only their own
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}/comment/${c.id}`, { body: 'edited by lee' }, 'lee')).status, 200);
  await scheme({ editOwnComments: 'admin' });
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}/comment/${c.id}`, { body: 'again' }, 'mem')).status, 403, 'not even their own now');
  // assigning, editing and moving are separate
  await scheme({ assignIssues: 'admin' });
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { summary: 'Renamed' } }, 'mem')).status, 200);
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { assignee: { accountId: String(ID.mem) } } }, 'mem')).status, 403);
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}/assignee`, { accountId: String(ID.mem) }, 'mem')).status, 403);
  await scheme({ transitionIssues: 'admin' });
  const S = Object.fromEntries((await call('GET', '/rest/api/2/status')).body.map((s) => [s.name, s.id]));
  assert.equal((await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S.Done } }, 'mem')).status, 403);
  // deleting: own issues for members by default, then nobody but admins
  const mine = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'Two', issuetype: { name: 'Task' } } }, 'mem')).body.key;
  await scheme({ deleteOwnIssues: 'admin' });
  assert.equal((await call('DELETE', `/rest/api/2/issue/${mine}`, null, 'mem')).status, 403);
  assert.equal((await call('DELETE', `/rest/api/2/issue/${mine}`, null, 'lee')).status, 204);
  // work log and files
  await scheme({ workOnIssues: 'admin', createAttachments: 'admin' });
  assert.equal((await call('POST', `/rest/api/2/issue/${key}/worklog`, { timeSpent: '1h' }, 'mem')).status, 403);
  const fd = new FormData(); fd.append('file', new Blob(['x']), 'a.txt');
  const up = await fetch(`${base}/rest/api/2/issue/${key}/attachments`, { method: 'POST', headers: { authorization: `Bearer ${T.mem}` }, body: fd });
  assert.equal(up.status, 403);
  // sprints, and creating issues
  await scheme({ manageSprints: 'admin', createIssues: 'admin' });
  assert.equal((await call('POST', '/rest/agile/1.0/sprint', { name: 'S2', originBoardId: 'PS' }, 'mem')).status, 403);
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'x', issuetype: { name: 'Task' } } }, 'mem')).status, 403);
  // Jira's mypermissions answers from the scheme
  const jp = (await call('GET', '/rest/api/3/mypermissions?projectKey=PS&permissions=CREATE_ISSUES,EDIT_ISSUES,ASSIGN_ISSUES', null, 'mem')).body.permissions;
  assert.deepEqual([jp.CREATE_ISSUES.havePermission, jp.EDIT_ISSUES.havePermission, jp.ASSIGN_ISSUES.havePermission], [false, true, false]);
  // project admins keep everything
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'Lead made it', issuetype: { name: 'Task' } } }, 'lee')).status, 201);
});

test('grants: a named person or group has a permission on top of their role; outsiders still get nothing', async () => {
  const g = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Triage', kind: 'group' })).body;
  ID.out = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES ('out@acme.com', 'out', ?, 'member')").run(hashPassword('password1')).lastInsertRowid);
  T.out = createSession(ID.out);
  await call('PUT', `/rest/trackr/1.0/groups/${g.id}/members/${ID.mem}`);
  await call('PUT', `/rest/trackr/1.0/groups/${g.id}/members/${ID.out}`);
  const key = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'Grant me', issuetype: { name: 'Task' } } }, 'lee')).body.key;
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'No', issuetype: { name: 'Task' } } }, 'vee')).status, 403);
  assert.equal((await call('PUT', P, { grants: { createIssues: ['user:9999'] } }, 'lee')).status, 400);
  const r = await call('PUT', P, { grants: { createIssues: [`user:${ID.vee}`], deleteIssues: [`group:${g.id}`] } }, 'lee');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.permissions.find((p) => p.key === 'createIssues').grants.map((x) => x.name), ['vee']);
  assert.deepEqual(r.body.permissions.find((p) => p.key === 'deleteIssues').grants.map((x) => x.name), ['Triage']);
  // vee (a viewer) may now create; mem (a member, in Triage) may delete any issue
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'Yes', issuetype: { name: 'Task' } } }, 'vee')).status, 201);
  assert.equal((await call('GET', '/rest/api/2/project/PS', null, 'mem')).body.myPermissions.deleteIssues, true);
  assert.equal((await call('DELETE', `/rest/api/2/issue/${key}`, null, 'mem')).status, 204);
  // out is in Triage too but can't see the project: still nothing
  assert.equal((await call('GET', '/rest/api/2/project/PS', null, 'out')).status, 404);
  // taking a grant away
  await call('PUT', P, { grants: { createIssues: [] } }, 'lee');
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PS' }, summary: 'No again', issuetype: { name: 'Task' } } }, 'vee')).status, 403);
  assert.equal((await call('GET', P, null, 'lee')).body.permissions.find((p) => p.key === 'createIssues').grants.length, 0);
});

test('Tests access follows the project: everyone who sees it reads, "Create, edit and delete test cases" edits', async () => {
  const { testsAccess } = await import('../src/sparky.js');
  const user = (k) => db.prepare('SELECT * FROM users WHERE id = ?').get(ID[k]);
  assert.deepEqual(testsAccess(user('mem')), [], 'no Tests linked yet');
  db.prepare("UPDATE projects SET tests_project_code = 'PS' WHERE key = 'PS'").run();
  assert.deepEqual(testsAccess(user('mem')), [{ code: 'PS', canEditTestCases: true }], 'members by default');
  assert.deepEqual(testsAccess(user('vee')), [{ code: 'PS', canEditTestCases: false }], 'viewers read');
  await scheme({ manageTestCases: 'admin' });
  assert.deepEqual(testsAccess(user('mem')), [{ code: 'PS', canEditTestCases: false }]);
  assert.deepEqual(testsAccess(user('lee')), [{ code: 'PS', canEditTestCases: true }], 'the project admin always');
  // named in a grant, on top of the role
  assert.equal((await call('PUT', P, { grants: { manageTestCases: [`user:${ID.vee}`] } }, 'lee')).status, 200);
  assert.deepEqual(testsAccess(user('vee')), [{ code: 'PS', canEditTestCases: true }]);
  const out = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES ('nobody-tests@acme.com', 'nobody', 'x', 'member')").run().lastInsertRowid);
  assert.deepEqual(testsAccess(db.prepare('SELECT * FROM users WHERE id = ?').get(out)), [], 'people who can\'t see the project get nothing');
});
