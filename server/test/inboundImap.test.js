// Incoming email from a real mailbox over IMAP (inboundEmail.js checkMailbox). Runs only with an IMAP server to
// talk to: TRACKR_TEST_IMAP_URL=imap://user:password@127.0.0.1:1143/INBOX (any throwaway account; its inbox is used).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { ImapFlow } from 'imapflow';

const URL_ = process.env.TRACKR_TEST_IMAP_URL;
process.env.TRACKR_DB = ':memory:';
const skip = !URL_ && 'set TRACKR_TEST_IMAP_URL to run';

let db, checkMailbox, saveSettings, client;
const mime = (m) => new Promise((ok, no) => new MailComposer({ messageId: `<imap${Math.random()}@mail.test>`, ...m }).compile().build((e, b) => (e ? no(e) : ok(b))));

before(async () => {
  if (skip) return;
  ({ db } = await import('../src/db.js'));
  ({ saveSettings } = await import('../src/settings.js'));
  ({ checkMailbox } = await import('../src/inboundEmail.js'));
  const { hashPassword } = await import('../src/auth.js');
  const uid = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES ('mia@acme.com', 'Mia', ?, 'admin')").run(hashPassword('password1')).lastInsertRowid);
  db.prepare("INSERT INTO projects (key, name, type, lead_id) VALUES ('WEB', 'Website', 'kanban', ?)").run(uid);
  saveSettings({ inboundAddress: 'trackr@acme.com', imapUrl: URL_ });
  const u = new URL(URL_);
  client = new ImapFlow({ host: u.hostname, port: Number(u.port), secure: u.protocol === 'imaps:', auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) }, logger: false });
  await client.connect();
  // start from an empty inbox
  const lock = await client.getMailboxLock('INBOX');
  try { await client.messageDelete('1:*').catch(() => {}); } finally { lock.release(); }
});
after(async () => { await client?.logout(); });

test('unread mail in the mailbox becomes issues, once, and is marked read', { skip }, async () => {
  await client.append('INBOX', await mime({ from: 'mia@acme.com', to: 'trackr+WEB@acme.com', subject: 'From the mailbox', text: 'Hello from IMAP' }));
  await client.append('INBOX', await mime({ from: 'mia@acme.com', to: 'trackr+WEB@acme.com', subject: 'Already read', text: 'x' }), ['\\Seen']);
  const r = await checkMailbox();
  assert.deepEqual([r.ok, r.handled], [true, 1], JSON.stringify(r));
  assert.deepEqual(db.prepare('SELECT summary FROM issues').all().map((i) => i.summary), ['From the mailbox']);
  const lock = await client.getMailboxLock('INBOX');
  try {
    const flags = [];
    for await (const m of client.fetch('1:*', { flags: true })) flags.push(m.flags.has('\\Seen'));
    assert.ok(flags.length >= 2 && flags.every(Boolean), 'marked read');
  } finally { lock.release(); }
  assert.equal((await checkMailbox()).handled, 0, 'nothing new the second time');
});

test('a wrong password is reported, not thrown', { skip }, async () => {
  const bad = new URL(URL_); bad.password = 'wrong';
  saveSettings({ imapUrl: bad.toString() });
  const r = await checkMailbox();
  assert.equal(r.ok, false);
  assert.ok(r.error);
  saveSettings({ imapUrl: URL_ });
});
