// Flow reports (flowReports.js): cumulative flow per day and the control chart's cycle and lead times, rebuilt from
// status history; epics and hidden issues left out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { cumulativeFlow, controlChart } = await import('../src/flowReports.js');

let server, base;
const T = {}, ID = {}, K = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const NOW = Date.parse('2027-03-10T12:00:00Z');
const at = (day, hour = 10) => `2027-03-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const S = {};
// an issue's history, written straight into the database: created on a day, then [day, status] moves
function history(key, created, moves) {
  const i = db.prepare('SELECT * FROM issues WHERE key = ?').get(key);
  db.prepare('DELETE FROM changelog WHERE issue_id = ?').run(i.id);
  let cur = S['To Do'];
  for (const [day, name] of moves) {
    const to = S[name];
    db.prepare("INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, from_id, to_id, created_at) VALUES (?, ?, 'status', ?, ?, ?, ?, ?)")
      .run(i.id, ID.ada, cur.name, to.name, String(cur.id), String(to.id), at(day));
    cur = to;
  }
  const done = cur.category === 'done';
  const last = moves.at(-1);
  db.prepare('UPDATE issues SET created_at = ?, status_id = ?, resolved_at = ?, resolution = ? WHERE id = ?')
    .run(at(created, 9), cur.id, done ? at(last[0]) : null, done ? 'Done' : null, i.id);
}

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['out', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'FL', name: 'Flow', access: 'private' });
  for (const s of db.prepare('SELECT * FROM statuses').all()) S[s.name] = s;
  for (const name of ['a', 'b', 'c', 'd']) K[name] = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'FL' }, summary: name, issuetype: { name: 'Task' } } })).body.key;
  K.epic = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'FL' }, summary: 'epic', issuetype: { name: 'Epic' } } })).body.key;
  history(K.a, 1, [[3, 'In Progress'], [6, 'Done']]);      // cycle 3 days, lead 5 days + 1h
  history(K.b, 2, [[4, 'In Progress'], [5, 'To Do'], [7, 'In Progress'], [9, 'Done']]); // cycle from first start: 5 days
  history(K.c, 5, []);                                       // still to do
  history(K.d, 8, [[8, 'Done']]);                             // straight to done: cycle = lead
  history(K.epic, 1, [[2, 'In Progress']]);                  // left out
});
after(() => server.close());

test('cumulative flow: issues per category at the end of each day', () => {
  const p = db.prepare("SELECT * FROM projects WHERE key = 'FL'").get();
  const r = cumulativeFlow({ id: ID.ada, role: 'admin', kind: 'person' }, p, { days: 10, now: NOW });
  assert.equal(r.days.length, 10);
  assert.equal(r.days[0], '2027-03-01');
  assert.equal(r.days.at(-1), '2027-03-10');
  const day = (d) => { const i = r.days.indexOf(`2027-03-${String(d).padStart(2, '0')}`); return [r.series.todo[i], r.series.inprogress[i], r.series.done[i]]; };
  assert.deepEqual(day(1), [1, 0, 0]);  // a created
  assert.deepEqual(day(3), [1, 1, 0]);  // b created, a started
  assert.deepEqual(day(4), [0, 2, 0]);
  assert.deepEqual(day(5), [2, 1, 0]);  // b back to do, c created
  assert.deepEqual(day(6), [2, 0, 1]);
  assert.deepEqual(day(9), [1, 0, 3]);  // b and d done
  assert.deepEqual(day(10), [1, 0, 3]);
  assert.equal(cumulativeFlow({ id: ID.ada, role: 'admin', kind: 'person' }, p, { days: 30, now: NOW }).days[0], '2027-03-01'); // empty days before the first issue left off
});

test('control chart: cycle and lead time with summary numbers; the API checks access', async () => {
  const p = db.prepare("SELECT * FROM projects WHERE key = 'FL'").get();
  const r = controlChart({ id: ID.ada, role: 'admin', kind: 'person' }, p, { days: 30, now: NOW });
  const byKey = Object.fromEntries(r.points.map((x) => [x.key, x]));
  assert.deepEqual(Object.keys(byKey).sort(), [K.a, K.b, K.d].sort());
  assert.equal(byKey[K.a].cycleDays, 3);
  assert.equal(byKey[K.a].leadDays, 5);
  assert.equal(byKey[K.b].cycleDays, 5);
  assert.equal(byKey[K.d].cycleDays, byKey[K.d].leadDays);
  assert.equal(r.cycle.count, 3);
  assert.equal(r.cycle.median, 3);
  assert.ok(r.cycle.p85 >= r.cycle.median);
  assert.equal((await call('GET', '/rest/trackr/1.0/project/FL/reports/control-chart?days=30')).status, 200);
  assert.equal((await call('GET', '/rest/trackr/1.0/project/FL/reports/cumulative-flow', null, 'out')).status, 404);
});
