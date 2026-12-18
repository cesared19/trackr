// Issues and comments from email.
//
// Mail reaches Trackr two ways: Trackr reads a mailbox over IMAP (any provider: Google Workspace, Microsoft 365,
// Fastmail, your own server), or a mail service posts each message to a webhook (raw MIME, as Mailgun, SendGrid's
// inbound parse with "send raw", Postmark's raw option or a Cloudflare Email Worker can).
//
// What a message becomes:
//   - A reply: its subject names an issue, as Trackr's notifications do ("Re: [Trackr] (WEB-12) …"): a comment on
//     that issue, without the quoted text below it.
//   - Anything else: a new issue. The project comes from the address it was sent to: trackr+WEB@… (the address set
//     in System settings → Incoming email, with +KEY) files into WEB; an address an admin routed to a project files
//     there with that issue type; else the default project. The subject is the summary; the body, the description.
//   - Attachments become the issue's (or the comment's) files.
// The sender is matched to a Trackr account by address, and everything is checked as if that person had done it on
// the web: they need to work in the project (or be able to comment), and the project's required fields apply. Mail
// from addresses without an account is turned away unless an admin allows it; then it's filed by the "Email"
// account, with the sender written at the top, and later mail from the same address can comment on those issues.
// Automatic replies, bounces and mail Trackr sent itself are ignored. Each message is handled once (by Message-ID),
// and every one is listed, with what became of it, in System settings → Incoming email.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { simpleParser } from 'mailparser';
import { ImapFlow } from 'imapflow';
import { db, now, HttpError, ATTACHMENTS_DIR, bus } from './db.js';
import { authenticate, requireAdmin } from './auth.js';
import { getSetting, saveSettings, onSettingsChange } from './settings.js';
import { runAs } from './viewer.js';
import { createIssue, addComment } from './issues.js';
import { assertIssue } from './permissions.js';
import { queueEmail } from './notify.js';
import { MAX_ATTACHMENT_MB } from './routes/attachments.js';

db.exec(`
CREATE TABLE IF NOT EXISTS inbound_routes (
  address    TEXT PRIMARY KEY COLLATE NOCASE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_type TEXT NOT NULL DEFAULT 'Task'
);
CREATE TABLE IF NOT EXISTS inbound_emails (
  id          INTEGER PRIMARY KEY,
  message_id  TEXT NOT NULL UNIQUE,
  from_addr   TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL DEFAULT '',
  via         TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL,            -- issue, comment, rejected, ignored, error
  issue_key   TEXT,
  reason      TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inbound_received ON inbound_emails(received_at);
`);
try { db.exec('ALTER TABLE issues ADD COLUMN email_reporter TEXT'); } catch { /* there already */ }

const ISSUE_TYPES = ['Task', 'Bug', 'Story', 'Epic'];
const KEY_IN_SUBJECT = /[([]([A-Z][A-Z0-9_]*-\d+)[)\]]/;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const addrOf = (a) => String(a ?? '').trim().toLowerCase();

/** The account mail from unknown senders is filed under, made the first time it's needed. */
function emailAccount() {
  const row = db.prepare("SELECT * FROM users WHERE email = 'email@trackr.app'").get();
  if (row) return row;
  const id = db.prepare("INSERT INTO users (email, display_name, password_hash, role, kind, email_notifications) VALUES ('email@trackr.app', 'Email', ?, 'member', 'app', 0)")
    .run(`!${crypto.randomBytes(24).toString('hex')}`).lastInsertRowid;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

/** The project and issue type mail to these addresses goes to, or null. */
function routeFor(recipients) {
  const base = getSetting('inboundAddress');
  const [local, domain] = base ? base.split('@') : [];
  for (const r of recipients) {
    const routed = db.prepare('SELECT * FROM inbound_routes WHERE address = ?').get(r);
    if (routed) return { projectId: routed.project_id, type: routed.issue_type };
    const m = base && r.match(/^([^+@]+)\+([^@]+)@(.+)$/);
    if (m && m[1] === local && m[3] === domain) {
      const p = db.prepare('SELECT id FROM projects WHERE key = ? COLLATE NOCASE').get(m[2]);
      if (p) return { projectId: p.id, type: 'Task' };
    }
  }
  const fallback = getSetting('inboundProject');
  const p = fallback && db.prepare('SELECT id FROM projects WHERE key = ?').get(fallback);
  // the plain address (or any other, when the mailbox only gets mail meant for Trackr) goes to the default project
  return p ? { projectId: p.id, type: 'Task' } : null;
}

/** The new part of a reply: the text above "On … wrote:" and quoted lines. */
export function replyText(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) continue;
    if (/^\s*On .+wrote:\s*$/i.test(l) || /^\s*El .+escribió:\s*$/i.test(l) || /^-{2,}\s*Original Message\s*-{2,}/i.test(l)
      || /^_{5,}\s*$/.test(l) || /^From: .+/.test(l) && out.length) break;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const isAutomatic = (mail, from) => {
  const h = mail.headers;
  const auto = String(h.get('auto-submitted') ?? 'no').toLowerCase();
  const prec = String(h.get('precedence') ?? '').toLowerCase();
  return auto !== 'no' || h.has('x-autoreply') || h.has('x-autorespond') || ['bulk', 'junk', 'list', 'auto_reply'].includes(prec)
    || /^(mailer-daemon|postmaster|no-?reply)@/.test(from);
};

/** Saves the message's files as attachments of the issue by `authorId`; returns their ids. */
function saveFiles(issueId, authorId, files) {
  const ids = [];
  const max = MAX_ATTACHMENT_MB * 1024 * 1024;
  for (const f of files) {
    if (!f.content?.length || f.content.length > max || f.related) continue; // inline signature images stay out
    const storage = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(ATTACHMENTS_DIR, storage), f.content);
    const filename = String(f.filename || 'attachment').replace(/[\\/\0]/g, '_').slice(0, 255);
    const ts = now();
    ids.push(Number(db.prepare('INSERT INTO attachments (issue_id, author_id, filename, mime_type, size, storage, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(issueId, authorId, filename, f.contentType || 'application/octet-stream', f.content.length, storage, ts).lastInsertRowid));
    db.prepare("INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at) VALUES (?, ?, 'Attachment', NULL, ?, ?)").run(issueId, authorId, filename, ts);
  }
  return ids;
}

/**
 * Handles one raw message. Returns what became of it: { status: issue | comment | rejected | ignored | duplicate | error,
 * key?, reason? }.
 */
export async function receiveEmail(raw, { via = 'webhook' } = {}) {
  const mail = await simpleParser(raw);
  const from = addrOf(mail.from?.value?.[0]?.address);
  const fromName = mail.from?.value?.[0]?.name || from;
  const subject = String(mail.subject ?? '').trim();
  const messageId = String(mail.messageId || `sha256:${sha(Buffer.isBuffer(raw) ? raw : String(raw))}`).slice(0, 300);
  if (db.prepare('SELECT 1 FROM inbound_emails WHERE message_id = ?').get(messageId)) return { status: 'duplicate' };
  const log = (status, extra = {}) => {
    db.prepare('INSERT OR IGNORE INTO inbound_emails (message_id, from_addr, subject, via, status, issue_key, reason, received_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(messageId, from, subject.slice(0, 300), via, status, extra.key ?? null, String(extra.reason ?? '').slice(0, 500), now());
    return { status, ...extra };
  };
  const ownAddresses = [getSetting('inboundAddress'), String(getSetting('mailFrom') ?? '').match(/[^\s<>]+@[^\s<>]+/)?.[0]].filter(Boolean).map(addrOf);
  if (!from || ownAddresses.includes(from) || from === 'email@trackr.app') return log('ignored', { reason: 'Sent by Trackr itself.' });
  if (isAutomatic(mail, from)) return log('ignored', { reason: 'An automatic reply or bounce.' });
  // anyone can write any From: line. The receiving mail server checks the sender (SPF, DKIM, DMARC) and says how it
  // went; mail it found forged is turned away, so nobody files or comments as someone else.
  if (failedAuthentication(mail)) return log('rejected', { reason: `The sender's address failed the mail server's checks (SPF/DKIM/DMARC): it may be forged.` });

  const person = db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE AND kind = 'person' AND active = 1").get(from);
  const accept = getSetting('inboundUnknown') === 'accept';
  const tellSender = (reason) => { // only people with an account hear back: no replies to strangers (or spoofed senders)
    if (person) queueEmail(person.email, { subject: `Re: ${subject || 'your email'}`, text: `Trackr couldn't file your email "${subject}": ${reason}`, html: `<p>Trackr couldn't file your email “${escape(subject)}”: ${escape(reason)}</p>` });
  };
  const text = (mail.text ?? '').trim() || htmlToText(mail.html);

  try {
    const key = subject.match(KEY_IN_SUBJECT)?.[1];
    const issue = key && db.prepare('SELECT * FROM issues WHERE key = ?').get(key);
    if (issue) {
      // a reply: a comment by the sender, or by the Email account for the outside person who reported the issue
      const author = person ?? (accept && issue.email_reporter === from ? emailAccount() : null);
      if (!author) return log('rejected', { key, reason: `${from} has no Trackr account.` });
      const body = replyText(text);
      return runAs(author, () => {
        assertIssue(author, issue, 'comment');
        const ids = saveFiles(issue.id, author.id, mail.attachments ?? []);
        addComment(issue, author.id, person ? body : `**${fromName}** <${from}> wrote:\n\n${body}`, { attachmentIds: ids });
        return log('comment', { key });
      });
    }
    const route = routeFor([...addressesOf(mail.to), ...addressesOf(mail.cc), ...headerAddresses(mail, 'delivered-to'), ...headerAddresses(mail, 'x-original-to')]);
    if (!route) { tellSender('it was not sent to a project\'s address.'); return log('rejected', { reason: 'No project for the address it was sent to.' }); }
    const author = person ?? (accept ? emailAccount() : null);
    if (!author) return log('rejected', { reason: `${from} has no Trackr account, and mail from outside isn't accepted.` });
    const description = person ? text : `From **${fromName}** <${from}>\n\n${text}`;
    return runAs(author, () => {
      const created = createIssue({ project: route.projectId, issuetype: ISSUE_TYPES.includes(route.type) ? route.type : 'Task', summary: (subject || '(no subject)').slice(0, 255), description }, author.id);
      if (!person) db.prepare('UPDATE issues SET email_reporter = ? WHERE id = ?').run(from, created.id);
      const ids = saveFiles(created.id, author.id, mail.attachments ?? []);
      if (ids.length) bus.emit('issue_updated', { issueId: created.id, actorId: author.id, changes: [{ field: 'Attachment' }] });
      return log('issue', { key: created.key });
    });
  } catch (e) {
    if (e instanceof HttpError) {
      const reason = e.message || Object.values(e.fields ?? {}).join(' ') || 'Refused.';
      tellSender(reason);
      return log('rejected', { reason });
    }
    console.error('[incoming email]', e);
    return log('error', { reason: e.message });
  }
}
function failedAuthentication(mail) {
  const results = [].concat(mail.headers.get('authentication-results') ?? [], mail.headers.get('arc-authentication-results') ?? [])
    .map((v) => String(typeof v === 'object' ? (v.value ?? JSON.stringify(v)) : v).toLowerCase());
  const own = results[0]; // the topmost is the one our own provider added
  if (!own) return false;
  if (/\bdmarc=fail\b/.test(own)) return true;
  return /\bspf=(fail|softfail)\b/.test(own) && /\bdkim=(fail|none|neutral)\b/.test(own) && !/\bdkim=pass\b/.test(own);
}
const addressesOf = (field) => [].concat(field ?? []).flatMap((f) => f.value ?? []).map((v) => addrOf(v.address)).filter(Boolean);
const headerAddresses = (mail, name) => [].concat(mail.headers.get(name) ?? []).flatMap((v) => (typeof v === 'string' ? [v] : (v?.value ?? []).map((x) => x.address))).map(addrOf).filter(Boolean);
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const htmlToText = (html) => String(html || '').replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();

// ---------------- reading a mailbox (IMAP) ----------------
let poller = null;
let lastCheck = null; // { at, ok, handled, error }
/** Reads unread mail, files each, marks it read. Returns { handled, error? }. */
export async function checkMailbox() {
  const url = getSetting('imapUrl');
  if (!url) return { handled: 0, error: 'No mailbox is set.' };
  const u = new URL(url);
  const client = new ImapFlow({
    host: u.hostname, port: Number(u.port) || (u.protocol === 'imaps:' ? 993 : 143), secure: u.protocol === 'imaps:',
    auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) },
    logger: false, socketTimeout: 60_000, tls: { rejectUnauthorized: process.env.TRACKR_IMAP_INSECURE !== '1' },
  });
  let handled = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock(decodeURIComponent(u.pathname.replace(/^\//, '')) || 'INBOX');
    try {
      const uids = await client.search({ seen: false }, { uid: true });
      for (const uid of (uids || []).slice(0, 200)) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (msg?.source) { await receiveEmail(msg.source, { via: 'mailbox' }); handled++; }
        await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
      }
    } finally { lock.release(); }
    await client.logout();
    lastCheck = { at: now(), ok: true, handled };
  } catch (e) {
    try { client.close(); } catch { /* closed */ }
    lastCheck = { at: now(), ok: false, handled, error: e.responseText || e.message };
  }
  return lastCheck;
}
/** Starts (or restarts) reading the mailbox every minute, when one is set. */
export function startMailboxPoller() {
  if (poller) clearInterval(poller);
  poller = null;
  if (!getSetting('imapUrl') || process.env.NODE_ENV === 'test') return;
  let busy = false;
  const tick = async () => { if (busy) return; busy = true; try { await checkMailbox(); } finally { busy = false; } };
  poller = setInterval(tick, Number(process.env.TRACKR_IMAP_EVERY_SECONDS || 60) * 1000);
  poller.unref?.();
  setTimeout(tick, 2000).unref?.();
}
onSettingsChange((keys) => { if (keys.includes('imapUrl')) startMailboxPoller(); });

// ---------------- webhook: POST /rest/trackr/1.0/inbound-email ----------------
export const inboundWebhook = Router();
const form = multer({ limits: { fileSize: (MAX_ATTACHMENT_MB + 5) * 1024 * 1024, files: 20 } });
inboundWebhook.post('/', (req, res, next) => {
  const token = getSetting('inboundToken');
  // the token comes as a password (https://inbound:TOKEN@host/..., which mail services send as a header) or a bearer
  // token; ?token= still works for addresses set up before, but lands in proxies' logs: a warning says so
  const auth = req.get('authorization') ?? '';
  const basic = /^Basic\s+/i.test(auth) ? Buffer.from(auth.replace(/^Basic\s+/i, ''), 'base64').toString().split(':').slice(1).join(':') : null;
  const bearer = /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '') : null;
  const given = String(basic ?? bearer ?? req.query.token ?? '');
  if (!basic && !bearer && req.query.token && !warnedAboutQueryToken) {
    warnedAboutQueryToken = true;
    console.warn('Incoming email: the webhook sends its token in the address (?token=), which can end up in logs. Make a new token in System settings → Incoming email and use the address shown there.');
  }
  if (!token || given.length !== token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))) {
    return next(new HttpError(401, 'Wrong or missing token.'));
  }
  const handle = async (raw) => {
    if (!raw || !raw.length) throw new HttpError(400, 'Send the raw message (message/rfc822), or a form with a field "email" or "body-mime".');
    res.json(await receiveEmail(raw, { via: 'webhook' }));
  };
  if (req.is('multipart/form-data')) {
    return form.any()(req, res, (err) => {
      if (err) return next(new HttpError(400, err.message));
      const file = (req.files ?? []).find((f) => ['email', 'body-mime', 'message'].includes(f.fieldname));
      handle(file?.buffer ?? req.body?.email ?? req.body?.['body-mime']).catch(next);
    });
  }
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { size += c.length; if (size <= (MAX_ATTACHMENT_MB + 5) * 1024 * 1024) chunks.push(c); });
  req.on('end', () => handle(Buffer.concat(chunks)).catch(next));
  req.on('error', next);
});

// ---------------- admin: System settings → Incoming email ----------------
export const inboundAdmin = Router();
inboundAdmin.use(authenticate, requireAdmin);
const serializeRoute = (r) => {
  const p = db.prepare('SELECT key, name FROM projects WHERE id = ?').get(r.project_id);
  return { address: r.address, project: p ? { key: p.key, name: p.name } : null, issueType: r.issue_type };
};
inboundAdmin.get('/', (_req, res) => {
  const base = getSetting('inboundAddress');
  res.json({
    address: base,
    plusExample: base ? base.replace('@', '+KEY@') : null,
    mailboxSet: !!getSetting('imapUrl'),
    webhookSet: !!getSetting('inboundToken'),
    webhookUrl: `${getSetting('appUrl') ?? ''}/rest/trackr/1.0/inbound-email`,
    defaultProject: getSetting('inboundProject'),
    unknown: getSetting('inboundUnknown'),
    lastCheck,
    routes: db.prepare('SELECT * FROM inbound_routes ORDER BY address').all().map(serializeRoute),
    recent: db.prepare('SELECT * FROM inbound_emails ORDER BY id DESC LIMIT 50').all().map((m) => ({
      id: String(m.id), from: m.from_addr, subject: m.subject, via: m.via, status: m.status, issueKey: m.issue_key, reason: m.reason, received: m.received_at,
    })),
  });
});
inboundAdmin.put('/routes/:address', (req, res) => {
  const address = addrOf(req.params.address);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new HttpError(400, '', { address: 'Use an address like support@example.com.' });
  const p = db.prepare('SELECT id FROM projects WHERE key = ? COLLATE NOCASE').get(String(req.body?.projectKey ?? ''));
  if (!p) throw new HttpError(400, '', { projectKey: 'Choose a project.' });
  const type = ISSUE_TYPES.includes(req.body?.issueType) ? req.body.issueType : 'Task';
  db.prepare('INSERT INTO inbound_routes (address, project_id, issue_type) VALUES (?, ?, ?) ON CONFLICT (address) DO UPDATE SET project_id = excluded.project_id, issue_type = excluded.issue_type')
    .run(address, p.id, type);
  res.json(serializeRoute(db.prepare('SELECT * FROM inbound_routes WHERE address = ?').get(address)));
});
inboundAdmin.delete('/routes/:address', (req, res) => {
  db.prepare('DELETE FROM inbound_routes WHERE address = ?').run(addrOf(req.params.address));
  res.status(204).end();
});
let warnedAboutQueryToken = false;
/** The webhook's address with the token as its password: mail services send it in a header, never in the logged URL. */
function webhookAddress(token) {
  const u = new URL(`${getSetting('appUrl') || 'http://localhost'}/rest/trackr/1.0/inbound-email`);
  u.username = 'inbound';
  u.password = token;
  return u.href;
}
/** A new webhook token, shown once. */
inboundAdmin.post('/token', (_req, res) => {
  const token = crypto.randomBytes(24).toString('base64url');
  saveSettings({ inboundToken: token });
  res.json({ token, url: webhookAddress(token) });
});
inboundAdmin.delete('/token', (_req, res) => { saveSettings({ inboundToken: '' }); res.status(204).end(); });
inboundAdmin.post('/check', async (_req, res) => res.json(await checkMailbox()));
