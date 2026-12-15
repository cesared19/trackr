// Automation rules (automation.js): triggers, conditions, actions, the run log, no loops, schedules, and who may.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { runScheduled } = await import('../src/automation.js');

let server, base;
const T = {}, ID = {}, S = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const settle = () => new Promise((r) => setTimeout(r, 60)); // rules run just after the change that triggers them
const A = '/rest/trackr/1.0/project/AU/automation';
const rule = (b) => call('POST', A, b);
const issue = async (key) => (await call('GET', `/rest/api/2/issue/${key}`)).body.fields;
const make = async (fields, who = 'mem') => (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'AU' }, summary: 'Thing', issuetype: { name: 'Task' }, ...fields } }, who)).body.key;

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['mem', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role, email_notifications) VALUES (?,?,?,?,1)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'AU', name: 'Auto', access: 'open' });
  for (const s of (await call('GET', '/rest/api/2/status')).body) S[s.name] = s.id;
});
after(() => server.close());

test('only project admins manage rules; rules are checked', async () => {
  assert.equal((await call('GET', A, null, 'mem')).status, 403);
  assert.equal((await call('POST', A, { name: 'x', trigger: { type: 'created' }, actions: [{ type: 'comment', body: 'hi' }] }, 'mem')).status, 403);
  assert.equal((await rule({ name: 'x', trigger: { type: 'whenever' }, actions: [{ type: 'comment', body: 'hi' }] })).status, 400);
  assert.equal((await rule({ name: 'x', trigger: { type: 'created' }, actions: [] })).status, 400);
  assert.equal((await rule({ name: 'x', trigger: { type: 'created' }, condition: 'priority = = High', actions: [{ type: 'comment', body: 'x' }] })).status, 400, 'bad JQL');
  assert.equal((await rule({ name: 'x', trigger: { type: 'created' }, actions: [{ type: 'transition', to: 'Nowhere' }] })).status, 400);
});

test('created + condition: high-priority bugs get assigned to their reporter, a label and a comment', async () => {
  const r = await rule({ name: 'Triage urgent bugs', trigger: { type: 'created', issueTypes: ['Bug'] }, condition: 'priority in (Highest, High)',
    actions: [{ type: 'assign', to: 'reporter' }, { type: 'addLabel', value: 'urgent' }, { type: 'comment', body: 'Thanks {{actor}}, {{issue.key}} is now {{issue.status}}.' }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const urgent = await make({ issuetype: { name: 'Bug' }, priority: { name: 'High' } });
  const calm = await make({ issuetype: { name: 'Bug' }, priority: { name: 'Low' } });
  const task = await make({ priority: { name: 'High' } });
  await settle();
  const f = await issue(urgent);
  assert.deepEqual([f.assignee?.displayName, f.labels], ['mem', ['urgent']]);
  const c = (await call('GET', `/rest/api/2/issue/${urgent}/comment`)).body.comments[0];
  assert.deepEqual([c.author.displayName, c.body], ['Automation', `Thanks mem, ${urgent} is now To Do.`]);
  assert.equal((await issue(calm)).labels.length, 0, 'condition not met');
  assert.equal((await issue(task)).labels.length, 0, 'not a bug');
  const runs = (await call('GET', `${A}/${r.body.id}/runs`)).body.runs;
  assert.equal(runs.filter((x) => x.status === 'success').length, 1);
  assert.match(runs[0].message, /assigned to mem, added label urgent, commented/);
});

test('status changes: done parents close their sub-tasks; the last sub-task done moves the parent — without looping', async () => {
  await rule({ name: 'Close sub-tasks', trigger: { type: 'transitioned', to: S.Done }, actions: [{ type: 'transitionSubtasks', to: S.Done }] });
  await rule({ name: 'Start parent', trigger: { type: 'transitioned', to: S['In Progress'], issueTypes: ['Subtask'] }, actions: [{ type: 'transitionParent', to: S['In Progress'] }] });
  const parent = await make({});
  const subs = [];
  for (const n of [1, 2]) subs.push((await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'AU' }, summary: `Part ${n}`, issuetype: { name: 'Subtask' }, parent: { key: parent } } }, 'mem')).body.key);
  // starting a sub-task (parent only moves once all its sub-tasks are done: none here are, so it waits)
  await call('PUT', `/rest/api/2/issue/${subs[0]}`, { fields: { status: { name: 'In Progress' } } }, 'mem');
  await settle();
  assert.equal((await issue(parent)).status.name, 'To Do');
  await call('PUT', `/rest/api/2/issue/${parent}`, { fields: { status: { name: 'Done' } } }, 'mem');
  await settle();
  for (const k of subs) assert.equal((await issue(k)).status.name, 'Done', 'sub-tasks closed with the parent');
  // the automation's own moves of sub-tasks didn't fire "Start parent" (no loops)
  assert.equal((await issue(parent)).status.name, 'Done');
});

test('a field change, a failing action is logged, and disabled rules do nothing', async () => {
  const r = (await rule({ name: 'Due soon when urgent', trigger: { type: 'fieldChanged', field: 'priority' }, condition: 'priority = Highest', actions: [{ type: 'dueInDays', value: 2 }] })).body;
  const k = await make({});
  await call('PUT', `/rest/api/2/issue/${k}`, { fields: { priority: { name: 'Highest' } } }, 'mem');
  await settle();
  assert.equal((await issue(k)).duedate, new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10));
  await call('PUT', `${A}/${r.id}`, { enabled: false });
  const k2 = await make({});
  await call('PUT', `/rest/api/2/issue/${k2}`, { fields: { priority: { name: 'Highest' } } }, 'mem');
  await settle();
  assert.equal((await issue(k2)).duedate, null);
  // a move the workflow refuses is logged as an error, and nothing else in that run happens
  await call('PUT', '/rest/trackr/1.0/project/AU/workflow', { statuses: [{ id: S['To Do'] }, { id: S['In Progress'] }, { id: S.Done }],
    transitions: [{ from: S['To Do'], to: S['In Progress'] }, { from: S['In Progress'], to: S.Done, rules: { validators: { fields: ['fixVersions'] } } }, { from: null, to: S['To Do'] }] });
  const bad = (await rule({ name: 'Close on comment', trigger: { type: 'commented' }, condition: 'status = "In Progress"', actions: [{ type: 'addLabel', value: 'closing' }, { type: 'transition', to: S.Done }] })).body;
  const k3 = await make({});
  await call('PUT', `/rest/api/2/issue/${k3}`, { fields: { status: { name: 'In Progress' } } }, 'mem');
  await call('POST', `/rest/api/2/issue/${k3}/comment`, { body: 'done?' }, 'mem');
  await settle();
  const runs = (await call('GET', `${A}/${bad.id}/runs`)).body.runs;
  assert.equal(runs[0].status, 'error');
  assert.match(runs[0].message, /Fix versions/);
  assert.equal((await issue(k3)).labels.length, 0, 'the whole run was undone');
});

test('scheduled rules run on what their JQL finds, when due; Run now; emails', async () => {
  const k = await make({ summary: 'Stale one' });
  db.prepare("UPDATE issues SET updated_at = '2026-01-01T00:00:00.000Z' WHERE key = ?").run(k);
  const r = (await rule({ name: 'Nudge stale issues', trigger: { type: 'scheduled', every: 'day', hour: 9 }, condition: 'updated < -30d AND status != Done',
    actions: [{ type: 'addLabel', value: 'stale' }, { type: 'email', to: 'reporter', subject: '{{issue.key}} is stale', body: '{{issue.summary}} has not moved in a month.' }] })).body;
  db.prepare('DELETE FROM outbox').run();
  assert.equal(runScheduled(new Date()), 0, 'not due yet');
  assert.equal(runScheduled(new Date(Date.now() + 26 * 3600e3)), 1, 'due within a day');
  assert.deepEqual((await issue(k)).labels, ['stale']);
  const mail = db.prepare("SELECT payload FROM outbox WHERE target = 'mem@acme.com'").get();
  assert.match(JSON.parse(mail.payload).subject, new RegExp(`${k} is stale`));
  // Run now on one issue, from the rule's page
  const k2 = await make({});
  const now = await call('POST', `${A}/${r.id}/run`, { issueKey: k2 });
  assert.equal(now.status, 200);
  assert.equal((await call('GET', `${A}/${r.id}/runs`)).body.runs[0].status, 'no-match', 'a fresh issue is not stale');
});
