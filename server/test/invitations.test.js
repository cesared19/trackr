// Invitations (invitations.js): members and guests invited by email with project roles, groups and a user type;
// what a guest sees; who may invite whom; the link's life (used once, replaced, withdrawn, expired); accepting with
// Google when the Google account has the invited address.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockIdp } from './support/mockIdp.js';

process.env.TRACKR_DB = ':memory:';
const CLIENT_ID = 'inv-test.apps.example', CLIENT_SECRET = 'inv-secret';
const mock = await startMockIdp({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
process.env.TRACKR_TEST_GOOGLE_ISSUER = mock.issuer;
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { saveSettings } = await import('../src/settings.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada', headers = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
/** The token in the last invitation email sent to this address. */
const tokenFor = (email) => {
  const row = db.prepare("SELECT payload FROM outbox WHERE kind = 'email' AND target = ? ORDER BY id DESC LIMIT 1").get(email);
  return JSON.parse(row.payload).text.match(/\/invite\/([\w-]+)/)[1];
};

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  for (const [k, role] of [['ada', 'admin'], ['lee', 'member'], ['mo', 'member']]) { ID[k] = add(`${k}@acme.com`, k[0].toUpperCase() + k.slice(1), role); T[k] = createSession(ID[k]); }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  saveSettings({ appUrl: base });
  await call('POST', '/rest/api/2/project', { key: 'SEC', name: 'Secret', access: 'private', leadAccountId: String(ID.lee) });
  await call('POST', '/rest/api/2/project', { key: 'PUB', name: 'Public', access: 'open' });
  for (const key of ['SEC', 'PUB']) await call('POST', '/rest/api/2/issue', { fields: { project: { key }, summary: `${key} one`, issuetype: { name: 'Task' } } });
  ID.team = (await call('POST', '/rest/trackr/1.0/groups', { name: 'Partners', kind: 'group' })).body.id;
  await call('POST', '/rest/api/2/filter', { name: 'Everyone sees', jql: 'ORDER BY created', shared: true });
});
after(async () => { server.close(); await mock.close(); });

test('an admin invites a guest to a project and a group; the email has the link', async () => {
  const r = await call('POST', '/rest/trackr/1.0/invitations', { emails: 'gina@partner.io', kind: 'guest', projects: [{ key: 'SEC', role: 'member' }], groupIds: [ID.team], message: 'Welcome aboard' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const inv = r.body.sent[0];
  assert.deepEqual([inv.email, inv.kind, inv.status, inv.projects[0].key, inv.projects[0].role, inv.groups[0].name], ['gina@partner.io', 'guest', 'pending', 'SEC', 'member', 'Partners']);
  assert.match(inv.link, /\/invite\/[\w-]{40,}$/, 'admins see the link, to pass it on without email');
  const mail = JSON.parse(db.prepare("SELECT payload FROM outbox WHERE target = 'gina@partner.io'").get().payload);
  assert.match(mail.subject, /Ada invited you to Trackr/);
  assert.match(mail.text, /Secret as a guest/);
  assert.match(mail.html, /Welcome aboard/);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM invitations').all()).includes(tokenFor('gina@partner.io')), 'only the hash is kept');
  assert.equal((await call('GET', '/rest/trackr/1.0/invitations')).body.invitations.length, 1);
});

test('accepting with a password: the guest sees exactly what they were given', async () => {
  const token = tokenFor('gina@partner.io');
  const info = await call('GET', `/rest/auth/1/invitations/${token}`, null, null);
  assert.deepEqual([info.body.email, info.body.kind, info.body.invitedBy, info.body.projects], ['gina@partner.io', 'guest', 'Ada', ['Secret']]);
  assert.equal((await call('POST', `/rest/auth/1/invitations/${token}/accept`, { displayName: 'Gina', password: 'short' }, null)).status, 400);
  const ok = await call('POST', `/rest/auth/1/invitations/${token}/accept`, { displayName: 'Gina Guest', password: 'password9' }, null);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  T.gina = ok.body.session.value;
  assert.equal(ok.body.user.guest, true);
  assert.equal(ok.body.user.userType.name, 'Guest');
  assert.ok(ok.body.user.features.includes('docs') && ok.body.user.features.includes('boards') && !ok.body.user.features.includes('whiteboards'));
  // the project and group she was given; not the open project everyone else gets
  assert.deepEqual((await call('GET', '/rest/api/2/project', null, 'gina')).body.map((p) => p.key), ['SEC']);
  assert.equal((await call('PUT', '/rest/api/2/issue/SEC-1', { fields: { summary: 'Edited by a guest' } }, 'gina')).status, 200, 'member role in SEC');
  assert.equal((await call('GET', '/rest/api/2/issue/PUB-1', null, 'gina')).status, 404);
  assert.equal((await call('GET', `/rest/api/2/search?jql=${encodeURIComponent('ORDER BY key')}`, null, 'gina')).body.total, 1);
  assert.equal((await call('GET', `/rest/trackr/1.0/groups/${ID.team}`)).body.members[0].displayName, 'Gina Guest');
  assert.deepEqual((await call('GET', '/rest/api/2/filter', null, 'gina')).body, [], '"everyone" filters are for members');
  // she finds the people of her project (Lee runs it, Ada is an admin), not everyone in the organization
  const found = (await call('GET', '/rest/api/2/user/search?query=', null, 'gina')).body.map((u) => u.displayName).sort();
  assert.deepEqual(found, ['Ada', 'Gina Guest', 'Lee']);
  assert.ok(!(await call('GET', '/rest/api/3/user/search?query=', null, 'gina')).body.some((u) => u.displayName === 'Mo'));
  // the same controls as anyone: giving her the open project's role works
  await call('PUT', `/rest/trackr/1.0/project/PUB/access/members/${ok.body.user.accountId}`, { role: 'viewer' });
  assert.equal((await call('GET', '/rest/api/2/issue/PUB-1', null, 'gina')).status, 200);
  // the link worked once
  assert.equal((await call('GET', `/rest/auth/1/invitations/${token}`, null, null)).status, 409);
  assert.equal((await call('GET', '/rest/auth/1/invitations/not-a-token', null, null)).status, 404);
  assert.equal((await call('POST', '/rest/auth/1/session', { email: 'gina@partner.io', password: 'password9' }, null)).status, 200);
});

test('a project admin invites guests to their own projects only, and without user types or groups', async () => {
  const r = await call('POST', '/rest/trackr/1.0/invitations', { emails: ['pat@partner.io'], kind: 'guest', projects: [{ key: 'SEC', role: 'viewer' }] }, 'lee');
  assert.equal(r.status, 201);
  assert.equal(r.body.sent[0].link, undefined, 'the link goes by email only');
  assert.equal((await call('POST', '/rest/trackr/1.0/invitations', { emails: 'x@partner.io', kind: 'guest', projects: [{ key: 'PUB', role: 'viewer' }] }, 'lee')).status, 403);
  assert.equal((await call('POST', '/rest/trackr/1.0/invitations', { emails: 'x@partner.io', kind: 'member', projects: [{ key: 'SEC', role: 'viewer' }] }, 'lee')).status, 403);
  assert.equal((await call('POST', '/rest/trackr/1.0/invitations', { emails: 'x@partner.io', kind: 'guest', projects: [{ key: 'SEC', role: 'viewer' }], groupIds: [ID.team] }, 'lee')).status, 403);
  assert.equal((await call('POST', '/rest/trackr/1.0/invitations', { emails: 'x@partner.io', kind: 'guest' }, 'mo')).status, 400, 'a guest needs something to see');
  // Mo doesn't see Lee's invitations; Lee does, and can withdraw it
  assert.equal((await call('GET', '/rest/trackr/1.0/invitations', null, 'mo')).body.invitations.length, 0);
  const mine = (await call('GET', '/rest/trackr/1.0/invitations', null, 'lee')).body.invitations;
  assert.deepEqual(mine.map((i) => i.email), ['pat@partner.io']);
  assert.equal((await call('DELETE', `/rest/trackr/1.0/invitations/${mine[0].id}`, null, 'mo')).status, 404);
  const token = tokenFor('pat@partner.io');
  assert.equal((await call('DELETE', `/rest/trackr/1.0/invitations/${mine[0].id}`, null, 'lee')).status, 204);
  assert.equal((await call('GET', `/rest/auth/1/invitations/${token}`, null, null)).status, 410, 'withdrawn');
});

test('members with a user type; existing people are skipped; resending replaces the link; expiry', async () => {
  const types = (await call('GET', '/rest/trackr/1.0/user-types')).body.types;
  const tester = types.find((t) => t.name === 'Tester');
  const r = await call('POST', '/rest/trackr/1.0/invitations', { emails: 'nia@acme.com, mo@acme.com, not-an-email', kind: 'member', userTypeId: tester.id });
  assert.deepEqual(r.body.sent.map((s) => s.email), ['nia@acme.com']);
  assert.deepEqual(r.body.skipped.map((s) => s.email), ['mo@acme.com', 'not-an-email']);
  assert.match(r.body.skipped[0].reason, /already has an account/);
  const first = tokenFor('nia@acme.com');
  const again = await call('POST', `/rest/trackr/1.0/invitations/${r.body.sent[0].id}/resend`);
  assert.equal(again.status, 200);
  assert.equal((await call('GET', `/rest/auth/1/invitations/${first}`, null, null)).status, 410, 'the old link is replaced');
  const second = tokenFor('nia@acme.com');
  const ok = await call('POST', `/rest/auth/1/invitations/${second}/accept`, { displayName: 'Nia', password: 'password9' }, null);
  assert.equal(ok.body.user.guest, undefined);
  assert.equal(ok.body.user.userType.name, 'Tester');
  T.nia = ok.body.session.value;
  assert.deepEqual((await call('GET', '/rest/api/2/project', null, 'nia')).body.map((p) => p.key), ['PUB'], 'members get open projects');
  // an expired one
  await call('POST', '/rest/trackr/1.0/invitations', { emails: 'old@partner.io', kind: 'guest', projects: [{ key: 'SEC', role: 'viewer' }] });
  db.prepare("UPDATE invitations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE email = 'old@partner.io'").run();
  assert.equal((await call('POST', `/rest/auth/1/invitations/${tokenFor('old@partner.io')}/accept`, { displayName: 'Old', password: 'password9' }, null)).status, 410);
});

test('accepting with Google: only the invited address, from any domain; guests keep passwords when others use SSO', async () => {
  await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: true, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, allowedDomains: 'acme.com' });
  await call('POST', '/rest/trackr/1.0/invitations', { emails: 'zoe@gmail.com', kind: 'guest', projects: [{ key: 'SEC', role: 'viewer' }] });
  const token = tokenFor('zoe@gmail.com');
  const run = async (claims) => {
    mock.next(claims);
    const s = await call('POST', '/rest/auth/1/sso/google/start', { invite: token }, null);
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(new URL(s.body.url).searchParams.get('hd'), null, "the account chooser isn't narrowed to acme.com");
    const cookie = s.headers?.get?.('set-cookie');
    void cookie;
    return s;
  };
  // drive the whole flow by hand (the cookie ties it to this "browser")
  const flow = async (claims) => {
    mock.next(claims);
    const res = await fetch(`${base}/rest/auth/1/sso/google/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invite: token }) });
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const { url } = await res.json();
    const back = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location'));
    const end = await fetch(base + back.pathname + back.search, { redirect: 'manual', headers: { cookie } });
    return new URL(end.headers.get('location'), base);
  };
  await run({ sub: 'z0', email: 'zoe@gmail.com', email_verified: true });
  const wrong = await flow({ sub: 'z1', email: 'someone@gmail.com', email_verified: true });
  assert.match(wrong.searchParams.get('ssoError'), /This invitation is for zoe@gmail.com/);
  const okUrl = await flow({ sub: 'z2', email: 'zoe@gmail.com', email_verified: true, name: 'Zoe Z' });
  const ex = await call('POST', '/rest/auth/1/sso/exchange', { code: okUrl.searchParams.get('sso') }, null);
  assert.equal(ex.status, 200, okUrl.toString());
  assert.deepEqual([ex.body.user.displayName, ex.body.user.guest], ['Zoe Z', true]);
  // with passwords for admins only, a guest still signs in with theirs (they have no organization account)
  await call('PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'admins' });
  assert.equal((await call('POST', '/rest/auth/1/session', { email: 'gina@partner.io', password: 'password9' }, null)).status, 200);
  assert.equal((await call('POST', '/rest/auth/1/session', { email: 'mo@acme.com', password: 'password1' }, null)).status, 403);
  await call('PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'everyone' });
});
