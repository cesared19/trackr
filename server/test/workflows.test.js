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

test('an issue type can have a workflow of its own; others keep the project\'s', async () => {
  await call('POST', '/rest/api/2/project', { key: 'TY', name: 'Typed', access: 'open' });
  const bugFlow = {
    issueType: 'Bug',
    statuses: [{ name: 'Triage', category: 'todo' }, { id: S['In Progress'] }, { name: 'Verified', category: 'done' }],
    transitions: [{ from: 'Triage', to: S['In Progress'], name: 'Accept' }, { from: S['In Progress'], to: 'Verified', name: 'Verify' }],
  };
  const r = await call('PUT', W('TY'), bugFlow);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.issueType, r.body.custom, r.body.statuses.map((s) => s.name)], ['Bug', true, ['Triage', 'In Progress', 'Verified']]);
  const bug = await newIssue('TY', { issuetype: { name: 'Bug' } });
  const task = await newIssue('TY');
  assert.deepEqual([await statusOf(bug), await statusOf(task)], ['Triage', 'To Do'], 'each starts in its own first status');
  assert.deepEqual((await call('GET', `/rest/api/2/issue/${bug}/transitions`)).body.transitions.map((t) => t.name), ['Accept']);
  assert.equal((await call('PUT', `/rest/api/2/issue/${bug}`, { fields: { status: { name: 'Done' } } })).status, 400, 'Done is not in the bug workflow');
  assert.equal((await call('PUT', `/rest/api/2/issue/${task}`, { fields: { status: { name: 'Done' } } })).status, 200, 'tasks still go anywhere');
  // the board shows every workflow's statuses; Jira's statuses endpoint answers per type
  const cols = (await call('GET', '/rest/agile/1.0/board/TY/configuration')).body.columnConfig.columns.map((c) => c.name);
  assert.ok(cols.includes('Triage') && cols.includes('To Do'));
  const per = Object.fromEntries((await call('GET', '/rest/api/2/project/TY/statuses')).body.map((t) => [t.name, t.statuses.map((s) => s.name)]));
  assert.deepEqual(per.Bug, ['Triage', 'In Progress', 'Verified']);
  assert.ok(per.Task.includes('In Review'));
  // the type goes back to the project's workflow; its issues in statuses that one lacks must move
  let reset = await call('DELETE', `${W('TY')}?issueType=Bug`);
  assert.equal(reset.status, 409);
  reset = await call('DELETE', `${W('TY')}?issueType=Bug&moves=${encodeURIComponent(JSON.stringify({ [(await call('GET', `/rest/api/2/issue/${bug}`)).body.fields.status.id]: S['To Do'] }))}`);
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal(await statusOf(bug), 'To Do');
});

test('transition rules: who may, sub-tasks done, required fields and comment, a form, and assigning', async () => {
  await call('POST', '/rest/api/2/project', { key: 'RU', name: 'Rules', access: 'open' });
  const body = {
    statuses: [{ id: S['To Do'] }, { id: S['In Progress'] }, { id: S.Done }],
    transitions: [
      { from: S['To Do'], to: S['In Progress'], name: 'Start work', rules: { assign: 'me' } },
      { from: S['In Progress'], to: S.Done, name: 'Resolve', rules: { conditions: { assignee: true, subtasksDone: true }, validators: { fields: ['fixVersions'], comment: true }, screen: ['resolution'] } },
      { from: null, to: S['To Do'], name: 'Reopen', rules: { conditions: { role: 'admin' } } },
    ],
  };
  assert.equal((await call('PUT', W('RU'), { ...body, transitions: [{ ...body.transitions[0], rules: { screen: ['nope'] } }] })).status, 400, 'unknown field');
  assert.equal((await call('PUT', W('RU'), body)).status, 200);
  const ver = (await call('POST', '/rest/api/2/version', { project: 'RU', name: '1.0' })).body;
  const key = await newIssue('RU');
  // Start work assigns it to whoever starts it
  assert.equal((await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { name: 'Start work' } }, 'mel')).status, 204);
  assert.equal((await call('GET', `/rest/api/2/issue/${key}`)).body.fields.assignee?.displayName, 'mel');
  // Ada isn't the assignee: Resolve isn't offered to her, and is refused
  assert.ok(!(await call('GET', `/rest/api/2/issue/${key}/transitions`)).body.transitions.some((t) => t.name === 'Resolve'));
  assert.equal((await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S.Done } })).status, 403);
  // Mel sees it with its form
  const resolve = (await call('GET', `/rest/api/2/issue/${key}/transitions`, null, 'mel')).body.transitions.find((t) => t.name === 'Resolve');
  assert.deepEqual([resolve.hasScreen, Object.keys(resolve.fields).sort()], [true, ['comment', 'fixVersions', 'resolution']]);
  assert.equal(resolve.fields.fixVersions.required, true);
  // an open sub-task holds it back
  const sub = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'RU' }, summary: 'Part', issuetype: { name: 'Subtask' }, parent: { key } } })).body.key;
  let r = await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S.Done } }, 'mel');
  assert.equal(r.status, 403);
  assert.match(r.body.errorMessages[0], /sub-task/);
  // sub-tasks here have a simple workflow of their own: straight to done
  assert.equal((await call('PUT', W('RU'), { issueType: 'Subtask', statuses: [{ id: S['To Do'] }, { id: S.Done }], transitions: [{ from: null, to: S.Done, name: 'Finish' }] })).status, 200);
  assert.equal((await call('PUT', `/rest/api/2/issue/${sub}`, { fields: { status: { name: 'Done' } } })).status, 200);
  // missing the required fix version and comment: refused, and nothing changed
  r = await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S.Done } }, 'mel');
  assert.equal(r.status, 400);
  assert.match(r.body.errorMessages[0], /To Resolve, fill in Fix versions, a comment/);
  assert.equal(await statusOf(key), 'In Progress');
  // with them (v3, ADF comment): done, with the comment written
  r = await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: S.Done }, fields: { fixVersions: [{ id: ver.id }] },
    update: { comment: [{ add: { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Shipped in 1.0' }] }] } } }] } }, 'mel');
  assert.equal(r.status, 204, JSON.stringify(r.body));
  assert.equal(await statusOf(key), 'Done');
  assert.equal((await call('GET', `/rest/api/2/issue/${key}/comment`)).body.comments.at(-1).body, 'Shipped in 1.0');
  // Reopen: project admins only (Ada is a Trackr admin; Mel isn't)
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { status: { name: 'To Do' } } }, 'mel')).status, 403);
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { status: { name: 'To Do' } } })).status, 200);
});
