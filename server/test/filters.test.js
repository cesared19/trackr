// Saved filters: save, star, edit, share with everyone / a project / a person, and use one in JQL (filter = name).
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
const names = (r) => r.body.map((f) => f.name).sort();

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  for (const [k, role] of [['ada', 'admin'], ['bob', 'member'], ['cy', 'member'], ['dee', 'member']]) {
    ID[k] = add(`${k}@x.io`, k[0].toUpperCase() + k.slice(1), role);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'WEB', name: 'Web' });
  await call('POST', '/rest/api/2/project', { key: 'SEC', name: 'Secret', access: 'private' });
  await call('PUT', `/rest/trackr/1.0/project/SEC/access/members/${ID.cy}`, { role: 'viewer' });
  for (const [s, t] of [['Login bug', 'Bug'], ['Nice page', 'Task'], ['Crash', 'Bug']]) {
    await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'WEB' }, summary: s, issuetype: { name: t } } });
  }
});
after(() => server.close());

test('saving a filter stars it; names are unique per person; the JQL is checked', async () => {
  const r = await call('POST', '/rest/api/2/filter', { name: 'Web bugs', jql: 'project = WEB AND type = Bug', description: 'All bugs' }, 'bob');
  assert.equal(r.status, 201);
  assert.equal(r.body.favourite, true);
  assert.equal(r.body.description, 'All bugs');
  assert.deepEqual(r.body.sharePermissions, []);
  assert.equal(r.body.editable, true);
  assert.equal((await call('POST', '/rest/api/2/filter', { name: 'web BUGS', jql: 'type = Bug' }, 'bob')).body.errors.name, 'You already have a filter with this name.');
  assert.ok((await call('POST', '/rest/api/2/filter', { name: 'Broken', jql: 'nosuchfield = 1' }, 'bob')).body.errors.jql);
  // private until shared
  assert.equal((await call('GET', `/rest/api/2/filter/${r.body.id}`, null, 'cy')).status, 404);
  assert.deepEqual(names(await call('GET', '/rest/api/2/filter/favourite', null, 'bob')), ['Web bugs']);
});

test('star and unstar; starred, mine and search lists', async () => {
  const mine = await call('POST', '/rest/api/2/filter', { name: 'Everything', jql: 'ORDER BY created', favourite: false, shared: true }, 'bob');
  assert.equal(mine.body.favourite, false);
  assert.equal(mine.body.sharePermissions[0].type, 'global');
  // Cy sees it (shared with everyone), stars it, can't edit it
  const seen = await call('PUT', `/rest/api/2/filter/${mine.body.id}/favourite`, null, 'cy');
  assert.equal(seen.body.favourite, true);
  assert.equal(seen.body.editable, false);
  assert.equal(seen.body.favouritedCount, 1);
  assert.deepEqual(names(await call('GET', '/rest/api/2/filter/favourite', null, 'cy')), ['Everything']);
  assert.deepEqual(names(await call('GET', '/rest/api/2/filter/my', null, 'cy')), []);
  assert.deepEqual(names(await call('GET', '/rest/api/2/filter/my?includeFavourites=true', null, 'cy')), ['Everything']);
  assert.equal((await call('PUT', `/rest/api/2/filter/${mine.body.id}`, { name: 'Mine now' }, 'cy')).status, 403);
  assert.equal((await call('DELETE', `/rest/api/2/filter/${mine.body.id}`, null, 'cy')).status, 403);
  assert.equal((await call('DELETE', `/rest/api/2/filter/${mine.body.id}/favourite`, null, 'cy')).body.favourite, false);
  const search = await call('GET', '/rest/api/3/filter/search?filterName=every', null, 'cy');
  assert.deepEqual(search.body.values.map((f) => f.name), ['Everything']);
  assert.equal(search.body.total, 1);
});

test('sharing with a project reaches the people who can see it; with a person, just them', async () => {
  const f = await call('POST', '/rest/api/2/filter', { name: 'Secret review', jql: 'project = WEB' }, 'ada');
  // share with the private project: only its members see the filter
  const up = await call('PUT', `/rest/api/2/filter/${f.body.id}`, { sharePermissions: [{ type: 'project', project: { key: 'SEC' } }] }, 'ada');
  assert.equal(up.status, 200);
  assert.equal(up.body.sharePermissions[0].project.key, 'SEC');
  assert.equal((await call('GET', `/rest/api/2/filter/${f.body.id}`, null, 'cy')).status, 200);
  assert.equal((await call('GET', `/rest/api/2/filter/${f.body.id}`, null, 'dee')).status, 404);
  // you can't share with a project you can't see
  const g = await call('POST', '/rest/api/2/filter', { name: 'Try', jql: 'project = WEB' }, 'dee');
  assert.equal((await call('PUT', `/rest/api/2/filter/${g.body.id}`, { sharePermissions: [{ type: 'project', project: { key: 'SEC' } }] }, 'dee')).status, 400);
  // share with Dee by name, through Jira's one-at-a-time API
  const add = await call('POST', `/rest/api/2/filter/${f.body.id}/permission`, { type: 'user', accountId: String(ID.dee) }, 'ada');
  assert.equal(add.status, 201);
  assert.deepEqual(add.body.map((p) => p.type), ['project', 'user']);
  assert.equal((await call('GET', `/rest/api/2/filter/${f.body.id}`, null, 'dee')).status, 200);
  const perm = add.body.find((p) => p.type === 'user');
  assert.equal((await call('DELETE', `/rest/api/2/filter/${f.body.id}/permission/${perm.id}`, null, 'ada')).status, 204);
  assert.equal((await call('GET', `/rest/api/2/filter/${f.body.id}`, null, 'dee')).status, 404);
  // editing the search and description
  const ed = await call('PUT', `/rest/api/2/filter/${f.body.id}`, { jql: 'project = WEB AND type = Task', description: 'Tasks' }, 'ada');
  assert.equal(ed.body.jql, 'project = WEB AND type = Task');
  assert.equal(ed.body.sharePermissions.length, 1, 'sharing left as it was');
});

test('JQL: filter = name, filter in (ids), and only filters you can see', async () => {
  const bugs = (await call('GET', '/rest/api/2/filter/my', null, 'bob')).body.find((f) => f.name === 'Web bugs');
  const s = await call('GET', `/rest/api/2/search?jql=${encodeURIComponent('filter = "Web bugs" AND summary ~ crash')}`, null, 'bob');
  assert.equal(s.status, 200);
  assert.deepEqual(s.body.issues.map((i) => i.fields.summary), ['Crash']);
  const n = await call('GET', `/rest/api/2/search?jql=${encodeURIComponent(`filter != ${bugs.id}`)}`, null, 'bob');
  assert.deepEqual(n.body.issues.map((i) => i.fields.summary), ['Nice page']);
  const hidden = await call('GET', `/rest/api/2/search?jql=${encodeURIComponent('filter = "Web bugs"')}`, null, 'dee');
  assert.equal(hidden.status, 400);
  assert.match(hidden.body.errorMessages[0], /doesn't exist or isn't shared with you/);
});
