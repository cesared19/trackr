import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');

let server, base, token, token2;
const call = async (method, path, body, t = token) => {
  const res = await fetch(base + path, {
    method, headers: { origin: base, 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  const r = await call('POST', '/rest/auth/1/register', { email: 'a@x.io', displayName: 'Ada', password: 'password1' });
  token = r.body.session.value;
  assert.equal(r.body.user.role, 'admin', 'first user is admin');
  const r2 = await call('POST', '/rest/auth/1/register', { email: 'b@x.io', displayName: 'Bob', password: 'password1' });
  token2 = r2.body.session.value;
  assert.equal(r2.body.user.role, 'member');
});
after(() => server.close());

test('rejects unauthenticated requests', async () => {
  assert.equal((await call('GET', '/rest/api/2/myself', null, null)).status, 401);
});

test('basic auth works for scripts', async () => {
  const res = await fetch(base + '/rest/api/2/myself', { headers: { authorization: 'Basic ' + Buffer.from('a@x.io:password1').toString('base64') } });
  assert.equal((await res.json()).displayName, 'Ada');
});

test('project + issue lifecycle', async () => {
  assert.equal((await call('POST', '/rest/api/2/project', { key: 'APP', name: 'App' })).status, 201);
  assert.equal((await call('POST', '/rest/api/2/project', { key: 'bad key', name: 'x' })).status, 400);
  const epic = await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'APP' }, issuetype: { name: 'Epic' }, summary: 'Big thing' } });
  assert.equal(epic.body.key, 'APP-1');
  const story = await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'APP' }, issuetype: { name: 'Story' }, summary: 'Login page', parent: { key: 'APP-1' }, labels: ['ui'], storyPoints: 3 } });
  assert.equal(story.body.key, 'APP-2');
  const sub = await call('POST', '/rest/api/2/issue', { fields: { project: 'APP', issuetype: 'Subtask', summary: 'CSS', parent: 'APP-2' } });
  assert.equal(sub.status, 201);
  // invalid hierarchy
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: 'APP', issuetype: 'Story', summary: 'x', parent: 'APP-2' } })).status, 400);

  const got = await call('GET', '/rest/api/2/issue/APP-2');
  assert.equal(got.body.fields.parent.key, 'APP-1');
  assert.equal(got.body.fields.subtasks.length, 1);
  assert.equal(got.body.fields.status.name, 'To Do');

  await call('PUT', '/rest/api/2/issue/APP-2', { fields: { assignee: { accountId: '2' }, priority: { name: 'High' } } });
  const tr = await call('GET', '/rest/api/2/issue/APP-2/transitions');
  const done = tr.body.transitions.find((t) => t.name === 'Done');
  assert.equal((await call('POST', '/rest/api/2/issue/APP-2/transitions', { transition: { id: done.id } })).status, 204);
  const after = await call('GET', '/rest/api/2/issue/APP-2');
  assert.equal(after.body.fields.resolution.name, 'Done');
  assert.equal(after.body.fields.assignee.displayName, 'Bob');

  const log = await call('GET', '/rest/api/2/issue/APP-2/changelog');
  const fields = log.body.values.map((v) => v.items[0].field);
  assert.ok(fields.includes('status') && fields.includes('assignee') && fields.includes('priority'));

  const c = await call('POST', '/rest/api/2/issue/APP-2/comment', { body: 'Looks good' });
  assert.equal(c.status, 201);
  assert.equal((await call('DELETE', `/rest/api/2/issue/APP-2/comment/${c.body.id}`, null, token2)).status, 403);
});

test('JQL search', async () => {
  const q = async (jql) => (await call('POST', '/rest/api/2/search', { jql })).body;
  assert.equal((await q('project = APP')).total, 3);
  assert.equal((await q('project = APP AND type = Epic')).total, 1);
  assert.equal((await q('assignee = "Bob"')).issues[0].key, 'APP-2');
  assert.equal((await q('assignee = currentUser()')).total, 0);
  assert.equal((await q('assignee is EMPTY')).total, 2);
  assert.equal((await q('resolution = Unresolved')).total, 2);
  assert.equal((await q('statusCategory = Done')).total, 1);
  assert.equal((await q('labels in (ui, other)')).total, 1);
  assert.equal((await q('text ~ "looks good"')).total, 1, 'searches comments');
  assert.equal((await q('summary ~ login')).total, 1);
  assert.equal((await q('parent = APP-1')).total, 1);
  assert.equal((await q('"story points" >= 3')).total, 1);
  assert.equal((await q('created >= -1d AND created <= now()')).total, 3);
  assert.equal((await q('NOT (type = Epic OR type = Subtask)')).total, 1);
  assert.equal((await q('key > APP-1')).total, 2);
  assert.equal((await q('priority > Medium')).total, 1);
  assert.deepEqual((await q('project = APP ORDER BY key ASC')).issues.map((i) => i.key), ['APP-1', 'APP-2', 'APP-3']);
  assert.equal((await q('ORDER BY created DESC')).total, 3);
  const bad = await call('POST', '/rest/api/2/search', { jql: 'nosuchfield = 1' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.errorMessages[0], /does not exist/);
  assert.equal((await call('POST', '/rest/api/2/search', { jql: 'status = "unterminated' })).status, 400);
});

test('labels: the project\'s own first', async () => {
  assert.equal((await call('POST', '/rest/api/2/project', { key: 'LBL', name: 'Labels' })).status, 201);
  for (const labels of [['zeta', 'payments'], ['payments']]) {
    assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'LBL' }, issuetype: { name: 'Task' }, summary: 'x', labels } })).status, 201);
  }
  const all = (await call('GET', '/rest/api/2/label')).body;
  assert.ok(all.values.includes('ui') && all.values.includes('payments') && all.isLast);
  const r = (await call('GET', '/rest/api/2/label?project=LBL')).body;
  assert.deepEqual(r.values.slice(0, 2), ['payments', 'zeta'], 'most used first');
  assert.equal(r.inProject, 2);
  assert.ok(r.values.indexOf('ui') >= 2, 'other projects after');
  assert.equal((await call('GET', '/rest/api/2/label?project=NOPE')).status, 404);
});

test('sprints: start, complete, carry over', async () => {
  const sprints = await call('GET', '/rest/agile/1.0/board/APP/sprint');
  const s1 = sprints.body.values[0];
  await call('POST', '/rest/api/2/issue', { fields: { project: 'APP', issuetype: 'Task', summary: 'Unfinished', storyPoints: 2 } });
  await call('POST', `/rest/agile/1.0/sprint/${s1.id}/issue`, { issues: ['APP-2', 'APP-4'] });
  assert.equal((await call('POST', `/rest/agile/1.0/sprint/${s1.id}`, { state: 'active' })).body.state, 'active');
  const board = await call('GET', '/rest/agile/1.0/board/APP/issue');
  assert.deepEqual(board.body.issues.map((i) => i.key).sort(), ['APP-2', 'APP-4']);
  const sub = await call('GET', '/rest/api/2/issue/APP-3');
  assert.equal(sub.body.fields.sprint.id, s1.id, 'sub-task follows parent into sprint');
  assert.equal((await call('POST', '/rest/api/2/search', { jql: 'sprint in openSprints()' })).body.total, 3);

  const closed = await call('POST', `/rest/agile/1.0/sprint/${s1.id}`, { state: 'closed' });
  assert.equal(closed.body.state, 'closed');
  assert.equal((await call('GET', '/rest/api/2/issue/APP-4')).body.fields.sprint, null, 'incomplete moved to backlog');
  assert.equal((await call('GET', '/rest/api/2/issue/APP-2')).body.fields.sprint.id, s1.id, 'done stays');
  const vel = await call('GET', '/rest/agile/1.0/board/APP/velocity');
  assert.deepEqual(vel.body.sprints.map((s) => [s.completed, s.committed]), [[3, 5]]);
});

test('ranking', async () => {
  await call('PUT', '/rest/agile/1.0/issue/rank', { issues: ['APP-4'], rankBeforeIssue: 'APP-1' });
  const r = await call('POST', '/rest/api/2/search', { jql: 'project = APP ORDER BY rank' });
  assert.equal(r.body.issues[0].key, 'APP-4');
});

test('saved filters', async () => {
  const f = await call('POST', '/rest/api/2/filter', { name: 'Mine', jql: 'assignee = currentUser()' });
  assert.equal(f.status, 201);
  assert.equal((await call('GET', '/rest/api/2/filter', null, token2)).body.length, 0, 'private filter not visible to others');
  assert.equal((await call('POST', '/rest/api/2/filter', { name: 'x', jql: 'bad ===' })).status, 400);
});
