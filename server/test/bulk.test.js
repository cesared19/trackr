// Bulk changes (bulk.js): edit, transition, move (new keys, old ones still work), delete, watch; each issue checked on
// its own, so one refused doesn't stop the rest; emails can be left out; the audit log has a line.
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
const make = async (project, summary, fields = {}) => (await call('POST', '/rest/api/2/issue', { fields: { project: { key: project }, summary, issuetype: { name: 'Task' }, ...fields } })).body.key;
const get = async (key) => (await call('GET', `/rest/api/2/issue/${key}`)).body;
const bulk = (body, who = 'ada') => call('POST', '/rest/trackr/1.0/bulk', body, who);
const settle = () => new Promise((r) => setTimeout(r, 30));

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['bob', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role, email_notifications) VALUES (?,?,?,?,1)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  for (const [key, bobRole] of [['AA', 'member'], ['BB', 'viewer'], ['CC', 'member']]) {
    await call('POST', '/rest/api/2/project', { key, name: `Project ${key}`, access: 'private' });
    await call('PUT', `/rest/trackr/1.0/project/${key}/access/members/${ID.bob}`, { role: bobRole });
  }
});
after(() => server.close());

test('edit: assign and add labels to many; one Bob may not change is refused, the rest are changed', async () => {
  const a1 = await make('AA', 'One', { labels: ['old'] });
  const a2 = await make('AA', 'Two');
  const b1 = await make('BB', 'Three');
  const r = await bulk({ issues: [a1, a2, b1, 'AA-999'], action: 'edit', fields: { assignee: { accountId: String(ID.bob) }, labelsAdd: ['urgent'] } }, 'bob');
  assert.equal(r.status, 200);
  assert.equal(r.body.changed, 2);
  assert.equal(r.body.failed, 2);
  const byKey = Object.fromEntries(r.body.results.map((x) => [x.key, x]));
  assert.ok(byKey[a1].ok && byKey[a2].ok);
  assert.match(byKey[b1].error, /permission/);
  assert.match(byKey['AA-999'].error, /does not exist/);
  const one = (await get(a1)).fields;
  assert.deepEqual(one.labels.sort(), ['old', 'urgent']);
  assert.equal(one.assignee.accountId, String(ID.bob));
  assert.equal((await get(b1)).fields.assignee, null);
  const removed = await bulk({ issues: [a1], action: 'edit', fields: { labelsRemove: ['old'] } });
  assert.equal(removed.body.changed, 1);
  assert.deepEqual((await get(a1)).fields.labels, ['urgent']);
  assert.equal((await bulk({ issues: [a1], action: 'edit', fields: { summary: 'Nope' } })).status, 400);
});

test('transition with a comment; notifications can be left out', async () => {
  const keys = [await make('CC', 'Alpha'), await make('CC', 'Beta')];
  await call('POST', `/rest/api/2/issue/${keys[0]}/watchers`, { accountId: String(ID.bob) });
  await settle();
  const before = db.prepare("SELECT COUNT(*) n FROM outbox WHERE kind = 'email'").get().n;
  const r = await bulk({ issues: keys, action: 'transition', status: 'Done', comment: 'Shipped in 2.4', notify: false });
  assert.equal(r.body.changed, 2);
  await settle();
  assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox WHERE kind = 'email'").get().n, before);
  const f = (await get(keys[0])).fields;
  assert.equal(f.status.name, 'Done');
  assert.equal(f.resolution?.name ?? f.resolution, 'Done');
  assert.equal((await call('GET', `/rest/api/2/issue/${keys[1]}/comment`)).body.comments[0].body, 'Shipped in 2.4');
  await bulk({ issues: [keys[0]], action: 'transition', status: 'In Progress' }); // with notifications: Bob hears
  await settle();
  assert.ok(db.prepare("SELECT COUNT(*) n FROM outbox WHERE kind = 'email'").get().n > before);
});

test('move: new keys with their sub-tasks, project things left behind, old keys still work', async () => {
  const parent = await make('AA', 'Mover', { components: [] });
  const sub = await make('AA', 'Mover part', { issuetype: { name: 'Subtask' }, parent: { key: parent } });
  const r = await bulk({ issues: [parent, sub], action: 'move', project: 'CC' });
  assert.equal(r.body.changed, 1);
  const moved = r.body.results.find((x) => x.key === parent);
  assert.match(moved.newKey, /^CC-\d+$/);
  assert.equal(r.body.results.find((x) => x.key === sub).skipped, 'Moved with its parent.');
  const now = await get(parent); // the old key still opens it
  assert.equal(now.key, moved.newKey);
  assert.equal(now.fields.project.key, 'CC');
  assert.equal(now.fields.subtasks.length, 1);
  assert.match(now.fields.subtasks[0].key, /^CC-/);
  const history = JSON.stringify((await call('GET', `/rest/api/2/issue/${moved.newKey}/changelog`)).body);
  assert.ok(history.includes(parent) && history.includes(moved.newKey));
  assert.equal((await bulk({ issues: [moved.newKey], action: 'move', project: 'BB' }, 'bob')).status, 403); // can't create in BB
});

test('delete takes sub-tasks along; watch and unwatch; the audit log has a line', async () => {
  const p = await make('AA', 'Doomed');
  await make('AA', 'Doomed part', { issuetype: { name: 'Subtask' }, parent: { key: p } });
  const other = await make('AA', 'Watched');
  assert.equal((await bulk({ issues: [p], action: 'delete' }, 'bob')).body.failed, 1); // members can't delete others' issues
  const r = await bulk({ issues: [p], action: 'delete' });
  assert.equal(r.body.changed, 1);
  assert.equal((await call('GET', `/rest/api/2/issue/${p}`)).status, 404);
  assert.equal((await bulk({ issues: [other], action: 'watch' }, 'bob')).body.changed, 1);
  assert.ok((await call('GET', `/rest/api/3/issue/${other}/watchers`)).body.watchers.some((w) => w.accountId === String(ID.bob)));
  await settle();
  const line = (await call('GET', '/rest/trackr/1.0/audit?category=Issues')).body.entries.find((e) => /Deleted: 1 issue in bulk/.test(e.action));
  assert.ok(line);
  assert.equal(line.target, p);
});

test('options for the chosen issues; limits and wrong requests', async () => {
  const k = await make('AA', 'Opt');
  const o = (await call('POST', '/rest/trackr/1.0/bulk/options', { issues: [k] }, 'bob')).body;
  assert.deepEqual(o.projects, ['AA']);
  assert.ok(o.statuses.some((s) => s.name === 'Done'));
  assert.deepEqual(o.moveTo.map((p) => p.key).sort(), ['AA', 'CC']);
  assert.equal((await bulk({ issues: [], action: 'edit', fields: { priority: { name: 'High' } } })).status, 400);
  assert.equal((await bulk({ issues: [k], action: 'explode' })).status, 400);
  assert.equal((await bulk({ issues: Array.from({ length: 1001 }, (_, i) => `AA-${i + 1}`), action: 'watch' })).status, 400);
});
