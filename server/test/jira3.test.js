// The Jira Cloud v3 surface, exercised the way SparkyTC, co-bord and ProDash call it
// (Basic auth with email + API token, ADF bodies, enhanced search, agile boards).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { adfToText, textToAdf } = await import('../src/adf.js');

let server, base, basic, bobId;
const call = async (method, path, body, auth = basic) => {
  const res = await fetch(base + path, {
    method, headers: { origin: base, 'content-type': 'application/json', accept: 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
};
const doc = (...paragraphs) => ({ type: 'doc', version: 1, content: paragraphs.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });

before(async () => {
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  const reg = async (email, name) => (await call('POST', '/rest/auth/1/register', { email, displayName: name, password: 'password1' }, null)).body.session.value;
  const ada = await reg('ada@x.io', 'Ada Admin');
  const bob = await reg('bob@x.io', 'Bob Builder');
  bobId = (await call('GET', '/rest/api/2/myself', undefined, `Bearer ${bob}`)).body.accountId;
  await call('POST', '/rest/api/2/project', { key: 'QA', name: 'Quality', projectTypeKey: 'scrum' }, `Bearer ${ada}`);
  await call('POST', '/rest/api/2/project', { key: 'AB', name: 'Alpha board', projectTypeKey: 'kanban' }, `Bearer ${ada}`);
  const token = (await call('POST', '/rest/api/2/myself/tokens', { label: 'sparkytc' }, `Bearer ${ada}`)).body.token;
  basic = `Basic ${Buffer.from(`ada@x.io:${token}`).toString('base64')}`;
});
after(() => server.close());

test('ADF converts to Trackr text and back', () => {
  const adf = {
    type: 'doc', version: 1, content: [
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Steps' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'line one' }, { type: 'hardBreak' }, { type: 'text', text: 'line two' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Test case', marks: [{ type: 'link', attrs: { href: 'http://sparky/tc/1' } }] }] }] }] },
    ],
  };
  const text = adfToText(adf);
  assert.equal(text, '### Steps\n\nline one\nline two\n\n- [Test case](http://sparky/tc/1)');
  const back = textToAdf(text);
  assert.equal(back.content[0].type, 'heading');
  assert.equal(back.content[1].content[1].type, 'hardBreak');
  assert.equal(back.content[2].content[0].content[0].content[0].marks[0].attrs.href, 'http://sparky/tc/1');
  assert.equal(textToAdf(''), null);
});

test('SparkyTC flow: projects, issue types, permissions, create with reporter, link, transition, comment', async () => {
  // listProjects
  const projects = await call('GET', '/rest/api/3/project/search?orderBy=name&maxResults=100&startAt=0');
  assert.equal(projects.status, 200);
  assert.deepEqual(projects.body.values.map((p) => p.key), ['AB', 'QA']);
  assert.equal(projects.body.isLast, true);
  // requireProject / listIssueTypes / canModifyReporter
  assert.equal((await call('GET', '/rest/api/3/project/QA')).status, 200);
  assert.equal((await call('GET', '/rest/api/3/project/NOPE')).status, 404);
  const types = await call('GET', '/rest/api/3/issue/createmeta/QA/issuetypes?maxResults=100');
  assert.ok(types.body.issueTypes.some((t) => t.name === 'Bug' && !t.subtask));
  const perms = await call('GET', '/rest/api/3/mypermissions?projectKey=QA&permissions=MODIFY_REPORTER');
  assert.equal(perms.body.permissions.MODIFY_REPORTER.havePermission, true);
  // searchUsers keeps accountType=atlassian and active users, with a 24x24 avatar
  const users = await call('GET', '/rest/api/3/user/search?query=bob&maxResults=20');
  assert.equal(users.body[0].accountType, 'atlassian');
  assert.match(users.body[0].avatarUrls['24x24'], /\/avatar\/\d+\.svg\?k=[\w-]{16}$/);
  assert.equal((await call('GET', `/rest/api/3/user?accountId=${bobId}`)).body.displayName, 'Bob Builder');

  // createIssue with a reporter, ADF description
  const created = await call('POST', '/rest/api/3/issue', { fields: {
    project: { key: 'QA' }, issuetype: { name: 'Bug' }, summary: 'Login fails on Safari', description: doc('Steps to reproduce', 'Open the app'),
    reporter: { id: bobId },
  } });
  assert.equal(created.status, 201);
  assert.equal(created.body.key, 'QA-1');
  // a rejected reporter is reported in errors.reporter, so the tool can retry without it
  const bad = await call('POST', '/rest/api/3/issue', { fields: { project: { key: 'QA' }, issuetype: { name: 'Bug' }, summary: 'x', description: doc('y'), reporter: { id: '999' } } });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.errors.reporter);

  // retrieveIssue
  const issue = await call('GET', '/rest/api/3/issue/QA-1?fields=summary,status,assignee');
  assert.deepEqual(Object.keys(issue.body.fields).sort(), ['assignee', 'status', 'summary']);
  assert.equal(issue.body.fields.status.statusCategory.key, 'new');
  const full = await call('GET', '/rest/api/3/issue/QA-1');
  assert.equal(full.body.fields.reporter.displayName, 'Bob Builder');
  assert.equal(full.body.fields.description.type, 'doc');
  assert.equal(adfToText(full.body.fields.description), 'Steps to reproduce\n\nOpen the app');

  // addRemoteLink is idempotent by globalId
  const link = { globalId: 'sparkytc=http://sparky/run/1/case/2', object: { url: 'http://sparky/run/1/case/2', title: 'SparkyTC: Login test' } };
  assert.equal((await call('POST', '/rest/api/3/issue/QA-1/remotelink', link)).status, 201);
  assert.equal((await call('POST', '/rest/api/3/issue/QA-1/remotelink', link)).status, 200);
  assert.equal((await call('GET', '/rest/api/3/issue/QA-1/remotelink')).body.length, 1);

  // assignable users, assign, transitions, comment
  const assignable = await call('GET', '/rest/api/3/user/assignable/search?issueKey=QA-1&query=bob&maxResults=20');
  assert.equal(assignable.body[0].accountId, bobId);
  assert.equal((await call('PUT', '/rest/api/3/issue/QA-1/assignee', { accountId: bobId })).status, 204);
  const transitions = await call('GET', '/rest/api/3/issue/QA-1/transitions');
  const done = transitions.body.transitions.find((t) => t.to.statusCategory.key === 'done');
  assert.ok(done);
  assert.equal((await call('POST', '/rest/api/3/issue/QA-1/transitions', { transition: { id: done.id } })).status, 204);
  const after = await call('GET', '/rest/api/3/issue/QA-1?fields=status,assignee,resolution');
  assert.equal(after.body.fields.status.statusCategory.key, 'done');
  assert.equal(after.body.fields.assignee.accountId, bobId);
  assert.equal(after.body.fields.resolution.name, 'Done');
  assert.equal((await call('POST', '/rest/api/3/issue/QA-1/transitions', { transition: { id: done.id } })).status, 400);

  const comment = await call('POST', '/rest/api/3/issue/QA-1/comment', { body: doc('Closed by Ada from SparkyTC') });
  assert.equal(comment.status, 201);
  assert.equal(comment.body.body.type, 'doc');
  const comments = await call('GET', '/rest/api/3/issue/QA-1/comment?orderBy=-created&maxResults=20');
  assert.equal(comments.body.total, 1);
  assert.equal(adfToText(comments.body.comments[0].body), 'Closed by Ada from SparkyTC');
  // the Trackr UI (v2) sees the same comment as text
  assert.equal((await call('GET', '/rest/api/2/issue/QA-1/comment')).body.comments[0].body, 'Closed by Ada from SparkyTC');
});

test('enhanced search: fields, paging with nextPageToken, changelog, similar-issue JQL', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/rest/api/3/issue', { fields: { project: { key: 'QA' }, issuetype: { id: '3' }, summary: `Checkout page error ${i}` } });
  const jql = 'project = "QA" AND (summary ~ "checkout" OR summary ~ "error") ORDER BY updated DESC';
  const first = await call('POST', '/rest/api/3/search/jql', { jql, maxResults: 2, fields: ['summary', 'status'] });
  assert.equal(first.status, 200);
  assert.equal(first.body.issues.length, 2);
  assert.ok(first.body.nextPageToken);
  assert.deepEqual(Object.keys(first.body.issues[0].fields).sort(), ['status', 'summary']);
  let all = [...first.body.issues], token = first.body.nextPageToken;
  while (token) {
    const next = await call('POST', '/rest/api/3/search/jql', { jql, maxResults: 2, fields: ['summary'], nextPageToken: token });
    all.push(...next.body.issues);
    token = next.body.nextPageToken;
  }
  assert.equal(all.length, 5);
  // no fields asked: just ids and keys, like Jira Cloud
  const bare = await call('GET', `/rest/api/3/search/jql?jql=${encodeURIComponent('key = QA-1')}`);
  assert.deepEqual(bare.body.issues[0].fields, {});
  assert.equal(bare.body.issues[0].key, 'QA-1');
  // ProDash-style: changelog with status ids, statuscategorychangedate, components
  const withLog = await call('POST', '/rest/api/3/search/jql', {
    jql: 'project = QA AND statusCategory = Done', expand: 'changelog',
    fields: ['summary', 'status', 'created', 'resolutiondate', 'statuscategorychangedate', 'parent', 'labels', 'components'],
  });
  const qa1 = withLog.body.issues.find((i) => i.key === 'QA-1');
  const statusItem = qa1.changelog.histories.flatMap((h) => h.items).find((it) => it.field === 'status');
  assert.ok(statusItem.from && statusItem.to);
  assert.equal(statusItem.toString, 'Done');
  assert.ok(qa1.fields.statuscategorychangedate);
  assert.deepEqual(qa1.fields.components, []);
  assert.equal((await call('POST', '/rest/api/3/search/approximate-count', { jql: 'project = QA' })).body.count, 6);
  assert.equal((await call('POST', '/rest/api/3/search/jql', { jql: 'project = QA AND component = UI' })).body.issues.length, 0);
  const bad = await call('POST', '/rest/api/3/search/jql', { jql: 'project = = QA' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.errorMessages[0]);
});

test('custom fields, update verbs and labels', async () => {
  const sprints = await call('GET', '/rest/agile/1.0/board/QA/sprint?state=future,active');
  const sprintId = sprints.body.values[0].id;
  await call('PUT', '/rest/api/3/issue/QA-2', {
    fields: { customfield_10016: 5, customfield_10020: sprintId, description: doc('Updated') },
    update: { labels: [{ add: 'checkout' }, { add: 'web' }], comment: [{ add: { body: doc('via update') } }] },
  });
  const i = (await call('GET', '/rest/api/3/issue/QA-2?fields=customfield_10016,customfield_10020,labels,description,comment')).body.fields;
  assert.equal(i.customfield_10016, 5);
  assert.equal(i.customfield_10020[0].id, sprintId);
  assert.deepEqual(i.labels, ['checkout', 'web']);
  assert.equal(i.comment.total, 1);
  assert.equal((await call('POST', '/rest/api/3/search/jql', { jql: 'cf[10016] = 5' })).body.issues.length, 1);
  assert.ok((await call('GET', '/rest/api/3/field')).body.some((f) => f.id === 'customfield_10020' && f.name === 'Sprint'));
  assert.ok((await call('GET', '/rest/api/3/label')).body.values.includes('checkout'));
});

test('co-bord flow: boards, configuration, active sprint issues, create in sprint', async () => {
  const boards = await call('GET', '/rest/agile/1.0/board?maxResults=50&name=alpha');
  assert.equal(boards.body.values.length, 1);
  const kanban = boards.body.values[0];
  assert.equal(typeof kanban.id, 'number');
  assert.equal(kanban.location.projectKey, 'AB');
  assert.equal((await call('GET', `/rest/agile/1.0/board/${kanban.id}`)).body.type, 'kanban');
  const qaBoard = (await call('GET', '/rest/agile/1.0/board?projectKeyOrId=QA')).body.values[0];
  const config = await call('GET', `/rest/agile/1.0/board/${qaBoard.id}/configuration`);
  const statuses = await call('GET', '/rest/api/3/status');
  const known = new Set(statuses.body.map((s) => s.id));
  assert.ok(config.body.columnConfig.columns.every((c) => c.statuses.every((s) => known.has(String(s.id)))));
  assert.ok(statuses.body.every((s) => ['new', 'indeterminate', 'done'].includes(s.statusCategory.key)));

  // start the future sprint, then read it the way co-bord's Kanban block does
  const sprint = (await call('GET', `/rest/agile/1.0/board/${qaBoard.id}/sprint?state=future`)).body.values[0];
  await call('POST', `/rest/agile/1.0/sprint/${sprint.id}`, { state: 'active' });
  const active = await call('GET', `/rest/agile/1.0/board/${qaBoard.id}/sprint?state=active`);
  assert.equal(active.body.values[0].id, sprint.id);
  const created = await call('POST', '/rest/api/3/issue', { fields: { project: { key: 'QA' }, issuetype: { name: 'Task' }, summary: 'From a co-bord sticky', description: doc('note'), assignee: { accountId: bobId } } });
  assert.equal((await call('POST', `/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: [created.body.key] })).status, 204);
  const page = await call('GET', `/rest/agile/1.0/board/${qaBoard.id}/sprint/${sprint.id}/issue?fields=summary,status,assignee,priority,issuetype&maxResults=50&startAt=0`);
  assert.ok(page.body.issues.some((i) => i.key === created.body.key && i.fields.assignee.accountId === bobId));
  assert.equal(page.body.total, page.body.issues.length);
  const has = await call('GET', `/rest/agile/1.0/board/${qaBoard.id}/issue?${new URLSearchParams({ fields: 'status', maxResults: '1', jql: `key = "${created.body.key}"` })}`);
  assert.equal(has.body.issues.length, 1, JSON.stringify(has.body).slice(0, 300));
  // kanban board issues are paged too
  const kb = await call('GET', `/rest/agile/1.0/board/${kanban.id}/issue?maxResults=50&startAt=0&jql=${encodeURIComponent('(statusCategory != Done OR updated >= -14d)')}`);
  assert.equal(kb.status, 200);
  assert.equal(kb.body.isLast, true);
});

test('auth: bad tokens are rejected, myself and serverInfo answer like Jira Cloud', async () => {
  const wrong = `Basic ${Buffer.from('ada@x.io:trk_wrong').toString('base64')}`;
  assert.equal((await call('GET', '/rest/api/3/myself', undefined, wrong)).status, 401);
  assert.equal((await call('GET', '/rest/api/3/myself', undefined, null)).status, 401);
  const me = await call('GET', '/rest/api/3/myself');
  assert.equal(me.body.emailAddress, 'ada@x.io');
  assert.equal((await call('GET', '/rest/api/3/serverInfo')).body.deploymentType, 'Cloud');
  // the initials image Trackr gives out has its key; without it, nobody's initials show
  const given = new URL(me.body.avatarUrls['48x48']);
  const avatar = await fetch(base + given.pathname + given.search);
  assert.equal(avatar.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
  assert.match(await avatar.text(), /AA/);
  assert.doesNotMatch(await (await fetch(`${base}/avatar/1.svg`)).text(), /AA/);
  assert.doesNotMatch(await (await fetch(`${base}/avatar/1.svg?k=guessed`)).text(), /AA/);
  // a project's image looks the same whether or not the key exists
  assert.match(await (await fetch(`${base}/project-avatar/ZZTOP.svg`)).text(), />ZZ</);
});
