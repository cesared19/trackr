// Live co-editing of Docs pages: the socket signs in with a Trackr token, one person fills an empty session, the session
// is saved, and publishing from it (or changing the page elsewhere) moves it on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { createDocsCollab } = await import('../src/docsCollab.js');
const Y = await import('yjs');
const { HocuspocusProvider } = await import('@hocuspocus/provider');

let server, base, collab, admin, member, outsider, pageId;
const call = async (method, path, body, token = admin) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error('timed out');
};
function join(token) {
  const doc = new Y.Doc();
  const events = { failed: null, stateless: [] };
  const provider = new HocuspocusProvider({
    url: `${base.replace('http', 'ws')}/rest/docs/1.0/collab`, name: `page.${pageId}`, document: doc, token,
    onAuthenticationFailed: ({ reason }) => { events.failed = reason; },
    onStateless: ({ payload }) => events.stateless.push(JSON.parse(payload)),
  });
  return { doc, provider, events };
}

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  admin = createSession(add('ada@x.io', 'Ada', 'admin'));
  member = createSession(add('bo@x.io', 'Bo', 'member'));
  const cyId = add('cy@x.io', 'Cy', 'member');
  outsider = createSession(cyId);
  const app = createApp();
  collab = createDocsCollab();
  server = app.listen(0);
  server.on('upgrade', (req, socket, head) => collab.upgrade(req, socket, head));
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/docs/1.0/spaces', { key: 'LIVE', name: 'Live' });
  pageId = (await call('POST', '/rest/docs/1.0/pages', { spaceKey: 'LIVE', title: 'Plan', body: '<p>Start</p>' })).body.id;
  // Cy may see the page but not edit it
  await call('PUT', `/rest/docs/1.0/pages/${pageId}/restrictions`, { edit: ['1', '2'] });
});
after(async () => { await collab.close(); server.close(); });

test('the socket needs a token of someone who may edit the page', async () => {
  for (const token of ['nope', outsider]) {
    const p = join(token);
    await until(() => p.events.failed);
    p.provider.destroy();
  }
});

test('one person fills an empty session; the others see it; it is saved and listed', async () => {
  const a = join(admin);
  const b = join(member);
  await until(() => a.provider.isSynced && b.provider.isSynced);
  a.provider.sendStateless(JSON.stringify({ type: 'claim-seed' }));
  b.provider.sendStateless(JSON.stringify({ type: 'claim-seed' }));
  await until(() => a.events.stateless.length + b.events.stateless.length >= 1);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(a.events.stateless.length + b.events.stateless.length, 1, 'only one may fill it');
  const seeder = a.events.stateless.length ? a : b;
  seeder.doc.transact(() => { seeder.doc.getText('title').insert(0, 'Plan'); seeder.doc.getMap('meta').set('seeded', true); });
  const other = seeder === a ? b : a;
  await until(() => other.doc.getText('title').toString() === 'Plan');
  other.doc.getText('title').insert(4, ' v2');
  await until(() => seeder.doc.getText('title').toString() === 'Plan v2');
  const view = await call('GET', `/rest/docs/1.0/pages/${pageId}?body=true`, null, outsider);
  assert.deepEqual(view.body.liveEditors.map((u) => u.displayName).sort(), ['Ada', 'Bo']);

  // publishing from the session moves everyone's base version on
  const published = await call('PUT', `/rest/docs/1.0/pages/${pageId}`, { title: 'Plan v2', body: '<p>Start, edited</p>', baseVersion: 1, fromEditor: true });
  assert.equal(published.body.version, 2);
  await until(() => a.doc.getMap('meta').get('version') === 2 && b.doc.getMap('meta').get('version') === 2);
  assert.equal(a.doc.getMap('meta').get('publishedBy'), 'Ada');

  a.provider.destroy(); b.provider.destroy();
  await until(() => db.prepare('SELECT base_version FROM doc_collab WHERE page_id = ?').get(pageId)?.base_version === 2);
});

test('a page changed elsewhere while nobody edits starts a fresh session', async () => {
  await until(() => !collab.hocuspocus.documents.has(`page.${pageId}`));
  await call('PUT', `/rest/docs/1.0/pages/${pageId}`, { body: '<p>From the API</p>', baseVersion: 2 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM doc_collab WHERE page_id = ?').get(pageId).n, 0);
  const a = join(admin);
  await until(() => a.provider.isSynced);
  assert.equal(a.doc.getMap('meta').get('seeded'), undefined);
  assert.equal(a.doc.getMap('meta').get('version'), 3);
  a.provider.destroy();
});
