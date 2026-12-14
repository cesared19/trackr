// Workflows (workflows.js): projects keep "any status to any other" until an admin saves their own statuses and
// transitions; then moves outside the workflow are refused on every API, boards follow its columns, and statuses it
// drops have their issues moved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base;
const T = {}, ID = {}, S = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const W = (key) => `/rest/trackr/1.0/project/${key}/workflow`;
const statusOf = async (key) => (await call('GET', `/rest/api/2/issue/${key}`)).body.fields.status.name;
const newIssue = async (project, extra = {}) => (await call('POST', '/rest/api/2/issue', { fields: { project: { key: project }, summary: 'Work', issuetype: { name: 'Task' }, ...extra } })).body.key;

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['mel', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  for (const key of ['WF', 'OLD']) await call('POST', '/rest/api/2/project', { key, name: key, access: 'open' });
  for (const s of db.prepare('SELECT * FROM statuses').all()) S[s.name] = String(s.id);
});
after(() => server.close());

test('a project that never saved a workflow keeps every status and any move', async () => {
  const wf = (await call('GET', W('OLD'))).body;
  assert.equal(wf.custom, false);
  assert.deepEqual(wf.statuses.map((s) => s.name), ['To Do', 'In Progress', 'In Review', 'Done']);
  const key = await newIssue('OLD');
  assert.equal(await statusOf(key), 'To Do');
  const tr = (await call('GET', `/rest/api/2/issue/${key}/transitions`)).body.transitions;
  assert.deepEqual(tr.map((t) => t.name), ['In Progress', 'In Review', 'Done']);
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { status: { name: 'Done' } } })).status, 200);
});

test('only project admins save a workflow; it must make sense', async () => {
  const body = { statuses: [{ id: S['To Do'] }, { id: S['In Progress'] }, { id: S.Done }], transitions: [{ from: null, to: S['To Do'] }] };
  assert.equal((await call('PUT', W('WF'), body, 'mel')).status, 403);
  assert.equal((await call('PUT', W('WF'), { statuses: [] })).status, 400);
  assert.equal((await call('PUT', W('WF'), { statuses: [{ id: S['To Do'] }, { id: S.Done }], transitions: [] })).status, 400, 'nothing could move');
  assert.equal((await call('PUT', W('WF'), { statuses: [{ id: S['To Do'] }], transitions: [{ from: S['To Do'], to: S.Done }] })).status, 400, 'Done is not in it');
});

test('a custom workflow: new statuses, named transitions, enforced on v2, v3 and the transitions API', async () => {
  const before = await newIssue('WF');
  await call('PUT', `/rest/api/2/issue/${before}`, { fields: { status: { name: 'In Review' } } });
  // To Do → Doing (new) → QA (new, in progress) → Done; anything can go back to To Do
  const body = {
    statuses: [{ id: S['To Do'] }, { name: 'Doing', category: 'inprogress' }, { name: 'QA', category: 'inprogress' }, { id: S.Done }],
    transitions: [
      { from: S['To Do'], to: 'Doing', name: 'Start work' },
      { from: 'Doing', to: 'QA', name: 'Send to QA' },
      { from: 'QA', to: S.Done, name: 'Pass' },
      { from: 'QA', to: 'Doing', name: 'Fail' },
      { from: null, to: S['To Do'], name: 'Back to the backlog' },
    ],
  };
  // an issue sits in In Review, which the workflow drops: say where it goes
  let r = await call('PUT', W('WF'), body);
  assert.equal(r.status, 409);
  assert.deepEqual(JSON.parse(r.body.errors.moves).map((m) => [m.name, m.issueCount]), [['In Review', 1]]);
  r = await call('PUT', W('WF'), { ...body, moves: { [S['In Review']]: S.Done } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.custom, true);
  assert.deepEqual(r.body.statuses.map((s) => s.name), ['To Do', 'Doing', 'QA', 'Done']);
  assert.equal(await statusOf(before), 'Done', 'moved, with history');
  const hist = db.prepare("SELECT * FROM changelog WHERE field = 'status' AND to_value = 'Done' AND from_value = 'In Review'").all();
  assert.equal(hist.length, 1);
  S.Doing = r.body.statuses[1].id; S.QA = r.body.statuses[2].id;

  const key = await newIssue('WF');
  assert.equal(await statusOf(key), 'To Do');
  let tr = (await call('GET', `/rest/api/2/issue/${key}/transitions`)).body.transitions;
  assert.deepEqual(tr.map((t) => [t.name, t.to.name]), [['Start work', 'Doing']]);
  // skipping steps is refused, with a message that says why
  r = await call('PUT', `/rest/api/2/issue/${key}`, { fields: { status: { name: 'Done' } } });
  assert.equal(r.status, 400);
  assert.match(r.body.errorMessages?.[0] ?? '', /no transition from To Do to Done/);
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { status: { name: 'In Review' } } })).status, 400, 'not in the workflow');
  assert.equal((await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: S.Done } })).status, 400);
  // the allowed path works on every API
  assert.equal((await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S.Doing } })).status, 204);
  assert.equal((await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: S.QA } })).status, 204);
  tr = (await call('GET', `/rest/api/3/issue/${key}/transitions`)).body.transitions;
  assert.deepEqual(tr.map((t) => t.name), ['Back to the backlog', 'Fail', 'Pass']);
  assert.deepEqual(tr.map((t) => t.to.name), ['To Do', 'Doing', 'Done'], 'in board order');
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { status: { name: 'Done' } } })).status, 200);
  const done = (await call('GET', `/rest/api/2/issue/${key}`)).body.fields;
  assert.equal(done.resolution?.name ?? done.resolution, 'Done');
  // "from any status": back to To Do from Done
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { status: { name: 'To Do' } } })).status, 200);
  // creating in a status outside the workflow is refused
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'WF' }, summary: 'x', issuetype: { name: 'Task' }, status: { name: 'In Review' } } })).status, 400);
  // other projects are untouched
  const other = await newIssue('OLD');
  assert.equal((await call('PUT', `/rest/api/2/issue/${other}`, { fields: { status: { name: 'In Review' } } })).status, 200);
});

test('boards and the Jira statuses endpoints follow the workflow; reset brings the default back', async () => {
  const cols = (await call('GET', '/rest/agile/1.0/board/WF/configuration')).body.columnConfig.columns.map((c) => c.name);
  assert.deepEqual(cols, ['To Do', 'Doing', 'QA', 'Done']);
  const v2 = (await call('GET', '/rest/api/2/project/WF/statuses')).body;
  assert.deepEqual(v2[0].statuses.map((s) => s.name), ['To Do', 'Doing', 'QA', 'Done']);
  const v3 = (await call('GET', '/rest/api/3/project/WF/statuses')).body;
  assert.deepEqual(v3[0].statuses.map((s) => s.name), ['To Do', 'Doing', 'QA', 'Done']);
  assert.equal((await call('GET', W('WF'), null, 'mel')).status, 200, 'anyone who sees the project reads its workflow');
  assert.equal((await call('DELETE', W('WF'), null, 'mel')).status, 403);
  const r = await call('DELETE', W('WF'));
  assert.equal(r.body.custom, false);
  assert.deepEqual(r.body.statuses.map((s) => s.name), ['To Do', 'In Progress', 'In Review', 'Done'], 'Doing and QA were made for WF only, and no issue is in them');
  assert.deepEqual((await call('GET', W('OLD'))).body.statuses.map((s) => s.name), ['To Do', 'In Progress', 'In Review', 'Done'], "other projects' columns never changed");
});
