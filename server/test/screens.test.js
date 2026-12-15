// Field screens (fields.js): per issue type, a field is optional, required or only on the issue (not on Create).
// Required fields are enforced by the server on create and can't be emptied later; createmeta follows the screens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { saveFieldConfig } = await import('../src/fields.js');

let server, base;
const T = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const create = (fields) => call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SCR' }, summary: 'Thing', ...fields } });
let CF;

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['max', 'member']]) {
    const id = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(id);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'SCR', name: 'Screens', access: 'open' });
  CF = (await call('POST', '/rest/api/2/project/SCR/customfield', { name: 'Steps to reproduce', type: 'paragraph', types: ['Bug'] })).body.key;
});
after(() => server.close());

test('every field gets a mode per issue type; off where the type does not use it', async () => {
  const m = (await call('GET', '/rest/api/2/project/SCR/fieldconfig')).body;
  assert.equal(m.screens.description.Bug, 'optional');
  assert.equal(m.screens.severity.Task, 'off', 'severity is for bugs');
  assert.equal(m.screens[CF].Bug, 'optional');
  assert.equal(m.screens[CF].Story, 'off');
  assert.deepEqual(m.alwaysOn.map((f) => f.id), ['description', 'assignee']);
});

test('only project admins change screens; modes are checked', async () => {
  assert.equal((await call('PUT', '/rest/api/2/project/SCR/fieldconfig', { screens: { severity: { Bug: 'required' } } }, 'max')).status, 403);
  assert.equal((await call('PUT', '/rest/api/2/project/SCR/fieldconfig', { screens: { severity: { Bug: 'sometimes' } } })).status, 400);
  assert.equal((await call('PUT', '/rest/api/2/project/SCR/fieldconfig', { screens: { resolution: { Bug: 'required' } } })).status, 400, 'resolution cannot be required');
  assert.equal((await call('PUT', '/rest/api/2/project/SCR/fieldconfig', { screens: { nope: { Bug: 'optional' } } })).status, 400);
  const r = await call('PUT', '/rest/api/2/project/SCR/fieldconfig', {
    screens: { severity: { Bug: 'required' }, description: { Bug: 'required' }, [CF]: { Bug: 'required' }, fixVersions: { Bug: 'view', Task: 'view' }, assignee: { Task: 'required' } },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.screens.severity.Bug, r.body.screens.fixVersions.Task, r.body.screens.description.Task], ['required', 'view', 'optional']);
});

test('creating: required fields must be filled, with Jira-style errors per field', async () => {
  let r = await create({ issuetype: { name: 'Bug' } });
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.body.errors).sort(), ['customfield_20001', 'description', 'severity'].sort());
  assert.match(r.body.errorMessages[0], /required for a bug in SCR/);
  r = await create({ issuetype: { name: 'Bug' }, description: 'Crashes', severity: 'Major', [CF]: '1. Open 2. Tap' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const bug = r.body.key;
  // the v3 API too (ADF description, severity custom field)
  r = await call('POST', '/rest/api/3/issue', { fields: { project: { key: 'SCR' }, summary: 'v3', issuetype: { name: 'Bug' } } });
  assert.equal(r.status, 400);
  // tasks need an assignee; stories need nothing
  assert.equal((await create({ issuetype: { name: 'Task' } })).status, 400);
  assert.equal((await create({ issuetype: { name: 'Task' }, assignee: { accountId: '1' } })).status, 201);
  assert.equal((await create({ issuetype: { name: 'Story' } })).status, 201);
  // a required field can't be emptied later; other changes go through
  assert.equal((await call('PUT', `/rest/api/2/issue/${bug}`, { fields: { description: '' } })).status, 400);
  assert.equal((await call('PUT', `/rest/api/2/issue/${bug}`, { fields: { [CF]: null } })).status, 400);
  assert.equal((await call('PUT', `/rest/api/2/issue/${bug}`, { fields: { summary: 'Crashes on start' } })).status, 200);
});

test('createmeta follows the Create screen: view-only fields are left out, required ones say so', async () => {
  const bug = (await call('GET', '/rest/api/3/issue/createmeta/SCR/issuetypes/4')).body.fields; // Bug
  const byId = Object.fromEntries(bug.map((f) => [f.fieldId, f]));
  assert.equal(byId.description.required, true);
  assert.equal(byId[CF].required, true);
  assert.ok(!byId.fixVersions, 'fix versions are set later, on the issue');
});

test('the old "required" box still counts as the default; imports are not held back', async () => {
  const p = db.prepare("SELECT * FROM projects WHERE key = 'SCR'").get();
  saveFieldConfig(p, [{ id: 'labels', on: true, types: null, required: true }]);
  assert.equal((await call('GET', '/rest/api/2/project/SCR/fieldconfig')).body.screens.labels.Story, 'required');
  assert.equal((await create({ issuetype: { name: 'Story' } })).status, 400);
  // no one asking (seeding, imports): no screen checks
  const { createIssue } = await import('../src/issues.js');
  assert.ok(createIssue({ project: 'SCR', issuetype: 'Story', summary: 'Imported' }, null).key);
});

test('the issue screen: read-only and hidden fields, changed only by a transition\'s form or a project admin', async () => {
  // Max (a member) and Ada (admin); fix versions read-only for tasks, environment hidden for bugs
  assert.equal((await call('PUT', '/rest/api/2/project/SCR/fieldconfig', { editScreens: { fixVersions: { Task: 'readonly' } } }, 'max')).status, 403);
  assert.equal((await call('PUT', '/rest/api/2/project/SCR/fieldconfig', { editScreens: { fixVersions: { Task: 'sometimes' } } })).status, 400);
  const r = await call('PUT', '/rest/api/2/project/SCR/fieldconfig', { editScreens: { fixVersions: { Task: 'readonly' }, environment: { Bug: 'hidden' } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.editScreens.fixVersions.Task, r.body.editScreens.fixVersions.Story, r.body.editScreens.environment.Bug, r.body.editScreens.severity.Task], ['readonly', 'editable', 'hidden', 'off']);
  const ver = (await call('POST', '/rest/api/2/version', { project: 'SCR', name: '9.9' })).body;
  // Create may still set them
  const created = await create({ issuetype: { name: 'Task' }, assignee: { accountId: '1' }, labels: ['x'], fixVersions: [{ id: ver.id }] }); // labels: required since the test above
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const key = created.body.key;
  let up = await call('PUT', `/rest/api/2/issue/${key}`, { fields: { fixVersions: [] } }, 'max');
  assert.equal(up.status, 403);
  assert.match(up.body.errorMessages[0], /read-only/);
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { summary: 'Still editable' } }, 'max')).status, 200, 'other fields are fine');
  assert.equal((await call('PUT', `/rest/api/2/issue/${key}`, { fields: { fixVersions: [] } })).status, 200, 'project admins can');
  // a transition whose form asks for it may set it
  const S = Object.fromEntries((await call('GET', '/rest/api/2/status')).body.map((s) => [s.name, s.id]));
  await call('PUT', '/rest/trackr/1.0/project/SCR/workflow', { issueType: 'Task', statuses: [{ id: S['To Do'] }, { id: S.Done }],
    transitions: [{ from: null, to: S.Done, name: 'Ship', rules: { screen: ['fixVersions'] } }, { from: null, to: S['To Do'], name: 'Reopen' }] });
  up = await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S.Done }, fields: { fixVersions: [{ id: ver.id }] } }, 'max');
  assert.equal(up.status, 204, JSON.stringify(up.body));
  assert.equal((await call('GET', `/rest/api/2/issue/${key}`)).body.fields.fixVersions[0].name, '9.9');
  up = await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: S['To Do'] }, fields: { fixVersions: [] } }, 'max');
  assert.equal(up.status, 403, 'not on that transition\'s form');
});
