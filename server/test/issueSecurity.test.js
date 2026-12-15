// Issue security levels (securityLevels.js, permissions.js): an issue with a level is seen only by the level's
// members, everywhere issues show up; who may manage levels and put issues in them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base;
const T = {}, ID = {}, K = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const L = '/rest/trackr/1.0/project/SEC/security-levels';
const keysFor = async (who, jql = 'project = SEC ORDER BY key') => (await call('POST', '/rest/api/2/search', { jql, maxResults: 50 }, who)).body.issues.map((i) => i.key).sort();

before(async () => {
  // lee leads SEC; sue is in the Security group; mia is a member; rex reports a bug; vic only views
  for (const [k, role] of [['ada', 'admin'], ['lee', 'member'], ['sue', 'member'], ['mia', 'member'], ['rex', 'member'], ['vic', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role, email_notifications) VALUES (?,?,?,?,1)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'SEC', name: 'Secure', access: 'private', leadAccountId: String(ID.lee) });
  for (const k of ['sue', 'mia', 'rex']) await call('PUT', `/rest/trackr/1.0/project/SEC/access/members/${ID[k]}`, { role: 'member' });
  await call('PUT', `/rest/trackr/1.0/project/SEC/access/members/${ID.vic}`, { role: 'viewer' });
  ID.team = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Security', kind: 'group' })).body.id;
  await call('PUT', `/rest/trackr/1.0/groups/${ID.team}/members/${ID.sue}`);
});
after(() => server.close());

test('project admins manage levels; members only see the ones they may use', async () => {
  assert.equal((await call('POST', L, { name: 'Security team' }, 'mia')).status, 403);
  let r = await call('POST', L, { name: 'Security team', description: 'Vulnerabilities', members: [{ kind: 'group', ref: ID.team }, { kind: 'reporter' }] }, 'lee');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  ID.secLevel = r.body.id;
  r = await call('POST', L, { name: 'Members', members: [{ kind: 'role', ref: 'member' }] }, 'lee');
  ID.memLevel = r.body.id;
  assert.equal((await call('POST', L, { name: 'security TEAM' }, 'lee')).status, 400, 'names are unique');
  assert.equal((await call('POST', L, { name: 'Bad', members: [{ kind: 'role', ref: 'owner' }] }, 'lee')).status, 400);
  const asMia = (await call('GET', L, null, 'mia')).body;
  assert.deepEqual([asMia.canAdmin, asMia.levels.length, asMia.usable.map((l) => l.name)], [false, 0, ['Members']]);
  const asSue = (await call('GET', '/rest/api/2/project/SEC/securitylevel', null, 'sue')).body;
  assert.deepEqual(asSue.levels.map((l) => l.name).sort(), ['Members', 'Security team']);
});

test('only members of a level put issues in it; then only its members see them', async () => {
  K.open = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Ordinary', issuetype: { name: 'Task' } } }, 'mia')).body.key;
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'x', issuetype: { name: 'Bug' }, security: { id: ID.secLevel } } }, 'mia')).status, 403, 'mia is not in Security team');
  // Rex reports a vulnerability; Sue (Security group) restricts it. The reporter stays in.
  K.vuln = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'SQL injection in login', issuetype: { name: 'Bug' }, labels: ['cve-hush'] } }, 'rex')).body.key;
  let r = await call('PUT', `/rest/api/2/issue/${K.vuln}`, { fields: { security: { name: 'Security team' } } }, 'sue');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.fields.security.name, 'Security team');
  K.sub = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Patch the query', issuetype: { name: 'Subtask' }, parent: { key: K.vuln } } }, 'sue')).body.key;

  for (const who of ['mia', 'vic']) {
    assert.equal((await call('GET', `/rest/api/2/issue/${K.vuln}`, null, who)).status, 404, `${who} gets not found`);
    assert.equal((await call('GET', `/rest/api/3/issue/${K.sub}`, null, who)).status, 404, 'sub-tasks follow the parent');
    assert.deepEqual(await keysFor(who), [K.open]);
    assert.equal((await call('POST', `/rest/api/2/issue/${K.vuln}/comment`, { body: 'peek' }, who)).status, 404);
  }
  assert.deepEqual(await keysFor('sue'), [K.open, K.sub, K.vuln].sort());
  assert.deepEqual(await keysFor('sue', 'level = "Security team" ORDER BY key'), [K.sub, K.vuln].sort(), 'JQL: level');
  assert.deepEqual(await keysFor('sue', 'project = SEC AND level IS EMPTY'), [K.open]);
  assert.deepEqual(await keysFor('rex', 'project = SEC AND type = Bug'), [K.vuln], 'the reporter still sees it');
  assert.deepEqual(await keysFor('lee'), [K.open, K.sub, K.vuln].sort(), 'project admins always see');
  assert.deepEqual(await keysFor('ada'), [K.open, K.sub, K.vuln].sort());
  // other ways in: boards, pickers, labels, v3
  const board = (await call('GET', '/rest/agile/1.0/board/SEC/backlog', null, 'mia')).body.backlog.map((i) => i.key);
  assert.ok(board.includes(K.open), 'the backlog itself works');
  assert.ok(!board.includes(K.vuln), 'not on her backlog');
  const picker = (await call('GET', '/rest/api/3/issue/picker?query=SQL', null, 'mia')).body.sections[0].issues;
  assert.equal(picker.length, 0);
  assert.ok(!(await call('GET', '/rest/api/2/label', null, 'mia')).body.values.includes('cve-hush'), 'its labels stay hidden');
  const v3 = (await call('POST', '/rest/api/3/search/jql', { jql: 'project = SEC', fields: ['security', 'summary'] }, 'sue')).body.issues;
  assert.equal(v3.find((i) => i.key === K.vuln).fields.security.name, 'Security team');
  // nobody outside the level is emailed about it
  db.prepare('DELETE FROM outbox').run();
  await call('POST', `/rest/api/2/issue/${K.vuln}/watchers`, ID.mia, 'lee');
  await call('POST', `/rest/api/2/issue/${K.vuln}/comment`, { body: 'Fix is ready' }, 'sue');
  const to = db.prepare("SELECT target FROM outbox WHERE kind = 'email'").all().map((r) => r.target);
  assert.ok(!to.includes('mia@acme.com') && !to.includes('vic@acme.com'), JSON.stringify(to));
});

test('roles as members, default levels, and deleting a level', async () => {
  // the "Members" level: members and up see it; viewers don't
  const key = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Team only', issuetype: { name: 'Task' }, security: { id: ID.memLevel } } }, 'mia')).body.key;
  assert.equal((await call('GET', `/rest/api/2/issue/${key}`, null, 'mia')).status, 200);
  assert.equal((await call('GET', `/rest/api/2/issue/${key}`, null, 'vic')).status, 404);
  // a default level applies to new issues
  await call('PUT', `${L}/${ID.memLevel}`, { isDefault: true }, 'lee');
  const d = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Defaulted', issuetype: { name: 'Task' } } }, 'mia')).body.key;
  assert.equal((await call('GET', `/rest/api/2/issue/${d}`, null, 'mia')).body.fields.security.name, 'Members');
  // clearing the level opens it to the project again
  assert.equal((await call('PUT', `/rest/api/2/issue/${d}`, { fields: { security: null } }, 'mia')).status, 200);
  assert.equal((await call('GET', `/rest/api/2/issue/${d}`, null, 'vic')).status, 200);
  // deleting a level: its issues go to the level chosen, or to none
  assert.equal((await call('DELETE', `${L}/${ID.memLevel}?moveTo=${ID.secLevel}`, null, 'lee')).status, 204);
  assert.equal((await call('GET', `/rest/api/2/issue/${key}`, null, 'vic')).status, 404, 'now Security team only');
  assert.equal((await call('GET', `/rest/api/2/issue/${key}`, null, 'mia')).status, 200, 'Mia reported it, and the level lets reporters in');
  assert.equal((await call('DELETE', `${L}/${ID.secLevel}`, null, 'lee')).status, 204);
  assert.equal((await call('GET', `/rest/api/2/issue/${K.vuln}`, null, 'mia')).status, 200, 'no level: the whole project sees it');
});

test("sprint totals don't count points from issues someone can't see", async () => {
  // a level that keeps an issue from Vic (a viewer); Mia and Vic both look at the sprint
  const lvl = (await call('POST', L, { name: 'Leads', members: [{ kind: 'role', ref: 'admin' }] }, 'lee')).body;
  const sprint = (await call('POST', '/rest/agile/1.0/sprint', { name: 'Secure 1', originBoardId: 'SEC' }, 'lee')).body;
  const open = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Seen', issuetype: { name: 'Task' }, storyPoints: 3 } }, 'lee')).body.key;
  const hid = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Hidden', issuetype: { name: 'Task' }, storyPoints: 8, security: { id: lvl.id } } }, 'lee')).body.key;
  await call('POST', `/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: [open, hid] }, 'lee');
  const stats = async (who) => (await call('GET', '/rest/agile/1.0/board/SEC/sprint', null, who)).body.values.find((s) => s.id === sprint.id).stats;
  assert.deepEqual([(await stats('lee')).points, (await stats('lee')).issues], [11, 2]);
  assert.deepEqual([(await stats('vic')).points, (await stats('vic')).issues], [3, 1]);
});
