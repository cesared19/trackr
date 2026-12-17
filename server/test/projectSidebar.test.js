// The project sidebar (projectSidebar.js) and the project's own filters and dashboards: features and shortcuts set
// by project admins, each person's order and hidden items, filters and dashboards that belong to a project, and
// the tool links' answers when Whiteboards and Tests aren't running.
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
const S = (key = 'SB') => `/rest/trackr/1.0/project/${key}/sidebar`;

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['mem', 'member'], ['out', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'SB', name: 'Sidebar', access: 'private', projectTypeKey: 'scrum' });
  await call('POST', '/rest/api/2/project', { key: 'KB', name: 'Kanban one', access: 'private', projectTypeKey: 'kanban' });
  for (const k of ['SB', 'KB']) await call('PUT', `/rest/trackr/1.0/project/${k}/access/members/${ID.mem}`, { role: 'member' });
});
after(() => server.close());

test('the sidebar lists Jira\'s items and Trackr\'s tools; Backlog only in Scrum projects', async () => {
  const r = await call('GET', S(), null, 'mem');
  assert.equal(r.status, 200);
  const ids = r.body.items.map((i) => i.id);
  for (const id of ['summary', 'timeline', 'backlog', 'board', 'calendar', 'list', 'reports', 'releases', 'components', 'filters', 'dashboards', 'docs', 'whiteboards', 'tests']) assert.ok(ids.includes(id), id);
  assert.ok(!(await call('GET', S('KB'), null, 'mem')).body.items.some((i) => i.id === 'backlog'));
  assert.equal(r.body.canEdit, false);
  assert.deepEqual(r.body.project, { hidden: [], shortcuts: [] });
  assert.equal((await call('GET', S(), null, 'out')).status, 404);
});

test('project admins hide features and add shortcuts; only safe addresses', async () => {
  assert.equal((await call('PUT', S(), { hidden: ['calendar'] }, 'mem')).status, 403);
  assert.equal((await call('PUT', S(), { shortcuts: [{ name: 'Bad', url: 'javascript:alert(1)' }] })).status, 400);
  assert.equal((await call('PUT', S(), { shortcuts: [{ name: '', url: 'https://x.io' }] })).status, 400);
  const r = await call('PUT', S(), { hidden: ['calendar', 'nonsense'], shortcuts: [{ name: 'Repository', url: 'https://git.example.com/sb' }, { name: 'Runbook', url: '/wiki/spaces/ENG/overview' }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.hidden, ['calendar']);
  assert.deepEqual(r.body.shortcuts.map((s) => s.name), ['Repository', 'Runbook']);
  assert.ok(r.body.shortcuts.every((s) => s.id));
  assert.deepEqual((await call('GET', S(), null, 'mem')).body.project.hidden, ['calendar']);
  const log = (await call('GET', '/rest/trackr/1.0/audit?project=SB')).body.entries.find((e) => e.action === 'Changed the project sidebar');
  assert.match(log.details, /hidden: calendar; shortcuts: Repository, Runbook/);
});

test('each person orders and hides items for themselves', async () => {
  const r = await call('PUT', '/rest/trackr/1.0/myself/sidebar', { order: ['board', 'list', 'summary', 'bogus'], hidden: ['insights', 'shortcut:abc'] }, 'mem');
  assert.deepEqual(r.body, { order: ['board', 'list', 'summary'], hidden: ['insights', 'shortcut:abc'], collapsed: [], expanded: [], starOrder: [] });
  assert.deepEqual((await call('GET', S(), null, 'mem')).body.personal.order, ['board', 'list', 'summary']);
  assert.deepEqual((await call('GET', S(), null, 'ada')).body.personal, { order: [], hidden: [], collapsed: [], expanded: [], starOrder: [] }); // only theirs
  // folding a group keeps the rest as it was
  const f = await call('PUT', '/rest/trackr/1.0/myself/sidebar', { collapsed: ['shortcuts', 'starred', 'nope'], expanded: ['filters', 'board'], starOrder: ['dashboard:4', 'filter:2', 'issue:1', 'page:<x>'] }, 'mem');
  assert.deepEqual(f.body, { order: ['board', 'list', 'summary'], hidden: ['insights', 'shortcut:abc'], collapsed: ['shortcuts', 'starred'], expanded: ['filters'], starOrder: ['dashboard:4', 'filter:2'] });
});

test('filters belong to a project when saved there, or when their JQL starts with the project', async () => {
  const saved = await call('POST', '/rest/api/2/filter', { name: 'Open bugs', jql: 'type = Bug AND resolution = Unresolved', project: 'SB', sharePermissions: [{ type: 'project', project: { key: 'SB' } }] }, 'mem');
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.project, { key: 'SB', name: 'Sidebar' });
  await call('POST', '/rest/api/2/filter', { name: 'Old style', jql: 'project = SB ORDER BY created DESC' }, 'mem');
  await call('POST', '/rest/api/2/filter', { name: 'Other', jql: 'project = KB' }, 'mem');
  await call('POST', '/rest/api/2/filter', { name: 'SBX lookalike', jql: 'project = SBX' }, 'mem');
  const names = (await call('GET', '/rest/api/2/filter?projectKey=SB', null, 'mem')).body.map((f) => f.name).sort();
  assert.deepEqual(names, ['Old style', 'Open bugs']);
  assert.equal((await call('GET', '/rest/api/2/filter?projectKey=SB', null, 'out')).status, 404);
  assert.equal((await call('POST', '/rest/api/2/filter', { name: 'Sneaky', jql: 'type = Bug', project: 'SB' }, 'out')).status, 400);
  const moved = await call('PUT', `/rest/api/2/filter/${saved.body.id}`, { project: null }, 'mem');
  assert.equal(moved.body.project, null);
});

test('project dashboards: visible to the project, editable by its admins, start with the project\'s gadgets', async () => {
  const d = await call('POST', '/rest/api/2/dashboard', { name: 'Team health', projectKey: 'SB' }, 'mem');
  assert.equal(d.status, 201);
  assert.equal(d.body.project.key, 'SB');
  assert.ok(d.body.gadgets.length >= 3 && d.body.gadgets.every((g) => !g.config.jql || g.config.jql.startsWith('project = SB')));
  const list = (await call('GET', '/rest/api/2/dashboard?projectKey=SB', null, 'ada')).body.dashboards;
  assert.deepEqual(list.map((x) => x.name), ['Team health']);
  assert.equal(list[0].editable, true); // Trackr admin
  assert.equal((await call('GET', `/rest/api/2/dashboard/${d.body.id}`, null, 'out')).status, 404);
  // the person's own list (outside projects) doesn't fill with project dashboards
  assert.ok(!(await call('GET', '/rest/api/2/dashboard', null, 'mem')).body.dashboards.some((x) => x.name === 'Team health'));
  // another member sees it but can't change it
  ID.mem2 = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES ('mem2@acme.com','mem2',?, 'member')").run(hashPassword('password1')).lastInsertRowid);
  T.mem2 = createSession(ID.mem2);
  await call('PUT', `/rest/trackr/1.0/project/SB/access/members/${ID.mem2}`, { role: 'member' });
  assert.equal((await call('GET', `/rest/api/2/dashboard/${d.body.id}`, null, 'mem2')).status, 200);
  assert.equal((await call('PUT', `/rest/api/2/dashboard/${d.body.id}`, { name: 'Mine now' }, 'mem2')).status, 403);
});

test('tools: linking needs a project admin, and says so when Whiteboards or Tests aren\'t running', async () => {
  const s = (await call('GET', S(), null, 'mem')).body.tools;
  assert.deepEqual([s.whiteboards.projectId, s.tests.code], [null, null]);
  assert.equal((await call('PUT', '/rest/trackr/1.0/project/SB/tools', { tests: { create: true } }, 'mem')).status, 403);
  const r = await call('PUT', '/rest/trackr/1.0/project/SB/tools', { tests: { create: true } });
  assert.equal(r.status, 409);
  assert.match(r.body.errorMessages.join(' '), /not running/);
  assert.equal((await call('PUT', '/rest/trackr/1.0/project/SB/tools', { whiteboards: null, tests: null })).status, 200);
});

test('starred: projects, filters, dashboards and Docs pages, only what the person can still see', async () => {
  const st = (who) => call('GET', '/rest/trackr/1.0/myself/starred', null, who);
  assert.deepEqual((await st('mem2')).body.items, []);
  assert.equal((await call('PUT', '/rest/trackr/1.0/myself/starred/project/SB', null, 'mem2')).status, 200);
  assert.equal((await call('PUT', '/rest/trackr/1.0/myself/starred/project/KB', null, 'out')).status, 404); // not theirs to see
  assert.equal((await call('PUT', '/rest/trackr/1.0/myself/starred/issue/1', null, 'mem2')).status, 404);
  const dash = (await call('GET', '/rest/api/2/dashboard?projectKey=SB', null, 'mem2')).body.dashboards[0];
  assert.equal(dash.isFavourite, false);
  await call('PUT', `/rest/trackr/1.0/myself/starred/dashboard/${dash.id}`, null, 'mem2');
  assert.equal((await call('GET', `/rest/api/2/dashboard/${dash.id}`, null, 'mem2')).body.isFavourite, true);
  const filter = (await call('POST', '/rest/api/2/filter', { name: 'Shared bugs', jql: 'project = SB AND type = Bug', project: 'SB', sharePermissions: [{ type: 'project', project: { key: 'SB' } }], favourite: false }, 'mem')).body;
  await call('PUT', `/rest/trackr/1.0/myself/starred/filter/${filter.id}`, null, 'mem2');
  assert.equal((await call('GET', `/rest/api/2/filter/${filter.id}`, null, 'mem2')).body.favourite, true); // the same star as Jira's API
  const items = (await st('mem2')).body.items;
  assert.deepEqual(items.map((i) => [i.kind, i.name, i.url]), [
    ['project', 'Sidebar', '/projects/SB'],
    ['filter', 'Shared bugs', `/projects/SB/issues?filter=${filter.id}`],
    ['dashboard', 'Team health', `/projects/SB/dashboards/${dash.id}`],
  ]);
  // losing access to the project takes them out of the list
  await call('DELETE', `/rest/trackr/1.0/project/SB/access/members/${ID.mem2}`);
  assert.deepEqual((await st('mem2')).body.items, []);
  await call('PUT', `/rest/trackr/1.0/project/SB/access/members/${ID.mem2}`, { role: 'member' });
  const un = await call('DELETE', '/rest/trackr/1.0/myself/starred/project/SB', null, 'mem2');
  assert.deepEqual(un.body.items.map((i) => i.kind), ['filter', 'dashboard']);
});

test('connecting the whiteboards to the project\'s issues, Docs and Tests: project admins only, once it has whiteboards', async () => {
  const C = '/rest/trackr/1.0/project/SB/tools/connect';
  assert.equal((await call('POST', C, null, 'mem')).status, 403);
  const r = await call('POST', C, null, 'ada');
  assert.equal(r.status, 400);
  assert.match(r.body.errorMessages?.[0] ?? r.body.message ?? '', /whiteboards first/);
  // nothing connected yet, as the sidebar's answer says
  assert.equal((await call('GET', S(), null, 'ada')).body.tools.connected, null);
  // giving the project a Docs space doesn't fail when it has no whiteboards to connect
  const sp = await call('POST', '/rest/docs/1.0/spaces', { key: 'SBD', name: 'Sidebar docs', projectKey: 'SB' }, 'ada');
  assert.equal(sp.status, 201);
});
