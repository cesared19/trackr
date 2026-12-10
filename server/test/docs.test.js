import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { fromStorage, toStorage, sanitizeBody, plainText } = await import('../src/docsHtml.js');

let server, base, admin, member, other;
const call = async (method, path, body, token = admin) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
};
const D = '/rest/docs/1.0';

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  admin = createSession(add('ada@x.io', 'Ada', 'admin'));
  member = createSession(add('bo@x.io', 'Bo', 'member'));
  other = createSession(add('cy@x.io', 'Cy', 'member'));
  server = createApp().listen(0); base = `http://localhost:${server.address().port}`;
  assert.equal((await call('POST', '/rest/api/2/project', { key: 'DOC', name: 'Docs project' })).status, 201);
});
after(() => server.close());

test('storage format round-trip and sanitizing', () => {
  const html = fromStorage('<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Hi <strong>there</strong></p></ac:rich-text-body></ac:structured-macro><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[a < b]]></ac:plain-text-body></ac:structured-macro>', { pageId: 1 });
  assert.match(html, /data-type="panel"/);
  assert.match(html, /a &lt; b/);
  const back = toStorage(html);
  assert.match(back, /ac:name="info"/);
  assert.match(back, /CDATA\[a < b\]/);
  const clean = sanitizeBody('<p onclick="x()">ok<script>bad()</script><a href="javascript:alert(1)">l</a></p>');
  assert.doesNotMatch(clean, /script|onclick|javascript/);
  assert.equal(plainText('<p>one</p><p>two</p>').replace(/\s+/g, ' ').trim(), 'one two');
});

let space, home;
test('spaces: create with a home page, keys validated', async () => {
  assert.equal((await call('POST', `${D}/spaces`, { key: 'bad key', name: 'x' })).status, 400);
  const r = await call('POST', `${D}/spaces`, { key: 'ENG', name: 'Engineering', projectKey: 'DOC' });
  assert.equal(r.status, 201);
  space = r.body;
  assert.equal(space.key, 'ENG');
  assert.equal((await call('POST', `${D}/spaces`, { key: 'ENG', name: 'Again' })).status, 400);
  const tree = (await call('GET', `${D}/spaces/ENG/tree`)).body;
  assert.ok(Array.isArray(tree) || tree.pages);
  home = (await call('GET', `${D}/spaces/ENG`)).body.homePageId;
  assert.ok(home);
});

let page;
test('pages: create, edit with versions, conflicts, drafts', async () => {
  const r = await call('POST', `${D}/pages`, { spaceKey: 'ENG', parentId: home, title: 'Runbook', body: '<p>Restart with DOC-1 in mind</p>' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  page = r.body;
  assert.equal(page.version, 1);
  assert.equal((await call('POST', `${D}/pages`, { spaceKey: 'ENG', title: 'runbook' })).status, 400, 'titles are unique in a space');
  const u = await call('PUT', `${D}/pages/${page.id}`, { title: 'Runbook', body: '<p>v2</p>', baseVersion: 1, message: 'second' });
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.equal(u.body.version, 2);
  const stale = await call('PUT', `${D}/pages/${page.id}`, { body: '<p>stale</p>', baseVersion: 1 }, member);
  assert.equal(stale.status, 409);
  const vs = (await call('GET', `${D}/pages/${page.id}/versions`)).body;
  assert.equal(vs.length, 2);
  assert.match((await call('GET', `${D}/pages/${page.id}/versions/1`)).body.body, /Restart/);
  assert.equal((await call('PUT', `${D}/pages/${page.id}/draft`, { title: 'Runbook', body: '<p>wip</p>', baseVersion: 2 })).status, 200);
  assert.match((await call('GET', `${D}/pages/${page.id}/draft`)).body.body, /wip/);
  assert.equal((await call('GET', `${D}/pages/${page.id}/draft`, null, member)).body, null, 'drafts are per person');
  const restored = await call('POST', `${D}/pages/${page.id}/versions/1/restore`);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.version, 3);
});

test('labels, likes, stars, watching, search', async () => {
  assert.deepEqual((await call('PUT', `${D}/pages/${page.id}/labels`, { labels: ['Ops', 'on call'] })).body.sort(), ['on-call', 'ops']);
  assert.equal((await call('POST', `${D}/pages/${page.id}/like`, { on: true }, member)).body.count, 1);
  assert.equal((await call('POST', `${D}/pages/${page.id}/star`, { on: true })).body.starred, true);
  const s = (await call('GET', `${D}/search?q=restart`)).body;
  assert.equal(s.results[0].id, String(page.id));
  assert.equal((await call('GET', `${D}/search?q=&label=ops`)).body.results.length, 1);
  const ov = (await call('GET', `${D}/overview`)).body;
  assert.ok(ov.starred.some((p) => p.id === String(page.id)));
});

test('restrictions hide pages and their children', async () => {
  const child = (await call('POST', `${D}/pages`, { spaceKey: 'ENG', parentId: page.id, title: 'Secret child' })).body;
  const me = (await call('GET', '/rest/api/2/myself')).body;
  assert.equal((await call('PUT', `${D}/pages/${page.id}/restrictions`, { view: [me.accountId] })).status, 200);
  assert.equal((await call('GET', `${D}/pages/${child.id}`, null, other)).status, 404);
  assert.equal((await call('GET', `${D}/search?q=restart`, null, other)).body.results.length, 0);
  await call('PUT', `${D}/pages/${page.id}/restrictions`, { view: [], edit: [] });
  assert.equal((await call('GET', `${D}/pages/${child.id}`, null, other)).status, 200);
});

test('comments: replies, inline, resolve', async () => {
  const c = await call('POST', `${D}/pages/${page.id}/comments`, { body: 'Looks good' }, member);
  assert.equal(c.status, 201);
  const reply = await call('POST', `${D}/pages/${page.id}/comments`, { body: 'Thanks', parentId: c.body.id });
  assert.equal(reply.status, 201);
  const inline = (await call('POST', `${D}/pages/${page.id}/comments`, { body: 'Why?', quote: 'Restart', quoteIndex: 0 })).body;
  assert.equal(inline.inline.quote, 'Restart');
  assert.equal((await call('POST', `/rest/docs/1.0/comments/${inline.id}/resolve`, { resolved: true })).body.inline.resolved, true);
  assert.equal((await call('GET', `${D}/pages/${page.id}/comments`)).body.length >= 2, true);
});

test('attachments: upload, version on same name, download', async () => {
  const form = new FormData();
  form.append('file', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
  const up = await fetch(`${base}${D}/pages/${page.id}/attachments`, { method: 'POST', headers: { authorization: `Bearer ${admin}` }, body: form });
  assert.equal(up.status, 200);
  const form2 = new FormData();
  form2.append('file', new Blob(['hello again'], { type: 'text/plain' }), 'notes.txt');
  await fetch(`${base}${D}/pages/${page.id}/attachments`, { method: 'POST', headers: { authorization: `Bearer ${admin}` }, body: form2 });
  const list = (await call('GET', `${D}/pages/${page.id}/attachments`)).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].version, 2);
  const file = await fetch(`${base}${D}/pages/${page.id}/files/notes.txt`, { headers: { authorization: `Bearer ${admin}` } });
  assert.equal(await file.text(), 'hello again');
  assert.match(file.headers.get('content-security-policy'), /sandbox/);
});

test('issues: mentions become links, issue shows its pages', async () => {
  const issue = (await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'DOC' }, summary: 'Outage', issuetype: { name: 'Task' } } })).body;
  const p = (await call('POST', `${D}/pages`, { spaceKey: 'ENG', title: 'Postmortem', body: `<p>See <span data-type="issue" data-key="${issue.key}">${issue.key}</span></p>` })).body;
  const pages = (await call('GET', `${D}/issue/${issue.key}/pages`)).body;
  assert.ok(pages.some((x) => x.id === p.id || x.page?.id === p.id), JSON.stringify(pages));
});

test('trash and restore', async () => {
  const p = (await call('POST', `${D}/pages`, { spaceKey: 'ENG', title: 'Temp' })).body;
  assert.equal((await call('DELETE', `${D}/pages/${p.id}`)).status, 204);
  assert.ok((await call('GET', `${D}/spaces/ENG/trash`)).body.some((x) => x.id === p.id));
  assert.equal((await call('POST', `${D}/pages/${p.id}/restore`)).status, 200);
  assert.equal((await call('DELETE', `${D}/pages/${home}`)).status, 400, "the home page can't be deleted");
});

test('Confluence API: the co-bord flow (v2 pages, CQL search, attachment PUT)', async () => {
  const sp = (await call('GET', '/wiki/api/v2/spaces?keys=ENG')).body.results[0];
  assert.equal(sp.key, 'ENG');
  const created = await call('POST', '/wiki/api/v2/pages', { spaceId: sp.id, status: 'current', title: 'Board export', parentId: String(home), body: { representation: 'storage', value: '<p>Hello <ac:structured-macro ac:name="status"><ac:parameter ac:name="title">DONE</ac:parameter><ac:parameter ac:name="colour">Green</ac:parameter></ac:structured-macro></p>' } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id;
  assert.match(created.body._links.webui, new RegExp(`/pages/${id}/`));
  const dup = await call('POST', '/wiki/api/v2/pages', { spaceId: sp.id, status: 'current', title: 'Board export', body: { representation: 'storage', value: '' } });
  assert.equal(dup.status, 400);
  assert.match(dup.body.errors[0].title, /title/i);
  assert.match(dup.body.errors[0].title, /exist/i);
  const got = (await call('GET', `/wiki/api/v2/pages/${id}?body-format=storage`)).body;
  assert.match(got.body.storage.value, /ac:name="status"/);
  const put = await call('PUT', `/wiki/api/v2/pages/${id}`, { id, status: 'current', title: 'Board export', body: { representation: 'storage', value: '<p>v2</p>' }, version: { number: got.version.number + 1, message: 'sync' } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const bad = await call('PUT', `/wiki/api/v2/pages/${id}`, { id, status: 'current', title: 'Board export', body: { representation: 'storage', value: '<p>x</p>' }, version: { number: 1 } });
  assert.equal(bad.status, 409);
  const search = (await call('GET', `/wiki/rest/api/search?cql=${encodeURIComponent('type=page AND space="ENG" AND title ~ "board" ORDER BY lastmodified DESC')}`)).body;
  assert.equal(search.results[0].content.id, id);
  assert.ok(search.results[0].lastModified);
  const v1 = (await call('GET', `/wiki/rest/api/content/${id}?expand=body.storage,version,ancestors`)).body;
  assert.equal(v1.version.number, 2);
  assert.equal(v1.ancestors.at(-1).id, String(home));
  // attachments the way co-bord sends them
  for (const text of ['png1', 'png2']) {
    const form = new FormData();
    form.append('file', new Blob([text], { type: 'image/png' }), 'board.png');
    form.append('minorEdit', 'true');
    const r = await fetch(`${base}/wiki/rest/api/content/${id}/child/attachment`, { method: 'PUT', headers: { authorization: `Bearer ${admin}`, 'X-Atlassian-Token': 'no-check' }, body: form });
    assert.equal(r.status, 200);
  }
  const atts = (await call('GET', `/wiki/api/v2/pages/${id}/attachments`)).body.results;
  assert.equal(atts.length, 1);
  assert.equal(atts[0].version.number, 2);
  const dl = await fetch(`${base}/wiki/download/attachments/${id}/board.png`, { headers: { authorization: `Bearer ${admin}` } });
  assert.equal(await dl.text(), 'png2');
  // Basic auth with email and password works, as for Jira
  const basic = await fetch(`${base}/wiki/rest/api/user/current`, { headers: { authorization: `Basic ${Buffer.from('ada@x.io:password1').toString('base64')}` } });
  assert.equal((await basic.json()).displayName, 'Ada');
  assert.equal((await call('GET', '/wiki/rest/api/content/99999')).body.statusCode, 404);
  assert.equal((await call('GET', `/wiki/rest/api/search?cql=${encodeURIComponent('favourite = me')}`)).status, 400);
  assert.equal((await call('DELETE', `/wiki/api/v2/pages/${id}`)).status, 204);
});
