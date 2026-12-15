// The audit log (audit.js): what gets a line, what never does (secrets, reads, failures), filters, CSV, and who may read it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { pruneAudit } = await import('../src/audit.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${T[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let parsed = text;
  try { parsed = text ? JSON.parse(text) : null; } catch { /* CSV */ }
  return { status: res.status, body: parsed };
};
const settle = () => new Promise((r) => setTimeout(r, 30)); // lines are written as the response finishes
const log = async (q = '', who = 'ada') => { await settle(); return call('GET', `/rest/trackr/1.0/audit${q}`, null, who); };

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['pat', 'member'], ['mem', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'AD', name: 'Audited', access: 'private', projectTypeKey: 'kanban' });
  await call('PUT', `/rest/trackr/1.0/project/AD/access/members/${ID.pat}`, { role: 'admin' });
  await call('POST', '/rest/api/2/project', { key: 'OT', name: 'Other', access: 'open' });
});
after(() => server.close());

test('sign-ins, good and bad, are written down', async () => {
  assert.equal((await call('POST', '/rest/auth/1/session', { email: 'mem@acme.com', password: 'nope' }, null)).status, 401);
  assert.equal((await call('POST', '/rest/auth/1/session', { email: 'mem@acme.com', password: 'password1' }, null)).status, 200);
  const { body } = await log('?category=Sign-in');
  const [ok, bad] = body.entries;
  assert.equal(ok.action, 'Signed in with a password');
  assert.match(ok.actor, /mem <mem@acme\.com>/);
  assert.equal(ok.actorId, String(ID.mem));
  assert.match(bad.action, /Failed to sign in/);
  assert.equal(bad.target, 'mem@acme.com');
  assert.equal(bad.actorId, null);
  assert.ok(ok.ip);
});

test('project changes: creation, access, members, permissions, workflow, automation; reads and failures are not', async () => {
  await call('PUT', '/rest/trackr/1.0/project/AD/access', { access: 'open' });
  await call('PUT', '/rest/trackr/1.0/project/AD/access', { access: 'nonsense' }); // refused: no line
  await call('GET', '/rest/api/2/project/AD'); // a read: no line
  const { body } = await log('?project=AD');
  const actions = body.entries.map((e) => e.action);
  assert.deepEqual(actions, ['Made the project open', 'Gave pat <pat@acme.com> the admin role', 'Created a project']);
  assert.ok(body.entries.every((e) => e.project === 'AD'));
  assert.ok(body.categories.includes('Permissions'));
  assert.match(body.entries[2].details, /projectTypeKey: "kanban"/); // a key that isn't a secret
  const r = await call('POST', '/rest/trackr/1.0/project/AD/automation', { name: 'Hello', trigger: { type: 'created' }, actions: [{ type: 'comment', body: 'hi' }] });
  assert.equal(r.status, 201);
  const auto = (await log('?category=Automation')).body.entries[0];
  assert.equal(auto.action, 'Added an automation rule');
  assert.match(auto.details, /name: "Hello"/);
});

test('a deleted issue keeps its summary in the log', async () => {
  const key = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'AD' }, summary: 'Remember me', issuetype: { name: 'Task' } } })).body.key;
  assert.equal((await call('DELETE', `/rest/api/2/issue/${key}`)).status, 204);
  const e = (await log('?category=Issues')).body.entries[0];
  assert.equal(e.action, 'Deleted an issue');
  assert.equal(e.target, `${key}: Remember me`);
  assert.equal(e.project, 'AD');
});

test('secret values never reach the log', async () => {
  await call('PUT', '/rest/setup/1.0/settings', { siteName: 'Acme', smtpPassword: 'hunter2-secret' });
  const e = (await log('?category=Settings')).body.entries[0];
  assert.equal(e.action, 'Changed server settings');
  assert.match(e.details, /siteName/);
  assert.match(e.details, /smtpPassword \(secret\)/);
  const all = JSON.stringify(db.prepare('SELECT * FROM audit_log').all());
  assert.ok(!all.includes('hunter2'));
  assert.ok(!all.includes('password1'));
});

test('who may read it, filters, CSV, paging and pruning', async () => {
  assert.equal((await log('', 'mem')).status, 403);
  assert.equal((await log('', 'pat')).status, 403);
  assert.equal((await log('?project=OT', 'pat')).status, 404); // not an admin of that one
  const mine = await log('?project=AD', 'pat');
  assert.equal(mine.status, 200);
  assert.ok(mine.body.entries.length >= 3 && mine.body.entries.every((e) => e.project === 'AD'));
  assert.ok((await log('?q=Remember')).body.entries.some((e) => e.category === 'Issues'));
  assert.equal((await log(`?actor=${ID.mem}`)).body.entries.length, 1); // her sign-in
  assert.equal((await log('?from=2999-01-01')).body.entries.length, 0);
  const page = (await log('?limit=2')).body;
  assert.equal(page.entries.length, 2);
  assert.ok(page.more);
  const next = (await log(`?limit=2&before=${page.nextBefore}`)).body.entries;
  assert.ok(Number(next[0].id) < Number(page.entries[1].id));
  const csv = await log('?format=csv');
  assert.match(csv.body, /^When,Who,Address,Category,Action,Target,Project,Details\n/);
  assert.match(csv.body, /"Deleted an issue"/);
  db.prepare("UPDATE audit_log SET at = '2000-01-01T00:00:00.000Z' WHERE category = 'Sign-in'").run();
  pruneAudit();
  assert.equal((await log('?category=Sign-in')).body.entries.length, 0);
});
