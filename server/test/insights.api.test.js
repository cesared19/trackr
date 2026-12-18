// Insights (ProDash built in): its endpoints answer from Trackr's issues with Trackr's sign-in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');

let server, base, token;
const call = async (method, path, body, t = token) => {
  const res = await fetch(base + path, { method, headers: { origin: base, 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};

before(async () => {
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  token = (await call('POST', '/rest/auth/1/register', { email: 'a@x.io', displayName: 'A', password: 'password1' }, null)).body.session.value;
  await call('POST', '/rest/api/2/project', { key: 'IN', name: 'Insights' });
  await call('POST', '/rest/api/2/issue', { fields: { project: 'IN', summary: 'Epic one', issuetype: 'Epic' } });
  for (let i = 0; i < 4; i++) await call('POST', '/rest/api/2/issue', { fields: { project: 'IN', summary: `Story ${i}`, issuetype: 'Story', parent: 'IN-1' } });
  await call('POST', '/rest/api/2/issue', { fields: { project: 'IN', summary: 'Crash on save', issuetype: 'Bug', priority: 'High' } });
  const done = (await call('GET', '/rest/api/2/status')).body.find((s) => s.statusCategory.key === 'done');
  await call('POST', '/rest/api/2/issue/IN-2/transitions', { transition: { id: done.id } });
});
after(() => server.close());

test('needs a Trackr session', async () => {
  assert.equal((await call('GET', '/rest/insights/1.0/projects', null, null)).status, 401);
});

test('summary, epics, bug report and views', async () => {
  assert.deepEqual((await call('GET', '/rest/insights/1.0/projects')).body, [{ key: 'IN', name: 'Insights' }]);
  const types = (await call('GET', '/rest/insights/1.0/projects/IN/issue-types')).body;
  const exclude = types.filter((t) => ['Epic', 'Bug'].includes(t.name)).map((t) => t.id).join(',');
  const s = (await call('GET', `/rest/insights/1.0/projects/IN/summary?days=90&exclude=${exclude}&bugs=1`)).body;
  assert.equal(s.openCount, 3);
  assert.equal(s.closedCount, 1);
  assert.equal(s.epics[0].key, 'IN-1');
  assert.equal(s.bugs.total, 1);
  const report = await call('GET', '/rest/insights/1.0/projects/IN/bug-report');
  assert.equal(report.status, 200);
  assert.equal(report.body.openNow, 1);
  assert.equal((await call('GET', '/rest/insights/1.0/projects/IN/epics')).body[0].key, 'IN-1');
  assert.equal((await call('GET', '/rest/insights/1.0/projects/IN/issues?q=crash')).body[0].key, 'IN-6');
  const view = await call('POST', '/rest/insights/1.0/projects/IN/views', { name: 'Epic one', epics: ['IN-1'] });
  assert.equal(view.status, 201);
  const viewed = (await call('GET', `/rest/insights/1.0/projects/IN/summary?view=${view.body.id}`)).body;
  assert.equal(viewed.view.name, 'Epic one');
  assert.equal((await call('GET', `/rest/insights/1.0/projects/IN/jql-count?jql=${encodeURIComponent('labels = nope OR type = Story')}`)).body.count, 4);
  const bad = await call('GET', `/rest/insights/1.0/projects/IN/jql-count?jql=${encodeURIComponent('type = = Story')}`);
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /JQL/);
  assert.equal((await call('GET', '/rest/insights/1.0/projects/NOPE/summary')).status, 404);
  assert.equal((await call('DELETE', `/rest/insights/1.0/views/${view.body.id}`)).body.ok, true);
});
