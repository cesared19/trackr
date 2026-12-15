// Docs blog posts and analytics (docs.js): posts live outside the page tree, newest first, and work through the
// Confluence API; page and space analytics count views per day, show readers to editors only, and respect access.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base;
const T = {}, ID = {}, P = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const D = '/rest/docs/1.0';

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['bob', 'member'], ['vi', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', `${D}/spaces`, { key: 'ENG', name: 'Engineering', access: 'limited' });
  await call('PUT', `${D}/spaces/ENG/access/members/${ID.bob}`, { role: 'editor' });
  P.page = (await call('POST', `${D}/pages`, { spaceKey: 'ENG', title: 'Runbook', body: '<p>Steps</p>' })).body.id;
});
after(() => server.close());

test('blog posts: outside the tree, newest first, titles may repeat, drafts stay with their author', async () => {
  const first = await call('POST', `${D}/pages`, { spaceKey: 'ENG', kind: 'blogpost', title: 'Weekly notes', body: '<p>Week 1</p>' }, 'bob');
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.type, 'blogpost');
  assert.match(first.body.url, /\/wiki\/spaces\/ENG\/blog\/\d+$/);
  P.post = first.body.id;
  db.prepare("UPDATE doc_pages SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(Number(P.post));
  const second = await call('POST', `${D}/pages`, { spaceKey: 'ENG', kind: 'blogpost', title: 'Weekly notes', body: '<p>Week 2</p>' }, 'bob');
  assert.equal(second.status, 201, 'the same title again is fine for posts');
  await call('POST', `${D}/pages`, { spaceKey: 'ENG', kind: 'blogpost', title: 'Unfinished', status: 'draft' }, 'bob');
  assert.equal((await call('POST', `${D}/pages`, { spaceKey: 'ENG', kind: 'blogpost', title: 'x' }, 'vi')).status, 403, 'viewers do not post');
  const tree = (await call('GET', `${D}/spaces/ENG/tree`)).body.map((p) => p.title);
  assert.ok(!tree.includes('Weekly notes'), 'not in the page tree');
  const blog = (await call('GET', `${D}/spaces/ENG/blog`, null, 'vi')).body;
  assert.deepEqual(blog.posts.map((p) => p.id), [second.body.id, P.post], 'newest first');
  assert.equal(blog.drafts.length, 0, "someone else's draft");
  assert.equal((await call('GET', `${D}/spaces/ENG/blog`, null, 'bob')).body.drafts.length, 1);
  const space = (await call('GET', `${D}/spaces/ENG`)).body;
  assert.deepEqual([space.pageCount, space.blogCount], [2, 2], 'home page and Runbook; two posts');
  assert.equal((await call('POST', `${D}/pages/${P.post}/move`, { parentId: P.page }, 'bob')).status, 400, 'posts do not go under pages');
  // comments and likes work as on pages
  assert.equal((await call('POST', `${D}/pages/${P.post}/comments`, { body: 'Nice week' }, 'vi')).status, 201);
});

test('the Confluence API knows blog posts', async () => {
  const v1 = (await call('GET', '/wiki/rest/api/content?spaceKey=ENG&type=blogpost')).body.results;
  assert.equal(v1.length, 2);
  assert.equal(v1[0].type, 'blogpost');
  assert.ok(!(await call('GET', '/wiki/rest/api/content?spaceKey=ENG&type=page')).body.results.some((c) => c.type === 'blogpost'));
  const made = (await call('POST', '/wiki/rest/api/content', { type: 'blogpost', title: 'From the API', space: { key: 'ENG' }, body: { storage: { value: '<p>Hi</p>', representation: 'storage' } } })).body;
  assert.equal(made.type, 'blogpost');
  const spaceId = (await call('GET', `${D}/spaces/ENG`)).body.id;
  const v2 = (await call('GET', `/wiki/api/v2/spaces/${spaceId}/blogposts`)).body.results.map((p) => p.title);
  assert.deepEqual(v2.sort(), ['From the API', 'Weekly notes', 'Weekly notes']);
  assert.equal((await call('GET', `/wiki/api/v2/blogposts/${made.id}`)).body.title, 'From the API');
  assert.ok(!(await call('GET', `/wiki/api/v2/spaces/${spaceId}/pages`)).body.results.some((p) => p.title === 'From the API'));
  const cql = (await call('GET', `/wiki/rest/api/content/search?cql=${encodeURIComponent('space = ENG AND type = blogpost')}`)).body.results;
  assert.equal(cql.length, 3);
});

test('page analytics: views per day and readers, readers for editors only', async () => {
  for (const who of ['ada', 'bob', 'bob', 'vi']) await call('GET', `${D}/pages/${P.page}`, null, who);
  await call('GET', `${D}/pages/${P.page}?view=false`, null, 'vi'); // the editor's own loads don't count
  const a = (await call('GET', `${D}/pages/${P.page}/analytics?days=7`, null, 'bob')).body;
  assert.deepEqual([a.views, a.viewers, a.daily.length], [4, 3, 7]);
  assert.equal(a.daily.at(-1).views, 4, 'today');
  assert.deepEqual(a.readers.map((r) => [r.user.displayName, r.views]).sort(), [['ada', 1], ['bob', 2], ['vi', 1]]);
  const asViewer = (await call('GET', `${D}/pages/${P.page}/analytics`, null, 'vi')).body;
  assert.equal(asViewer.views, 4);
  assert.equal(asViewer.readers, undefined, 'viewers see numbers, not names');
  // Confluence's analytics endpoints
  assert.deepEqual((await call('GET', `/wiki/rest/api/analytics/content/${P.page}/views`)).body, { id: Number(P.page), count: 4 });
  assert.equal((await call('GET', `/wiki/rest/api/analytics/content/${P.page}/viewers`)).body.count, 3);
});

test('space analytics: most read, contributors, and only pages the reader may see', async () => {
  await call('GET', `${D}/pages/${P.post}`, null, 'vi');
  const s = (await call('GET', `${D}/spaces/ENG/analytics`)).body;
  assert.equal(s.topPages[0].page.title, 'Runbook');
  assert.ok(s.topPages.some((t) => t.page.type === 'blogpost'));
  assert.ok(s.contributors.some((c) => c.user.displayName === 'bob'));
  assert.equal(s.views, 5);
  // a page restricted to Ada drops out of Vi's numbers
  await call('PUT', `${D}/pages/${P.page}/restrictions`, { view: [String(ID.ada)] });
  const vi = (await call('GET', `${D}/spaces/ENG/analytics`, null, 'vi')).body;
  assert.ok(!vi.topPages.some((t) => t.page.title === 'Runbook'));
  assert.equal(vi.views, 1);
  assert.equal((await call('GET', `${D}/pages/${P.page}/analytics`, null, 'vi')).status, 404);
});
