import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

process.env.TRACKR_DB = ':memory:';
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { processOutbox } = await import('../src/notify.js');

let server, base, admin, bob;
const call = async (method, path, body, t = admin, headers = {}) => {
  const isForm = body instanceof FormData;
  const res = await fetch(base + path, {
    method, headers: { origin: base, ...(isForm ? {} : { 'content-type': 'application/json' }), ...(t ? { authorization: `Bearer ${t}` } : {}), ...headers },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
};
const reg = async (email, name) => (await call('POST', '/rest/auth/1/register', { email, displayName: name, password: 'password1' }, null)).body.session.value;

before(async () => {
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  admin = await reg('ada@x.io', 'Ada');
  bob = await reg('bob@x.io', 'Bob');
  await call('POST', '/rest/api/2/project', { key: 'FT', name: 'Features' });
});
after(() => server.close());

test('attachments: upload, list, download, delete, permissions', async () => {
  await call('POST', '/rest/api/2/issue', { fields: { project: 'FT', summary: 'Has files' } });
  const fd = new FormData();
  fd.append('file', new Blob(['hello world'], { type: 'text/plain' }), 'notes.txt');
  fd.append('file', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'shot.png');
  const up = await call('POST', '/rest/api/2/issue/FT-1/attachments', fd);
  assert.equal(up.status, 200);
  assert.equal(up.body.length, 2);
  assert.ok(up.body[1].thumbnail);
  const list = await call('GET', '/rest/api/2/issue/FT-1/attachments');
  assert.equal(list.body.length, 2);
  const dl = await fetch(base + up.body[0].content, { headers: { authorization: `Bearer ${admin}` } });
  assert.equal(await dl.text(), 'hello world');
  assert.match(dl.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await call('DELETE', `/rest/api/2/attachment/${up.body[0].id}`, null, bob)).status, 403);
  assert.equal((await call('DELETE', `/rest/api/2/attachment/${up.body[0].id}`)).status, 204);
  assert.equal((await call('GET', `/rest/api/2/attachment/${up.body[0].id}`)).status, 404);
  const hist = await call('GET', '/rest/api/2/issue/FT-1/changelog');
  assert.ok(hist.body.values.some((v) => v.items[0].field === 'Attachment' && v.items[0].toString === 'notes.txt'));
  assert.equal((await call('POST', '/rest/api/2/issue/FT-1/attachments', new FormData())).status, 400);
});

test('email notifications go to assignee/watchers, not the actor, and respect opt-out', async () => {
  db.exec("DELETE FROM outbox");
  const bobId = (await call('GET', '/rest/api/2/myself', null, bob)).body.accountId;
  await call('PUT', '/rest/api/2/issue/FT-1', { fields: { assignee: bobId } }); // Ada assigns to Bob
  let mails = db.prepare("SELECT * FROM outbox WHERE kind = 'email'").all();
  assert.deepEqual(mails.map((m) => m.target), ['bob@x.io']);
  assert.match(JSON.parse(mails[0].payload).subject, /\(FT-1\) Has files/);
  assert.match(JSON.parse(mails[0].payload).text, /assigned this issue to Bob/);

  db.exec("DELETE FROM outbox");
  await call('POST', '/rest/api/2/issue/FT-1/comment', { body: 'On it' }, bob); // Bob comments -> Ada (reporter/watcher)
  mails = db.prepare("SELECT target FROM outbox WHERE kind = 'email'").all();
  assert.deepEqual(mails.map((m) => m.target), ['ada@x.io']);

  db.exec("DELETE FROM outbox");
  await call('PUT', `/rest/api/2/user/${bobId}`, { emailNotifications: false }, bob);
  await call('POST', '/rest/api/2/issue/FT-1/comment', { body: 'ping' });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'email'").get().n, 0);
  await call('PUT', `/rest/api/2/user/${bobId}`, { emailNotifications: true }, bob);

  db.exec("DELETE FROM outbox");
  await call('POST', '/rest/api/2/issue', { fields: { project: 'FT', summary: 'Mention test' } });
  await call('POST', '/rest/api/2/issue/FT-2/comment', { body: 'cc @bob@x.io please look' });
  assert.deepEqual(db.prepare("SELECT target FROM outbox WHERE kind = 'email'").all().map((m) => m.target), ['bob@x.io'], '@mention notifies');

  assert.equal(await processOutbox(), 1);
  assert.equal(db.prepare("SELECT status FROM outbox").get().status, 'sent');
});

test('webhooks: signed delivery, event + JQL filtering, retries on failure', async () => {
  const received = [];
  let fail = false;
  const sink = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c));
    req.on('end', () => { received.push({ headers: req.headers, body }); res.statusCode = fail ? 500 : 200; res.end(); });
  }).listen(0);
  const url = `http://localhost:${sink.address().port}/hook`;
  assert.equal((await call('POST', '/rest/webhooks/1.0/webhook', { url, events: ['issue_created'] }, bob)).status, 403);
  const hook = (await call('POST', '/rest/webhooks/1.0/webhook', { name: 'CI', url, events: ['issue_created', 'comment_created'], jqlFilter: 'type = Bug' })).body;
  assert.ok(hook.secret);

  db.exec("DELETE FROM outbox");
  await call('POST', '/rest/api/2/issue', { fields: { project: 'FT', summary: 'A task', issuetype: 'Task' } });
  await call('POST', '/rest/api/2/issue', { fields: { project: 'FT', summary: 'A bug', issuetype: 'Bug' } });
  await processOutbox();
  assert.equal(received.length, 1, 'JQL filter excludes the task');
  const payload = JSON.parse(received[0].body);
  assert.equal(payload.webhookEvent, 'issue_created');
  assert.equal(payload.issue.fields.summary, 'A bug');
  const sig = 'sha256=' + crypto.createHmac('sha256', hook.secret).update(received[0].body).digest('hex');
  assert.equal(received[0].headers['x-trackr-signature'], sig);

  fail = true;
  await call('POST', '/rest/api/2/issue/FT-4/comment', { body: 'x' });
  await processOutbox();
  const row = db.prepare("SELECT * FROM outbox WHERE kind = 'webhook' ORDER BY id DESC").get();
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 1);
  assert.match(row.last_error, /500/);

  fail = false;
  const t = await call('POST', `/rest/webhooks/1.0/webhook/${hook.id}/test`);
  assert.equal(t.body.ok, true);
  const log = await call('GET', '/rest/delivery/log');
  assert.ok(log.body.values.length >= 3);
  assert.equal(log.body.email.configured, false);
  sink.close();
});

test('personal API tokens work with Basic auth and can be revoked', async () => {
  const created = await call('POST', '/rest/api/2/myself/tokens', { label: 'CI' }, bob);
  assert.match(created.body.token, /^trk_/);
  const basic = 'Basic ' + Buffer.from(`bob@x.io:${created.body.token}`).toString('base64');
  const me = await fetch(base + '/rest/api/2/myself', { headers: { authorization: basic } });
  assert.equal((await me.json()).displayName, 'Bob');
  const list = await call('GET', '/rest/api/2/myself/tokens', null, bob);
  assert.ok(list.body[0].lastUsed);
  await call('DELETE', `/rest/api/2/myself/tokens/${created.body.id}`, null, bob);
  assert.equal((await fetch(base + '/rest/api/2/myself', { headers: { authorization: basic } })).status, 401);
});

test('sprint report: committed, added, removed, completed, not completed, burndown', async () => {
  await call('POST', '/rest/api/2/project', { key: 'SR', name: 'Sprint report' });
  const mk = async (summary, sp) => (await call('POST', '/rest/api/2/issue', { fields: { project: 'SR', summary, storyPoints: sp } })).body.key;
  const a = await mk('A', 3), b = await mk('B', 5), c = await mk('C', 2), d = await mk('D', 8);
  const sprint = (await call('GET', '/rest/agile/1.0/board/SR/sprint')).body.values[0];
  await call('POST', `/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: [a, b, c] });
  // backdate the start so later changes fall inside the sprint
  await call('POST', `/rest/agile/1.0/sprint/${sprint.id}`, { state: 'active', startDate: new Date(Date.now() - 5000).toISOString() });
  const statuses = (await call('GET', '/rest/api/2/status')).body;
  const done = statuses.find((s) => s.name === 'Done').id;
  await call('POST', `/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: [d] });        // added mid-sprint
  await call('POST', '/rest/agile/1.0/backlog/issue', { issues: [c] });                    // removed
  await call('PUT', `/rest/api/2/issue/${a}`, { fields: { storyPoints: 4 } });              // estimate change
  await call('POST', `/rest/api/2/issue/${a}/transitions`, { transition: { id: done } });   // completed
  await call('POST', `/rest/api/2/issue/${d}/transitions`, { transition: { id: done } });

  const live = (await call('GET', `/rest/agile/1.0/sprint/${sprint.id}/report`)).body;
  assert.equal(live.contents.committedAtStartEstimateSum, 10);
  await call('POST', `/rest/agile/1.0/sprint/${sprint.id}`, { state: 'closed' });
  const r = (await call('GET', `/rest/greenhopper/1.0/rapid/charts/sprintreport?rapidViewId=SR&sprintId=${sprint.id}`)).body;
  const keys = (l) => l.map((i) => i.key).sort();
  assert.deepEqual(keys(r.contents.completedIssues), [a, d].sort());
  assert.deepEqual(keys(r.contents.issuesNotCompletedInCurrentSprint), [b]);
  assert.deepEqual(keys(r.contents.puntedIssues), [c]);
  assert.deepEqual(Object.keys(r.contents.issueKeysAddedDuringSprint), [d]);
  assert.equal(r.contents.committedAtStartEstimateSum, 10);   // A3 + B5 + C2
  assert.equal(r.contents.addedDuringSprintEstimateSum, 8);
  assert.equal(r.contents.completedIssuesEstimateSum, 12);    // A4 + D8
  assert.equal(r.contents.issuesNotCompletedEstimateSum, 5);
  const ea = r.contents.completedIssues.find((i) => i.key === a).estimate;
  assert.deepEqual([ea.initial, ea.final, ea.changed], [3, 4, true]);
  assert.equal(r.burndown.startValue, 10);
  assert.deepEqual(r.burndown.events.map((e) => e.remaining), [18, 16, 17, 13, 5]);
  assert.equal(r.burndown.endValue, 5, 'closing moves are not counted as scope removal');
  assert.equal((await call('GET', `/rest/agile/1.0/sprint/999/report`)).status, 404);
});

test('dashboards and gadgets', async () => {
  const list = await call('GET', '/rest/api/2/dashboard');
  assert.equal(list.body.dashboards.length, 1, 'default dashboard created');
  assert.ok(list.body.gadgetTypes.includes('sprint-burndown'));
  const dash = await call('POST', '/rest/api/2/dashboard', { name: 'Team', layout: 'AAA', shared: true, gadgets: [{ type: 'pie-chart', column: 2, config: { jql: 'project = SR', statType: 'status' } }] });
  assert.equal(dash.status, 201);
  assert.equal((await call('PUT', `/rest/api/2/dashboard/${dash.body.id}`, { name: 'x' }, bob)).status, 403);
  const copy = await call('POST', `/rest/api/2/dashboard/${dash.body.id}/copy`, {}, bob);
  assert.equal(copy.body.owner.displayName, 'Bob');
  assert.equal((await call('POST', '/rest/api/2/dashboard', { name: 'bad', gadgets: [{ type: 'nope' }] })).status, 400);

  const st = (await call('GET', '/rest/gadget/1.0/stats?jql=' + encodeURIComponent('project = SR') + '&statType=status')).body;
  assert.equal(st.total, 4);
  assert.deepEqual(st.rows.map((r) => [r.label, r.count]), [['To Do', 2], ['Done', 2]]);
  const drill = await call('POST', '/rest/api/2/search', { jql: st.rows[1].jql });
  assert.equal(drill.body.total, 2, 'drill-down JQL works');
  const two = (await call('GET', '/rest/gadget/1.0/twodimensional?jql=project%20%3D%20SR&xstattype=status&ystattype=priority')).body;
  assert.equal(two.rows[0].total, 4);
  const cvr = (await call('GET', '/rest/gadget/1.0/createdvsresolved?jql=project%20%3D%20SR&days=7')).body;
  assert.equal(cvr.totals.created, 4);
  assert.equal(cvr.totals.resolved, 2);
  for (const m of ['averageage', 'resolutiontime', 'recentlycreated'])
    assert.equal((await call('GET', `/rest/gadget/1.0/timeseries?metric=${m}&days=7`)).status, 200);
  const act = (await call('GET', '/rest/gadget/1.0/activity?jql=project%20%3D%20SR&limit=5')).body;
  assert.equal(act.items.length, 5);
  assert.equal((await call('GET', '/rest/gadget/1.0/stats?statType=bogus')).status, 400);
});
