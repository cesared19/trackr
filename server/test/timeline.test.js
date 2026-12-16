// The timeline (timeline.js): epics and their issues with dates, spans taken from children, dependencies (late ones
// flagged), sprints, hidden issues left out, and who may reschedule.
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
const make = async (name, fields) => { K[name] = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'TL' }, summary: name, issuetype: { name: 'Task' }, ...fields } })).body.key; return K[name]; };
const timeline = (who = 'ada', q = '') => call('GET', `/rest/trackr/1.0/project/TL/timeline${q}`, null, who);

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['vic', 'member'], ['out', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'TL', name: 'Timeline', access: 'private' });
  await call('PUT', `/rest/trackr/1.0/project/TL/access/members/${ID.vic}`, { role: 'viewer' });
  await make('Checkout', { issuetype: { name: 'Epic' }, startDate: '2027-01-04', duedate: '2027-02-26' });
  await make('Search', { issuetype: { name: 'Epic' } }); // no dates: takes its children's span
  await make('Empty', { issuetype: { name: 'Epic' } });
  await make('Pay', { parent: { key: K.Checkout }, startDate: '2027-01-04', duedate: '2027-01-20' });
  await make('Receipt', { parent: { key: K.Checkout }, startDate: '2027-01-15', duedate: '2027-02-05' });
  await make('Index', { parent: { key: K.Search }, startDate: '2027-02-01', duedate: '2027-02-10' });
  await make('Query', { parent: { key: K.Search }, duedate: '2027-03-01' });
  await make('Loose', { startDate: '2027-01-10', duedate: '2027-01-12' }); // scheduled, in no epic
  await make('Unplanned', {}); // no epic, no dates: not on the timeline
  await call('POST', '/rest/api/2/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: K.Pay }, outwardIssue: { key: K.Index } }); // in order
  await call('POST', '/rest/api/2/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: K.Receipt }, outwardIssue: { key: K.Pay } }); // Receipt ends after Pay starts: late
});
after(() => server.close());

test('epics with their issues, spans from children, scheduled loose work', async () => {
  const { status, body } = await timeline();
  assert.equal(status, 200);
  const [checkout, search, empty] = body.epics;
  assert.deepEqual([checkout.key, search.key, empty.key], [K.Checkout, K.Search, K.Empty]);
  assert.deepEqual([checkout.start, checkout.due, checkout.derived], ['2027-01-04', '2027-02-26', undefined]);
  assert.deepEqual(checkout.children.map((c) => c.summary), ['Pay', 'Receipt']);
  assert.deepEqual(checkout.progress, { todo: 2, inprogress: 0, done: 0 });
  assert.deepEqual([search.start, search.due, search.derived], ['2027-02-01', '2027-03-01', true]);
  assert.equal(empty.start, null);
  assert.deepEqual(body.other.map((o) => o.summary), ['Loose']);
  assert.ok(body.canSchedule && body.canCreate);
});

test('dependencies between issues on the timeline; late ones flagged', async () => {
  const { body } = await timeline();
  const dep = (a, b) => body.dependencies.find((d) => d.from === K[a] && d.to === K[b]);
  assert.equal(dep('Pay', 'Index').late, false);
  assert.equal(dep('Receipt', 'Pay').late, true);
});

test('moving a bar is an ordinary edit: dates change, history kept, viewers may not', async () => {
  assert.equal((await call('PUT', `/rest/api/2/issue/${K.Pay}`, { fields: { startDate: '2027-01-25', duedate: '2027-02-08' } }, 'vic')).status, 403);
  assert.equal((await timeline('vic')).body.canSchedule, false);
  assert.equal((await call('PUT', `/rest/api/2/issue/${K.Receipt}`, { fields: { startDate: '2027-01-02', duedate: '2027-01-03' } })).status < 300, true);
  const { body } = await timeline();
  assert.equal(body.dependencies.find((d) => d.from === K.Receipt).late, false);
  const history = (await call('GET', `/rest/api/2/issue/${K.Receipt}/changelog`)).body;
  assert.ok(JSON.stringify(history).includes('2027-01-02'));
});

test('done work can be hidden; people outside the project get nothing', async () => {
  const done = (await call('GET', `/rest/api/2/issue/${K.Pay}/transitions`)).body.transitions.find((t) => t.to.statusCategory.key === 'done');
  assert.equal((await call('POST', `/rest/api/2/issue/${K.Pay}/transitions`, { transition: { id: done.id } })).status, 204);
  const all = (await timeline()).body.epics[0];
  assert.deepEqual(all.progress, { todo: 1, inprogress: 0, done: 1 });
  const open = (await timeline('ada', '?done=false')).body.epics[0];
  assert.deepEqual(open.children.map((c) => c.summary), ['Receipt']);
  assert.equal((await timeline('out')).status, 404);
});
