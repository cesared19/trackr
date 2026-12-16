// Notification settings per project (notificationScheme.js) and the daily digest (notify.js): who gets which emails,
// mentions always, the actor never, the digest gathering and sending once a day.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { runDigest } = await import('../src/notify.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const settle = () => new Promise((r) => setTimeout(r, 40));
let mark = 0;
const mailSince = () => db.prepare("SELECT target, payload FROM outbox WHERE kind = 'email' AND id > ? ORDER BY id").all(mark).map((r) => ({ to: r.target.split('@')[0], ...JSON.parse(r.payload) }));
const reset = () => { mark = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM outbox').get().n; };
const to = () => [...new Set(mailSince().map((m) => m.to))].sort();
const scheme = (events) => call('PUT', '/rest/trackr/1.0/project/NT/notifications', { events });

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['rep', 'member'], ['ass', 'member'], ['lead', 'member'], ['grp', 'member'], ['dig', 'member'], ['out', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role, email_notifications) VALUES (?,?,?,?,1)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'NT', name: 'Notify', access: 'private', leadAccountId: String(ID.lead) });
  db.prepare("UPDATE projects SET lead_id = ? WHERE key = 'NT'").run(ID.lead);
  for (const k of ['rep', 'ass', 'lead', 'dig']) await call('PUT', `/rest/trackr/1.0/project/NT/access/members/${ID[k]}`, { role: 'member' });
  const g = (await call('POST', '/rest/trackr/1.0/groups', { name: 'QA', kind: 'group' })).body;
  ID.qa = g.id;
  await call('PUT', `/rest/trackr/1.0/groups/${g.id}/members/${ID.grp}`);
  await call('PUT', `/rest/trackr/1.0/project/NT/access/groups/${g.id}`, { role: 'viewer' });
});
after(() => server.close());

test('defaults: assignee, reporter and watchers; not the one who made the change', async () => {
  const s = (await call('GET', '/rest/trackr/1.0/project/NT/notifications')).body;
  assert.deepEqual(s.events.find((e) => e.key === 'commented').recipients.map((r) => r.id), ['assignee', 'reporter', 'watchers']);
  assert.equal((await call('GET', '/rest/trackr/1.0/project/NT/notifications', null, 'rep')).status, 403);
  const key = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'NT' }, summary: 'Hello', issuetype: { name: 'Task' }, assignee: { accountId: String(ID.ass) } } }, 'rep')).body.key;
  reset();
  await call('POST', `/rest/api/2/issue/${key}/comment`, { body: 'First!' }, 'rep');
  await settle();
  assert.deepEqual(to(), ['ass']);
  reset();
  await call('POST', `/rest/api/2/issue/${key}/comment`, { body: 'Thanks @grp@acme.com' }, 'ass'); // a mention always notifies
  await settle();
  assert.deepEqual(to(), ['grp', 'rep']);
});

test('a project can send status changes to the lead and a group, and comments to nobody but mentions', async () => {
  assert.equal((await scheme({ status: ['lead', `group:${ID.qa}`], commented: [] })).status, 200);
  assert.equal((await scheme({ status: ['nonsense'] })).status, 400);
  const key = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'NT' }, summary: 'Routed', issuetype: { name: 'Task' }, assignee: { accountId: String(ID.ass) } } }, 'rep')).body.key;
  reset();
  const done = (await call('GET', `/rest/api/2/issue/${key}/transitions`)).body.transitions.find((t) => t.to.name === 'In Progress');
  await call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id: done.id } }, 'ass');
  await settle();
  assert.deepEqual(to(), ['grp', 'lead']);
  reset();
  await call('POST', `/rest/api/2/issue/${key}/comment`, { body: 'quiet' }, 'ass');
  await settle();
  assert.deepEqual(to(), []);
  reset();
  await call('PUT', `/rest/api/2/issue/${key}`, { fields: { priority: { name: 'High' } } }, 'ass'); // "other changes": still the defaults
  await settle();
  assert.deepEqual(to(), ['rep']);
  const audit = (await call('GET', '/rest/trackr/1.0/audit?project=NT')).body.entries.find((e) => e.action === 'Changed the notification settings');
  assert.match(audit.details, /status: lead group:/);
  await call('PUT', '/rest/trackr/1.0/project/NT/notifications', { reset: true });
});

test('everyone in the project, and people who may not see the issue are left out', async () => {
  await scheme({ created: ['members'] });
  reset();
  await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'NT' }, summary: 'For all', issuetype: { name: 'Task' } } }, 'rep');
  await settle();
  assert.deepEqual(to(), ['ass', 'dig', 'grp', 'lead']); // members and the QA group; not rep (made it), not out (not in it)
  await scheme({ created: [`user:${ID.out}`] });
  reset();
  await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'NT' }, summary: 'Private', issuetype: { name: 'Task' } } }, 'rep');
  await settle();
  assert.deepEqual(to(), []); // out can't see the project
  await call('PUT', '/rest/trackr/1.0/project/NT/notifications', { reset: true });
});

test('a daily digest gathers emails and sends one a day', async () => {
  assert.equal((await call('PUT', `/rest/api/2/user/${ID.dig}`, { emailDigest: true }, 'dig')).status, 200);
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'dig')).body.emailDigest, true);
  const a = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'NT' }, summary: 'Digest one', issuetype: { name: 'Task' }, assignee: { accountId: String(ID.dig) } } }, 'rep')).body.key;
  const b = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'NT' }, summary: 'Digest two', issuetype: { name: 'Task' }, assignee: { accountId: String(ID.dig) } } }, 'rep')).body.key;
  reset();
  await call('POST', `/rest/api/2/issue/${a}/comment`, { body: 'one' }, 'rep');
  await call('POST', `/rest/api/2/issue/${a}/comment`, { body: 'two' }, 'rep');
  await call('PUT', `/rest/api/2/issue/${b}`, { fields: { priority: { name: 'Low' } } }, 'rep');
  await settle();
  assert.deepEqual(to(), []); // held for the digest
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notification_digest WHERE user_id = ?').get(ID.dig).n, 5); // created twice (assignee), two comments, a priority change
  const early = new Date(); early.setUTCHours(0, 0, 0, 0);
  assert.equal((await call('PUT', '/rest/setup/1.0/settings', { timezone: 'Atlantic/Reykjavik' })).status, 200); // UTC all year
  assert.equal(runDigest({ at: new Date(early.getTime() + 3600e3) }), 0); // 01:00: before the hour
  assert.equal(runDigest({ at: new Date(early.getTime() + 9 * 3600e3) }), 1);
  const mails = mailSince();
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'dig');
  assert.match(mails[0].subject, /daily digest: 5 updates on 2 issues/);
  assert.ok(mails[0].text.includes(a) && mails[0].text.includes(b));
  assert.equal(runDigest({ at: new Date(early.getTime() + 10 * 3600e3) }), 0); // once a day
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notification_digest').get().n, 0);
});
