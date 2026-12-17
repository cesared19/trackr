// The built-in whiteboards call Trackr as the person using the board (auth.js, trustActAs): a pass for a minute,
// signed with the secret Trackr shares with them. Only a valid, current pass for an active person is accepted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, trustActAs } = await import('../src/auth.js');

const SECRET = 'whiteboards-secret';
let server, base;
const ID = {};
const pass = (sub, { exp = Date.now() + 60_000, secret = SECRET, claimed = sub } = {}) => {
  const payload = Buffer.from(JSON.stringify({ sub: String(claimed), exp })).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(`act-as.${payload}`).digest('base64url');
  return `Basic ${Buffer.from(`act-${sub}:trkas.${payload}.${mac}`).toString('base64')}`;
};
const myself = async (authorization) => {
  const res = await fetch(`${base}/rest/api/2/myself`, { headers: { authorization } });
  return { status: res.status, body: await res.json() };
};

before(() => {
  for (const [k, kind, active] of [['ann', 'person', 1], ['gone', 'person', 0], ['bot', 'app', 1]]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role, kind, active) VALUES (?,?,?,?,?,?)')
      .run(`${k}@acme.com`, k, hashPassword('password1'), 'member', kind, active).lastInsertRowid);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => { trustActAs(() => null); server.close(); });

test('without the built-in whiteboards, passes are not accepted', async () => {
  trustActAs(() => null);
  assert.equal((await myself(pass(ID.ann))).status, 401);
});

test('a valid pass is the person themselves', async () => {
  trustActAs(() => SECRET);
  const r = await myself(pass(ID.ann));
  assert.equal(r.status, 200);
  assert.equal(r.body.emailAddress, 'ann@acme.com');
});

test('expired, forged, mismatched passes and passes for app accounts or deactivated people are refused', async () => {
  trustActAs(() => SECRET);
  assert.equal((await myself(pass(ID.ann, { exp: Date.now() - 1 }))).status, 401);
  assert.equal((await myself(pass(ID.ann, { secret: 'guessed' }))).status, 401);
  assert.equal((await myself(pass(ID.ann, { claimed: ID.gone }))).status, 401);
  assert.equal((await myself(pass(ID.bot))).status, 401);
  assert.equal((await myself(pass(ID.gone))).status, 401);
});
