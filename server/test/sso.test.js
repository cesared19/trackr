// Single sign-on (sso.js) against a stand-in OpenID Connect provider: setup rules, linking existing people by
// verified email, allowed domains, creating accounts, tokens that must be refused, the browser binding, one-time codes,
// admins' test sign-in, and password sign-in for admins only without locking anyone out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockIdp } from './support/mockIdp.js';

process.env.TRACKR_DB = ':memory:';
const CLIENT_ID = 'trackr-test.apps.example', CLIENT_SECRET = 'very-secret-value';
const mock = await startMockIdp({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
process.env.TRACKR_TEST_GOOGLE_ISSUER = mock.issuer;
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession, createApiToken } = await import('../src/auth.js');
const { saveSettings } = await import('../src/settings.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada', headers = {}) => {
  const res = await fetch(base + path, { method, headers: { origin: base, 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${T[who]}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
};
/** Runs a whole sign-in as `claims`; returns where Trackr sent the browser at the end. */
async function signIn(claims, { tamper = {}, provider = 'google', returnTo, cookie: useCookie = true, as = null, test: isTest = false } = {}) {
  mock.next(claims, tamper);
  const s = await call('POST', `/rest/auth/1/sso/${provider}/start`, { returnTo, ...(isTest ? { test: true } : {}) }, as);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const cookie = s.headers.get('set-cookie').split(';')[0];
  const atIdp = await fetch(s.body.url, { redirect: 'manual' });
  const back = new URL(atIdp.headers.get('location'));
  const r = await fetch(base + back.pathname + back.search, { redirect: 'manual', headers: useCookie ? { cookie } : {} });
  assert.equal(r.status, 303);
  const loc = new URL(r.headers.get('location'), base);
  return { loc, code: loc.searchParams.get('sso'), error: loc.searchParams.get('ssoError'), test: loc.searchParams.get('ssoTest'), callback: back, cookie, setCookie: r.headers.get('set-cookie') };
}
const exchange = (code) => call('POST', '/rest/auth/1/sso/exchange', { code }, null);

before(async () => {
  const add = (email, name, role, pw = 'password1') => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, pw ? hashPassword(pw) : '', role).lastInsertRowid);
  ID.ada = add('ada@acme.com', 'Ada', 'admin'); T.ada = createSession(ID.ada);
  ID.bob = add('Bob@Acme.com', 'Bob', 'member'); T.bob = createSession(ID.bob);
  ID.old = add('old@acme.com', 'Old', 'member');
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(ID.old);
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  saveSettings({ appUrl: base });
});
after(async () => { server.close(); await mock.close(); });

test('setting up Google: checks, and the secret is never sent back or stored in the clear', async () => {
  const none = await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: true, clientId: CLIENT_ID });
  assert.equal(none.status, 400);
  assert.match(none.body.errors.clientSecret, /client secret/);
  const open = await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, autoCreate: true });
  assert.match(open.body.errors.autoCreate, /allowed domains/);
  assert.equal((await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { allowedDomains: 'not a domain' })).status, 400);
  const ok = await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: true, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, allowedDomains: '@Acme.com' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const g = ok.body.providers.find((p) => p.id === 'google');
  assert.deepEqual([g.enabled, g.ready, g.hasClientSecret, g.allowedDomains], [true, true, true, ['acme.com']]);
  assert.equal(g.redirectUri, `${base}/auth/callback/google`);
  assert.ok(!JSON.stringify(ok.body).includes(CLIENT_SECRET));
  assert.ok(!db.prepare('SELECT client_secret_enc FROM sso_providers WHERE id = ?').get('google').client_secret_enc.includes(CLIENT_SECRET));
  assert.equal((await call('GET', '/rest/trackr/1.0/sign-in', null, 'bob')).status, 403, 'admins only');
  const cfg = await call('GET', '/rest/auth/1/config', null, null);
  assert.deepEqual(cfg.body.sso, [{ id: 'google', label: 'Google' }]);
});

test('an existing person signs in with Google: linked by verified email, then by the account', async () => {
  const r = await signIn({ sub: 'g-bob', email: 'bob@acme.com', email_verified: true, hd: 'acme.com', name: 'Bob B' }, { returnTo: '/projects' });
  assert.ok(r.code, r.error);
  assert.equal(r.loc.pathname, '/login');
  assert.equal(r.loc.searchParams.get('next'), '/projects');
  assert.match(r.setCookie, /trackr_sso=;.*Max-Age=0/, 'the flow cookie is cleared');
  const ex = await exchange(r.code);
  assert.equal(ex.status, 200);
  assert.equal(ex.body.user.displayName, 'Bob');
  assert.ok(Array.isArray(ex.body.user.features), 'same answer as a password sign-in');
  T.bobSso = ex.body.session.value;
  assert.equal((await call('GET', '/rest/api/2/myself', null, 'bobSso')).body.emailAddress, 'Bob@Acme.com');
  assert.equal((await exchange(r.code)).status, 400, 'the code works once');
  // next time the account itself is enough, even with a new email at Google
  const again = await signIn({ sub: 'g-bob', email: 'robert@acme.com', email_verified: true, hd: 'acme.com' });
  assert.equal((await exchange(again.code)).body.user.displayName, 'Bob');
  const people = await call('GET', '/rest/api/2/user/search?query=bob');
  assert.deepEqual(people.body[0].signIn.map((i) => [i.provider, i.email]), [['google', 'robert@acme.com']]);
});

test('who is refused', async () => {
  const cases = [
    [{ sub: 'x1', email: 'eve@gmail.com', email_verified: true }, /Use your acme.com Google account/],
    [{ sub: 'x2', email: 'eve@other.com', email_verified: true, hd: 'other.com' }, /Use your acme.com Google account/],
    [{ sub: 'x3', email: 'ada@acme.com', email_verified: false, hd: 'acme.com' }, /no verified email/],
    [{ sub: 'x4', email: 'new@acme.com', email_verified: true, hd: 'acme.com' }, /no Trackr account for new@acme.com/],
    [{ sub: 'x5', email: 'old@acme.com', email_verified: true, hd: 'acme.com' }, /deactivated/],
  ];
  for (const [claims, msg] of cases) {
    const r = await signIn(claims);
    assert.equal(r.code, null);
    assert.match(r.error, msg);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM identities WHERE subject LIKE 'x%'").get().n, 0, 'nothing linked');
});

test('tokens and flows that must not work', async () => {
  const good = { sub: 'g-ada', email: 'ada@acme.com', email_verified: true, hd: 'acme.com' };
  for (const [tamper, msg] of [[{ aud: true }, /another application/], [{ expired: true }, /expired/], [{ nonce: true }, /doesn't belong/], [{ forged: true }, /signature/], [{ iss: true }, /comes from/]]) {
    const r = await signIn(good, { tamper });
    assert.equal(r.code, null, JSON.stringify(tamper));
    assert.match(r.error, msg);
  }
  // the callback only counts in the browser that started the sign-in
  assert.match((await signIn(good, { cookie: false })).error, /from this browser/);
  // a state is used once
  const r = await signIn(good);
  assert.ok(r.code);
  const replay = await fetch(base + r.callback.pathname + r.callback.search, { redirect: 'manual', headers: { cookie: r.cookie } });
  assert.match(decodeURIComponent(replay.headers.get('location')), /expired/);
  // only paths on this server to come back to
  assert.equal((await signIn(good, { returnTo: '//evil.example/x' })).loc.searchParams.get('next'), '/');
  assert.equal((await call('POST', '/rest/auth/1/sso/nope/start', {}, null)).status, 404);
  // a code that was never issued
  assert.equal((await exchange('made-up')).status, 400);
});

test('creating accounts for the allowed domain, with the chosen user type', async () => {
  const type = db.prepare("SELECT id FROM user_types WHERE name = 'Stakeholder'").get().id;
  await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { autoCreate: true, userTypeId: String(type) });
  const r = await signIn({ sub: 'g-cy', email: 'cy@acme.com', email_verified: true, hd: 'acme.com', given_name: 'Cy', family_name: 'Young' });
  const ex = await exchange(r.code);
  assert.equal(ex.status, 200);
  assert.equal(ex.body.user.displayName, 'Cy Young');
  assert.equal(ex.body.user.userType.name, 'Stakeholder');
  const u = db.prepare("SELECT * FROM users WHERE email = 'cy@acme.com'").get();
  assert.equal(u.password_hash, '', 'no password');
  assert.equal(u.role, 'member');
  const log = (await call('GET', '/rest/trackr/1.0/sign-in')).body.log;
  assert.deepEqual(log.slice(0, 1).map((l) => [l.outcome, l.email, l.user]), [['created', 'cy@acme.com', 'Cy Young']]);
  assert.ok(log.some((l) => l.outcome === 'refused' && /no Trackr account/.test(l.detail)));
  assert.ok(log.some((l) => l.outcome === 'linked'));
});

test("an admin's test sign-in reports what came back and signs nobody in", async () => {
  const before = db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
  const r = await signIn({ sub: 'g-zed', email: 'zed@other.com', email_verified: true, hd: 'other.com' }, { as: 'ada', test: true });
  assert.equal(r.loc.pathname, '/admin/sign-in');
  const res = await call('GET', `/rest/trackr/1.0/sign-in/test/${r.test}`);
  assert.deepEqual([res.body.ok, res.body.email, res.body.domain, res.body.allowed], [true, 'zed@other.com', 'other.com', false]);
  assert.match(res.body.wouldBe, /refused/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, before);
  assert.equal((await call('POST', '/rest/auth/1/sso/google/start', { test: true }, 'bob')).status, 403);
});

test('password sign-in for admins only: never a lock-out; API tokens keep working', async () => {
  const login = (email, password) => call('POST', '/rest/auth/1/session', { email, password }, null);
  assert.equal((await login('Bob@Acme.com', 'password1')).status, 200);
  assert.equal((await call('PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'admins' })).status, 200);
  const bob = await login('Bob@Acme.com', 'password1');
  assert.equal(bob.status, 403);
  assert.match(bob.body.errorMessages[0], /organization's account/);
  assert.equal((await login('ada@acme.com', 'password1')).status, 200, 'admins keep their password');
  const basic = (u, p) => call('GET', '/rest/api/2/myself', null, null, { authorization: `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}` });
  assert.equal((await basic('Bob@Acme.com', 'password1')).status, 401);
  const { token } = createApiToken(ID.bob, 'ci');
  assert.equal((await basic('Bob@Acme.com', token)).status, 200);
  assert.equal((await call('POST', '/rest/auth/1/register', { email: 'z@acme.com', displayName: 'Z', password: 'password9' }, null)).status, 403);
  assert.equal((await call('GET', '/rest/auth/1/config', null, null)).body.passwordSignIn, 'admins');
  // turning Google off now would leave nobody but admins able to sign in
  const off = await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: false });
  assert.match(off.body.errors.enabled, /password sign-in back on/);
  // the general settings page can't switch it either
  await call('PUT', '/rest/setup/1.0/settings', { passwordSignIn: 'everyone' });
  assert.equal((await call('GET', '/rest/trackr/1.0/sign-in')).body.passwordSignIn, 'admins');
  await call('PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'everyone' });
  assert.equal((await login('Bob@Acme.com', 'password1')).status, 200);
});

test('admins-only passwords need an admin with a password and a provider', async () => {
  db.prepare("UPDATE users SET password_hash = '' WHERE id = ?").run(ID.ada);
  const r = await call('PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'admins' });
  assert.match(r.body.errors.passwordSignIn, /administrator needs a password/);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword('password1'), ID.ada);
  await call('PUT', '/rest/trackr/1.0/sign-in/providers/google', { enabled: false });
  assert.match((await call('PUT', '/rest/trackr/1.0/sign-in/password', { passwordSignIn: 'admins' })).body.errors.passwordSignIn, /provider first/);
  assert.equal((await call('POST', '/rest/auth/1/sso/google/start', {}, null)).status, 400, 'turned off');
});

test('any other OpenID Connect provider through the same settings; unlinking', async () => {
  const s = await call('PUT', '/rest/trackr/1.0/sign-in/providers/oidc', { enabled: true, label: 'Acme SSO', issuer: mock.issuer, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, allowedDomains: 'acme.com' });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.deepEqual((await call('GET', '/rest/auth/1/config', null, null)).body.sso, [{ id: 'oidc', label: 'Acme SSO' }]);
  // here the domain comes from the email address
  assert.match((await signIn({ sub: 'o-1', email: 'bob@elsewhere.com', email_verified: true }, { provider: 'oidc' })).error, /Use your acme.com Acme SSO account/);
  const r = await signIn({ sub: 'o-bob', email: 'bob@acme.com', email_verified: true }, { provider: 'oidc' });
  assert.equal((await exchange(r.code)).body.user.displayName, 'Bob');
  const un = await call('DELETE', `/rest/trackr/1.0/sign-in/identities/${ID.bob}/oidc`);
  assert.deepEqual(un.body.identities.map((i) => i.provider), ['google']);
});

test('apps: system-browser sign-in hands a code to the app, good only with the app\'s verifier', async () => {
  const crypto = await import('node:crypto');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  /** The app opens /auth/sso/…/app in the system browser; returns the deep link the page hands back. */
  const appSignIn = async (claims, ch = challenge) => {
    mock.next(claims);
    const s = await fetch(`${base}/auth/sso/oidc/app?challenge=${ch}&returnTo=/issues`, { redirect: 'manual' });
    if (s.status !== 302) return { status: s.status, html: await s.text() };
    const cookie = s.headers.get('set-cookie').split(';')[0];
    const back = new URL((await fetch(s.headers.get('location'), { redirect: 'manual' })).headers.get('location'));
    const page = await fetch(base + back.pathname + back.search, { headers: { cookie } });
    const html = await page.text();
    const link = new URL(html.match(/href="([^"]+)"/)[1].replace(/&amp;/g, '&'));
    return { status: page.status, html, link, code: link.searchParams.get('code'), error: link.searchParams.get('error') };
  };
  const bob = { sub: 'o-bob', email: 'bob@acme.com', email_verified: true };
  const r = await appSignIn(bob);
  assert.equal(r.link.protocol, 'trackr:');
  assert.equal(r.link.searchParams.get('next'), '/issues');
  assert.match(r.html, /Going back to the Trackr app/);
  const sessions = db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
  const stolen = await call('POST', '/rest/auth/1/sso/exchange', { code: r.code, verifier: 'not-the-app' }, null);
  assert.equal(stolen.status, 400);
  assert.match(stolen.body.errorMessages[0], /another app/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, sessions, 'no session made');
  // a web-style exchange (no verifier) doesn't work for an app's code either
  const r2 = await appSignIn(bob);
  assert.equal((await exchange(r2.code)).status, 400);
  const r3 = await appSignIn(bob);
  const ok = await call('POST', '/rest/auth/1/sso/exchange', { code: r3.code, verifier }, null);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.displayName, 'Bob');
  // refusals and old apps go back to the app with the reason
  const refused = await appSignIn({ sub: 'o-z', email: 'z@elsewhere.com', email_verified: true });
  assert.match(refused.error, /Use your acme.com/);
  const old = await appSignIn(bob, 'short');
  assert.equal(old.status, 400);
  assert.match(old.html, /trackr:\/\/signed-in\?error=Update\+the\+Trackr\+app/);
});
