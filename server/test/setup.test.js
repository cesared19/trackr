import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
process.env.TRACKR_SETUP_CODE = 'ABCDE-12345';
process.env.TIMEZONE = 'Europe/Madrid'; // locked by the environment
const { createApp } = await import('../src/app.js');

let server, base;
// remote: as if the browser were elsewhere (a reverse proxy adds X-Forwarded-For)
// page: whether a local request names its page (Origin), as a browser does; a proxy here without X-Forwarded-For doesn't
const call = async (method, path, body, { token, remote = true, page = true } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(remote ? { 'x-forwarded-for': '203.0.113.7' } : page ? { origin: base } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(() => { server = createApp().listen(0); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

const setupBody = (extra = {}) => ({
  setupCode: 'abcde 12345',
  admin: { displayName: 'Ada Admin', email: 'ada@x.io', password: 'password1' },
  settings: { siteName: 'Acme Trackr', appUrl: 'https://trackr.acme.test/', allowSignup: false, timezone: 'Asia/Tokyo' },
  project: { name: 'Web Platform', key: 'web', type: 'scrum' },
  ...extra,
});

test('a new server asks for setup, with the code from far away but not on the same machine', async () => {
  let r = await call('GET', '/rest/setup/1.0/status');
  assert.equal(r.body.needsSetup, true);
  assert.equal(r.body.codeRequired, true);
  assert.equal(r.body.settings.timezone.locked, true);
  assert.equal(r.body.settings.timezone.value, 'Europe/Madrid');
  assert.equal(r.body.settings.smtpUrl.value, null);
  r = await call('GET', '/rest/setup/1.0/status', null, { remote: false });
  assert.equal(r.body.codeRequired, false);
  // through a proxy on this machine that adds no X-Forwarded-For, a request naming no page isn't taken as local
  r = await call('GET', '/rest/setup/1.0/status', null, { remote: false, page: false });
  assert.equal(r.body.codeRequired, true);
  r = await call('POST', '/rest/setup/1.0/verify-code', { setupCode: 'WRONG' }, { remote: false, page: false });
  assert.equal(r.status, 403);
  // the first account can't be taken over through sign-up
  r = await call('POST', '/rest/auth/1/register', { email: 'eve@x.io', displayName: 'Eve', password: 'password1' });
  assert.equal(r.status, 403);
  r = await call('POST', '/rest/setup/1.0/verify-code', { setupCode: 'WRONG' });
  assert.equal(r.status, 403);
  r = await call('POST', '/rest/setup/1.0/verify-code', { setupCode: 'abcde-12345' });
  assert.equal(r.status, 200);
});

test('setup validates, then creates the admin, settings and first project at once', async () => {
  let r = await call('POST', '/rest/setup/1.0', setupBody({ setupCode: 'nope' }));
  assert.equal(r.status, 403);
  r = await call('POST', '/rest/setup/1.0', setupBody({ admin: { displayName: '', email: 'bad', password: 'short' }, project: { name: '', key: '1x' } }));
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.body.errors).sort(), ['displayName', 'email', 'password', 'projectKey', 'projectName']);
  r = await call('POST', '/rest/setup/1.0', setupBody({ settings: { appUrl: 'ftp://x' } }));
  assert.equal(r.status, 400);
  assert.ok(r.body.errors.appUrl);
  assert.equal((await call('GET', '/rest/setup/1.0/status')).body.needsSetup, true, 'nothing saved after a failed attempt');

  r = await call('POST', '/rest/setup/1.0', setupBody());
  assert.equal(r.status, 201);
  assert.equal(r.body.project, 'WEB');
  const token = r.body.session.value;
  const me = await call('GET', '/rest/api/2/myself', null, { token });
  assert.equal(me.body.displayName, 'Ada Admin');
  const project = await call('GET', '/rest/api/2/project/WEB', null, { token });
  assert.equal(project.body.name, 'Web Platform');
  const sprints = await call('GET', '/rest/agile/1.0/board/WEB/sprint', null, { token });
  assert.equal(sprints.body.values[0].name, 'WEB Sprint 1');

  const status = await call('GET', '/rest/setup/1.0/status');
  assert.equal(status.body.needsSetup, false);
  assert.equal(status.body.settings, undefined, 'settings are only public before setup');
  assert.equal(status.body.siteName, 'Acme Trackr');
  assert.equal((await call('POST', '/rest/setup/1.0', setupBody())).status, 409);
  // the saved public address is used in API links; sign-up is now closed
  assert.match(me.body.self ?? me.body.avatarUrls['48x48'], /^https:\/\/trackr\.acme\.test\//);
  assert.equal((await call('POST', '/rest/auth/1/register', { email: 'b@x.io', displayName: 'B', password: 'password1' })).status, 403);
  const settings = await call('GET', '/rest/setup/1.0/settings', null, { token });
  assert.equal(settings.body.settings.timezone.value, 'Europe/Madrid', 'the environment wins over the setup screen');
});

test('admins change server settings later; checks report problems without failing', async () => {
  const login = await call('POST', '/rest/auth/1/session', { email: 'ada@x.io', password: 'password1' });
  const token = login.body.session.value;
  let r = await call('PUT', '/rest/setup/1.0/settings', { allowSignup: true, timezone: 'UTC' }, { token });
  assert.equal(r.status, 400);
  assert.match(r.body.errors.timezone, /TIMEZONE/);
  r = await call('PUT', '/rest/setup/1.0/settings', { allowSignup: true, mailFrom: 'Acme <t@acme.test>' }, { token });
  assert.equal(r.status, 200);
  assert.equal(r.body.settings.allowSignup.value, true);
  const reg = await call('POST', '/rest/auth/1/register', { email: 'b@x.io', displayName: 'Bea', password: 'password1' });
  assert.equal(reg.status, 201);
  const bea = reg.body.session.value;
  assert.equal((await call('GET', '/rest/setup/1.0/settings', null, { token: bea })).status, 403);
  assert.equal((await call('PUT', '/rest/setup/1.0/settings', { siteName: 'Mine' }, { token: bea })).status, 403);

  // Whiteboards turn on as soon as co-bord's address and secret are saved
  assert.equal((await call('GET', '/rest/cobord/1.0/config', null, { token })).body.enabled, false);
  r = await call('PUT', '/rest/setup/1.0/settings', { cobordUrl: 'http://127.0.0.1:9/', cobordSsoSecret: 'short' }, { token });
  assert.ok(r.body.errors.cobordSsoSecret);
  const { secret } = (await call('GET', '/rest/setup/1.0/secret', null, { token })).body;
  assert.equal(secret.length, 64);
  r = await call('PUT', '/rest/setup/1.0/settings', { cobordUrl: 'http://127.0.0.1:9/', cobordSsoSecret: secret }, { token });
  assert.equal(r.body.settings.cobordSsoSecret.value, null, 'secrets are never sent back');
  assert.equal(r.body.settings.cobordSsoSecret.isSet, true);
  assert.equal(r.body.settings.cobordUrl.value, 'http://127.0.0.1:9');
  assert.equal((await call('GET', '/rest/cobord/1.0/config', null, { token })).body.enabled, true);
  r = await call('POST', '/rest/setup/1.0/check-cobord', {}, { token });
  assert.equal(r.body.ok, false);
  assert.match(r.body.error, /Can't reach/);
  r = await call('POST', '/rest/setup/1.0/test-email', { smtpUrl: 'http://nope' }, { token });
  assert.equal(r.status, 400);
  r = await call('POST', '/rest/setup/1.0/test-email', { smtpUrl: 'smtp://127.0.0.1:9' }, { token });
  assert.equal(r.body.ok, false);
  // empty clears a setting
  r = await call('PUT', '/rest/setup/1.0/settings', { cobordUrl: '' }, { token });
  assert.equal(r.body.settings.cobordUrl.isSet, false);
});
