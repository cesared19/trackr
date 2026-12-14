// Docs space permissions (docs.js): open, limited and private spaces; viewer, editor and admin roles for people and
// groups; a linked project's members; guests; and that hidden spaces stay hidden everywhere (Docs API, search,
// Confluence API, invitations).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { saveSettings } = await import('../src/settings.js');

let server, base;
const T = {}, ID = {}, PAGE = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${T[who]}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const D = '/rest/docs/1.0';
const spaceKeys = async (who) => (await call('GET', `${D}/spaces`, null, who)).body.map((s) => s.key).sort();

before(async () => {
  const add = (email, name, role, guest = 0) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role, is_guest) VALUES (?,?,?,?,?)')
    .run(email, name, hashPassword('password1'), role, guest).lastInsertRowid);
  // ada: Trackr admin; sam: makes the spaces; vic, eve, gil: people; pat: member of the PRJ project; gus: a guest
  for (const [k, role, guest] of [['ada', 'admin'], ['sam', 'member'], ['vic', 'member'], ['eve', 'member'], ['gil', 'member'], ['pat', 'member'], ['gus', 'member', 1]]) {
    ID[k] = add(`${k}@acme.com`, k[0].toUpperCase() + k.slice(1), role, guest ? 1 : 0);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  saveSettings({ appUrl: base });
  await call('POST', '/rest/api/2/project', { key: 'PRJ', name: 'Project', access: 'private', leadAccountId: String(ID.ada) });
  await call('PUT', `/rest/trackr/1.0/project/PRJ/access/members/${ID.pat}`, { role: 'member' });
  ID.group = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Writers', kind: 'group' })).body.id;
  await call('PUT', `/rest/trackr/1.0/groups/${ID.group}/members/${ID.gil}`);
  for (const [key, access] of [['OPEN', 'open'], ['LIM', 'limited'], ['PRIV', 'private']]) {
    const r = await call('POST', `${D}/spaces`, { key, name: `${key} space`, access }, 'sam');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const page = await call('POST', `${D}/pages`, { spaceKey: key, title: `Plans in ${key}`, body: '<p>zebra secret plans</p>' }, 'sam');
    assert.equal(page.status, 201, JSON.stringify(page.body));
    PAGE[key] = page.body.id;
  }
});
after(() => server.close());

test('the access level sets what everyone else may do: open edits, limited reads, private hides', async () => {
  assert.deepEqual(await spaceKeys('vic'), ['LIM', 'OPEN']);
  assert.deepEqual(await spaceKeys('sam'), ['LIM', 'OPEN', 'PRIV'], 'the creator is an admin');
  assert.deepEqual(await spaceKeys('ada'), ['LIM', 'OPEN', 'PRIV'], 'Trackr admins see everything');
  const lim = (await call('GET', `${D}/spaces/LIM`, null, 'vic')).body;
  assert.deepEqual([lim.access, lim.myRole, lim.canEdit], ['limited', 'viewer', false]);
  // open: edit; limited: read and comment, not edit or create
  assert.equal((await call('PUT', `${D}/pages/${PAGE.OPEN}`, { title: 'Open plans', body: '<p>edited</p>', version: 2 }, 'vic')).status, 200);
  assert.equal((await call('GET', `${D}/pages/${PAGE.LIM}`, null, 'vic')).status, 200);
  assert.equal((await call('POST', `${D}/pages/${PAGE.LIM}/comments`, { body: 'Looks good' }, 'vic')).status, 201);
  assert.equal((await call('PUT', `${D}/pages/${PAGE.LIM}`, { title: 'Nope', body: '<p>x</p>', version: 1 }, 'vic')).status, 403);
  const create = await call('POST', `${D}/pages`, { spaceKey: 'LIM', title: 'Mine' }, 'vic');
  assert.equal(create.status, 403);
  assert.match(create.body.errorMessages?.[0] ?? create.body.message ?? JSON.stringify(create.body), /can read LIM space but not write/);
  const page = (await call('GET', `${D}/pages/${PAGE.LIM}`, null, 'vic')).body;
  assert.equal(page.canEdit, false, 'the page says so, for the UI');
  // private: 404 everywhere, as if it didn't exist
  for (const path of [`${D}/spaces/PRIV`, `${D}/spaces/PRIV/tree`, `${D}/spaces/PRIV/access`, `${D}/pages/${PAGE.PRIV}`, `${D}/pages/${PAGE.PRIV}/comments`]) {
    assert.equal((await call('GET', path, null, 'vic')).status, 404, path);
  }
  assert.equal((await call('POST', `${D}/pages`, { spaceKey: 'PRIV', title: 'Sneaky' }, 'vic')).status, 404);
  assert.equal((await call('POST', `${D}/pages/${PAGE.OPEN}/move`, { spaceKey: 'PRIV' }, 'vic')).status, 404, 'no moving pages into it');
  assert.equal((await call('POST', `${D}/pages/${PAGE.PRIV}/copy`, { spaceKey: 'OPEN' }, 'vic')).status, 404, 'or copying out of it');
  const hits = (await call('GET', `${D}/search?q=plans`, null, 'vic')).body;
  assert.deepEqual((hits.results ?? hits).map((p) => p.spaceKey ?? p.space?.key).sort(), ['LIM', 'OPEN']);
});

test('the Confluence API hides private spaces too', async () => {
  const v1 = (await call('GET', '/wiki/rest/api/space', null, 'vic')).body.results.map((s) => s.key).sort();
  assert.deepEqual(v1, ['LIM', 'OPEN']);
  const v2 = (await call('GET', '/wiki/api/v2/spaces', null, 'vic')).body.results.map((s) => s.key).sort();
  assert.deepEqual(v2, ['LIM', 'OPEN']);
  assert.equal((await call('GET', '/wiki/rest/api/space/PRIV', null, 'vic')).status, 404);
  assert.equal((await call('GET', `/wiki/rest/api/content/${PAGE.PRIV}`, null, 'vic')).status, 404);
  assert.equal((await call('GET', '/wiki/rest/api/space/PRIV', null, 'sam')).status, 200);
  const cql = (await call('GET', `/wiki/rest/api/search?cql=${encodeURIComponent('text ~ "zebra"')}`, null, 'vic')).body;
  assert.ok(!JSON.stringify(cql).includes('Plans in PRIV'));
});

test('people and groups get roles; the higher one wins; only admins manage access', async () => {
  assert.equal((await call('PUT', `${D}/spaces/PRIV/access/members/${ID.vic}`, { role: 'viewer' }, 'vic')).status, 404, 'not even visible to vic');
  assert.equal((await call('PUT', `${D}/spaces/LIM/access`, { access: 'open' }, 'vic')).status, 403);
  let r = await call('PUT', `${D}/spaces/PRIV/access/members/${ID.vic}`, { role: 'viewer' }, 'sam');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.members.map((m) => [m.displayName, m.spaceRole]), [['Vic', 'viewer']]);
  assert.equal((await call('GET', `${D}/pages/${PAGE.PRIV}`, null, 'vic')).status, 200);
  assert.equal((await call('PUT', `${D}/pages/${PAGE.PRIV}`, { title: 'x', body: '<p>x</p>', version: 1 }, 'vic')).status, 403);
  assert.equal((await call('PUT', `${D}/spaces/PRIV/access/members/${ID.vic}`, { role: 'owner' }, 'sam')).status, 400);
  // a group's role reaches its members
  r = await call('PUT', `${D}/spaces/PRIV/access/groups/${ID.group}`, { role: 'editor' }, 'sam');
  assert.deepEqual(r.body.groups.map((g) => [g.name, g.spaceRole]), [['Writers', 'editor']]);
  assert.equal((await call('POST', `${D}/pages`, { spaceKey: 'PRIV', title: 'By Gil' }, 'gil')).status, 201);
  // in a limited space, viewer from the default + editor from a role = editor
  await call('PUT', `${D}/spaces/LIM/access/members/${ID.eve}`, { role: 'editor' }, 'sam');
  assert.equal((await call('GET', `${D}/spaces/LIM`, null, 'eve')).body.myRole, 'editor');
  // an admin member runs the space: settings and access, not deleting others' access to her
  await call('PUT', `${D}/spaces/PRIV/access/members/${ID.eve}`, { role: 'admin' }, 'sam');
  assert.equal((await call('PUT', `${D}/spaces/PRIV`, { description: 'Run by Eve' }, 'eve')).status, 200);
  assert.equal((await call('PUT', `${D}/spaces/PRIV`, { description: 'Vic was here' }, 'vic')).status, 403);
  // removing access hides the space again
  await call('DELETE', `${D}/spaces/PRIV/access/members/${ID.vic}`, null, 'eve');
  assert.equal((await call('GET', `${D}/spaces/PRIV`, null, 'vic')).status, 404);
  assert.deepEqual(await spaceKeys('vic'), ['LIM', 'OPEN']);
});

test("a space linked to a project lets in the project's own members", async () => {
  const r = await call('POST', `${D}/spaces`, { key: 'PDOC', name: 'Project docs', access: 'private', projectKey: 'PRJ' }, 'ada');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await call('GET', `${D}/spaces/PDOC`, null, 'pat')).body.myRole, 'editor', 'project member → editor');
  assert.equal((await call('GET', `${D}/spaces/PDOC`, null, 'vic')).status, 404);
  // you can only link a project you can see
  assert.equal((await call('POST', `${D}/spaces`, { key: 'MINE', name: 'Mine', projectKey: 'PRJ' }, 'vic')).status, 400);
  assert.equal((await call('PUT', `${D}/spaces/OPEN`, { projectKey: 'PRJ' }, 'sam')).status, 400);
});

test('guests see only the spaces they are given, and cannot make new ones', async () => {
  assert.deepEqual(await spaceKeys('gus'), [], 'no default role, not even in open spaces');
  assert.equal((await call('GET', `${D}/pages/${PAGE.OPEN}`, null, 'gus')).status, 404);
  assert.equal((await call('POST', `${D}/spaces`, { key: 'GUS', name: 'Gus' }, 'gus')).status, 403);
  await call('PUT', `${D}/spaces/OPEN/access/members/${ID.gus}`, { role: 'viewer' }, 'sam');
  assert.deepEqual(await spaceKeys('gus'), ['OPEN']);
  assert.equal((await call('GET', `${D}/pages/${PAGE.OPEN}`, null, 'gus')).status, 200);
  assert.equal((await call('POST', `${D}/pages`, { spaceKey: 'OPEN', title: 'Guest page' }, 'gus')).status, 403);
});

test('invitations can give a role in a space; only its admins can', async () => {
  const no = await call('POST', '/rest/trackr/1.0/invitations', { emails: 'x@partner.io', kind: 'guest', spaces: [{ key: 'PRIV', role: 'editor' }] }, 'vic');
  assert.equal(no.status, 400, JSON.stringify(no.body));
  const r = await call('POST', '/rest/trackr/1.0/invitations', { emails: 'gwen@partner.io', kind: 'guest', spaces: [{ key: 'PRIV', role: 'editor' }] }, 'ada');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.sent[0].spaces, [{ key: 'PRIV', name: 'PRIV space', role: 'editor' }]);
  const token = JSON.parse(db.prepare("SELECT payload FROM outbox WHERE target = 'gwen@partner.io'").get().payload).text.match(/\/invite\/([\w-]+)/)[1];
  const ok = await call('POST', `/rest/auth/1/invitations/${token}/accept`, { displayName: 'Gwen', password: 'password9' }, null);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  T.gwen = ok.body.session.value;
  assert.deepEqual(await spaceKeys('gwen'), ['PRIV']);
  assert.equal((await call('POST', `${D}/pages`, { spaceKey: 'PRIV', title: 'By Gwen' }, 'gwen')).status, 201);
});
