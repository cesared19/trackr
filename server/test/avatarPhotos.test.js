// Profile photos (avatarPhotos.js): upload your own, only images, size limit, served at an unguessable address that
// changes with each photo, used in user data and Jira's avatarUrls; admins can change others', and it's logged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${T[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let parsed = text; try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, body: parsed, headers: res.headers };
};
// a 1×1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const dataUrl = (buf, type = 'image/png') => `data:${type};base64,${buf.toString('base64')}`;

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['bob', 'member'], ['cy', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k, hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('upload your own photo; it shows in user data and is served without signing in', async () => {
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'bob')).body.avatarImage, null);
  const r = await call('PUT', '/rest/api/2/myself/avatar', { image: dataUrl(PNG) }, 'bob');
  assert.equal(r.status, 200);
  assert.match(r.body.avatarImage, new RegExp(`^/avatar/${ID.bob}/photo/[0-9a-f]{24}$`));
  assert.ok(r.body.avatarUrls['48x48'].endsWith(r.body.avatarImage)); // Jira clients get the photo too
  const img = await fetch(base + r.body.avatarImage);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('cache-control'), /immutable/);
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);
  // others see it in search results and on issues
  const found = (await call('GET', '/rest/api/2/user/search?query=bob', null, 'cy')).body.find((u) => u.accountId === String(ID.bob));
  assert.equal(found.avatarImage, r.body.avatarImage);
});

test('a wrong key, a non-image or a too-large file is refused; a new photo gets a new address', async () => {
  const first = (await call('GET', '/rest/api/2/myself', null, 'bob')).body.avatarImage;
  assert.equal((await fetch(`${base}/avatar/${ID.bob}/photo/000000000000000000000000`)).status, 404);
  assert.equal((await call('PUT', '/rest/api/2/myself/avatar', { image: dataUrl(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml') }, 'bob')).status, 400);
  assert.equal((await call('PUT', '/rest/api/2/myself/avatar', { image: dataUrl(Buffer.from('GIF89a......')) }, 'bob')).status, 400); // says PNG, isn't
  assert.equal((await call('PUT', '/rest/api/2/myself/avatar', { image: dataUrl(Buffer.concat([PNG, Buffer.alloc(600 * 1024)])) }, 'bob')).status, 400);
  assert.equal((await call('PUT', '/rest/api/2/myself/avatar', { image: 'not a data url' }, 'bob')).status, 400);
  const second = (await call('PUT', '/rest/api/2/myself/avatar', { image: dataUrl(PNG) }, 'bob')).body.avatarImage;
  assert.notEqual(second, first);
  assert.equal((await fetch(base + first)).status, 404); // the old address stops working
});

test('only admins change someone else\'s photo, and it is logged; removing goes back to initials', async () => {
  assert.equal((await call('PUT', `/rest/api/2/user/${ID.cy}/avatar`, { image: dataUrl(PNG) }, 'bob')).status, 403);
  assert.equal((await call('PUT', `/rest/api/2/user/${ID.cy}/avatar`, { image: dataUrl(PNG) })).status, 200);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok((await call('GET', '/rest/trackr/1.0/audit?category=People')).body.entries.some((e) => e.action === "Changed a person's photo" && e.target.includes('cy')));
  const r = await call('DELETE', '/rest/api/2/myself/avatar', null, 'cy');
  assert.equal(r.body.avatarImage, null);
  assert.match(r.body.avatarUrls['48x48'], /\/avatar\/\d+\.svg\?k=[\w-]{16}$/);
});
