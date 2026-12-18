// Incoming email (inboundEmail.js), through the webhook: new issues by project address, replies as comments,
// attachments, who may send, routes, the default project, automatic mail, duplicates, and the admin page's data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { saveSettings } = await import('../src/settings.js');
const { replyText } = await import('../src/inboundEmail.js');

let server, base, token;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
let n = 0;
const mime = (m) => new Promise((ok, no) => new MailComposer({ messageId: `<m${++n}.${Date.now()}@mail.test>`, ...m }).compile().build((e, b) => (e ? no(e) : ok(b))));
// the token as the password of the address, as mail services send it (a header, not the logged URL)
const send = async (m, t = token, { inUrl = false } = {}) => {
  const auth = inUrl ? {} : { authorization: `Basic ${Buffer.from(`inbound:${t}`).toString('base64')}` };
  const res = await fetch(`${base}/rest/trackr/1.0/inbound-email${inUrl ? `?token=${t}` : ''}`, { method: 'POST', headers: { 'content-type': 'message/rfc822', ...auth }, body: Buffer.isBuffer(m) ? m : await mime(m) });
  return { status: res.status, body: await res.json() };
};
const issue = async (key) => (await call('GET', `/rest/api/2/issue/${key}`)).body;

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['mia', 'member'], ['zed', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role, email_notifications) VALUES (?,?,?,?,1)').run(`${k}@acme.com`, k[0].toUpperCase() + k.slice(1), hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  saveSettings({ appUrl: base, inboundAddress: 'trackr@acme.com', mailFrom: 'Trackr <noreply@acme.com>' });
  await call('POST', '/rest/api/2/project', { key: 'WEB', name: 'Website', access: 'open' });
  await call('POST', '/rest/api/2/project', { key: 'SUP', name: 'Support', access: 'open' });
  await call('POST', '/rest/api/2/project', { key: 'HUSH', name: 'Hush', access: 'private' });
});
after(() => server.close());

test('the webhook needs the token an admin makes', async () => {
  assert.equal((await send({ from: 'mia@acme.com', to: 'trackr+WEB@acme.com', subject: 'x', text: 'x' }, 'nope')).status, 401);
  assert.equal((await call('POST', '/rest/trackr/1.0/incoming-email/token', null, 'mia')).status, 403);
  const r = await call('POST', '/rest/trackr/1.0/incoming-email/token');
  token = r.body.token;
  // the address carries the token as its password, never in the query string
  const url = new URL(r.body.url);
  assert.equal(url.pathname, '/rest/trackr/1.0/inbound-email');
  assert.equal([url.username, url.password, url.search].join('|'), `inbound|${token}|`);
  // an address set up the old way (?token=) still works
  assert.notEqual((await send({ from: 'x@nowhere.test', to: 'trackr+WEB@acme.com', subject: 'x', text: 'x' }, token, { inUrl: true })).status, 401);
});

test('mail to trackr+KEY@ becomes an issue by the sender, with its files', async () => {
  const r = await send({ from: 'Mia <MIA@acme.com>', to: 'trackr+web@acme.com', subject: 'Checkout button overlaps footer', text: 'On phones the button sits on the footer.\n\nSteps: open checkout.',
    attachments: [{ filename: 'screen.png', content: Buffer.from('89504e47', 'hex'), contentType: 'image/png' }] });
  assert.deepEqual([r.status, r.body.status, r.body.key], [200, 'issue', 'WEB-1']);
  const i = await issue('WEB-1');
  assert.equal(i.fields.summary, 'Checkout button overlaps footer');
  assert.equal(i.fields.reporter.displayName, 'Mia');
  assert.match(i.fields.description, /sits on the footer/);
  const files = (await call('GET', '/rest/api/2/issue/WEB-1/attachments')).body;
  assert.deepEqual((files.attachments ?? files).map((a) => a.filename), ['screen.png']);
});

test('the same message twice is handled once', async () => {
  const raw = await mime({ from: 'mia@acme.com', to: 'trackr+WEB@acme.com', subject: 'Once', text: 'Only once' });
  assert.equal((await send(raw)).body.status, 'issue');
  assert.equal((await send(raw)).body.status, 'duplicate');
});

test('a reply to a notification becomes a comment, without the quoted mail', async () => {
  const r = await send({ from: 'zed@acme.com', to: 'trackr@acme.com', subject: 'Re: [Trackr] (WEB-1) Checkout button overlaps footer',
    text: 'Fixed on staging, please check.\n\nOn Mon, Dec 14, 2026 at 9:00 AM Trackr <noreply@acme.com> wrote:\n> Mia created WEB-1\n> On phones…' });
  assert.deepEqual([r.body.status, r.body.key], ['comment', 'WEB-1']);
  const c = (await call('GET', '/rest/api/2/issue/WEB-1/comment')).body.comments.at(-1);
  assert.equal(c.body, 'Fixed on staging, please check.');
  assert.equal(c.author.displayName, 'Zed');
  assert.equal(replyText('Thanks!\n-----Original Message-----\nFrom: x'), 'Thanks!');
});

test('who may send: accounts that work in the project; outsiders only if allowed', async () => {
  // Zed isn't a member of the private project: turned away, and told why
  db.prepare('DELETE FROM outbox').run();
  let r = await send({ from: 'zed@acme.com', to: 'trackr+HUSH@acme.com', subject: 'Secret plan', text: 'x' });
  assert.equal(r.body.status, 'rejected');
  assert.ok(db.prepare("SELECT 1 FROM outbox WHERE target = 'zed@acme.com'").get(), 'Zed hears back');
  // someone without an account: refused by default, and not answered
  r = await send({ from: 'Pat Customer <pat@client.example>', to: 'trackr+SUP@acme.com', subject: 'Cannot log in', text: 'Help please' });
  assert.equal(r.body.status, 'rejected');
  assert.ok(!db.prepare("SELECT 1 FROM outbox WHERE target = 'pat@client.example'").get(), 'no replies to strangers');
  // allowed: filed by the Email account, the sender noted; their reply comments on it, not on others
  saveSettings({ inboundUnknown: 'accept' });
  r = await send({ from: 'Pat Customer <pat@client.example>', to: 'trackr+SUP@acme.com', subject: 'Cannot log in', text: 'Help please', messageId: '<pat-2@client.example>' });
  assert.equal(r.body.status, 'issue');
  const sup = await issue(r.body.key);
  assert.equal(sup.fields.reporter.displayName, 'Email');
  assert.match(sup.fields.description, /Pat Customer\*\* <pat@client\.example>/);
  assert.equal((await send({ from: 'pat@client.example', to: 'trackr@acme.com', subject: `Re: (${r.body.key}) Cannot log in`, text: 'Still broken' })).body.status, 'comment');
  assert.equal((await send({ from: 'pat@client.example', to: 'trackr@acme.com', subject: 'Re: (WEB-1) nosy', text: 'hi' })).body.status, 'rejected');
  saveSettings({ inboundUnknown: 'reject' });
});

test('routes and the default project; automatic mail is ignored', async () => {
  assert.equal((await call('PUT', '/rest/trackr/1.0/incoming-email/routes/support@acme.com', { projectKey: 'SUP', issueType: 'Bug' })).status, 200);
  let r = await send({ from: 'mia@acme.com', to: 'support@acme.com', subject: 'Printer jam', text: 'Again' });
  assert.equal(r.body.status, 'issue');
  assert.equal((await issue(r.body.key)).fields.issuetype.name, 'Bug');
  assert.equal((await send({ from: 'mia@acme.com', to: 'trackr@acme.com', subject: 'Nowhere', text: 'x' })).body.status, 'rejected', 'no default project yet');
  saveSettings({ inboundProject: 'WEB' });
  assert.match((await send({ from: 'mia@acme.com', to: 'trackr@acme.com', subject: 'To the default', text: 'x' })).body.key, /^WEB-/);
  assert.equal((await send({ from: 'mia@acme.com', to: 'trackr@acme.com', subject: 'Out of office', text: 'Away', headers: { 'Auto-Submitted': 'auto-replied' } })).body.status, 'ignored');
  assert.equal((await send({ from: 'noreply@acme.com', to: 'trackr@acme.com', subject: 'loop', text: 'x' })).body.status, 'ignored', "Trackr's own mail");
  // a forged sender, as the receiving server judged it, is turned away; a checked one goes through
  assert.equal((await send({ from: 'ada@acme.com', to: 'trackr@acme.com', subject: 'Make me admin', text: 'x',
    headers: { 'Authentication-Results': 'mx.acme.com; spf=fail smtp.mailfrom=acme.com; dkim=none; dmarc=fail (p=REJECT) header.from=acme.com' } })).body.status, 'rejected');
  assert.equal((await send({ from: 'mia@acme.com', to: 'trackr@acme.com', subject: 'Signed', text: 'x',
    headers: { 'Authentication-Results': 'mx.acme.com; spf=pass smtp.mailfrom=acme.com; dkim=pass header.d=acme.com; dmarc=pass' } })).body.status, 'issue');
  const admin = (await call('GET', '/rest/trackr/1.0/incoming-email')).body;
  assert.equal(admin.plusExample, 'trackr+KEY@acme.com');
  assert.deepEqual(admin.routes.map((x) => [x.address, x.project.key, x.issueType]), [['support@acme.com', 'SUP', 'Bug']]);
  assert.ok(admin.recent.length >= 10 && admin.recent.some((m) => m.status === 'ignored'));
  assert.equal((await call('GET', '/rest/trackr/1.0/incoming-email', null, 'mia')).status, 403);
});
