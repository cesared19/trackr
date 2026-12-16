/**
 * Email notifications + outgoing webhooks.
 *
 * Domain events from the issue service are turned into outbox rows (one per email recipient / webhook),
 * which a background worker delivers with exponential-backoff retries. Nothing is sent inside a request,
 * so a slow mail server or a dead webhook endpoint never slows the UI down.
 *
 * Email config (env):  SMTP_URL=smtp://user:pass@smtp.example.com:587   MAIL_FROM="Trackr <trackr@example.com>"
 *                      APP_URL=https://trackr.example.com   (used for links in emails)
 * Without SMTP_URL emails are rendered and logged to the console instead of sent (handy in development).
 */
import { canSeeIssue } from './permissions.js';
import { emailsMuted } from './viewer.js';
import { schemeRecipients, eventsOfChanges } from './notificationScheme.js';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { db, bus, now } from './db.js';
import { serializeIssue, serializeUser } from './issues.js';
import { compileJql } from './jql.js';
import { getSetting, onSettingsChange } from './settings.js';

export const WEBHOOK_EVENTS = [
  'issue_created', 'issue_updated', 'issue_deleted', 'comment_created', 'comment_updated', 'comment_deleted',
  'attachment_created', 'attachment_deleted', 'sprint_created', 'sprint_started', 'sprint_closed',
];

const APP_URL = () => (getSetting('appUrl') || `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, '');
export const smtpConfigured = () => !!getSetting('smtpUrl');
export const mailFrom = () => getSetting('mailFrom') || 'Trackr <no-reply@localhost>';

let transport;
function getTransport() {
  if (!transport) transport = smtpConfigured() ? nodemailer.createTransport(getSetting('smtpUrl')) : nodemailer.createTransport({ jsonTransport: true });
  return transport;
}
onSettingsChange((keys) => { if (keys.includes('smtpUrl')) transport = null; });

const user = (id) => (id == null ? null : db.prepare('SELECT * FROM users WHERE id = ?').get(id));
const issueRow = (id) => db.prepare('SELECT * FROM issues WHERE id = ?').get(id);

// ---------------- Recipients ----------------
function recipients(issue, actorId, extraIds = [], events = []) {
  // who the project's notification settings name for these events, and anyone @mentioned
  const ids = new Set([...schemeRecipients(issue, events), ...extraIds]);
  ids.delete(actorId);
  ids.delete(null);
  ids.delete(undefined);
  // nobody hears about an issue they can't see (a watcher removed from a private project, or outside its security level)
  return [...ids].map(user).filter((u) => u && u.active && u.email_notifications && canSeeIssue(u, issue));
}

// ---------------- Email rendering ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function renderEmail({ issue, actor, headline, changes = [], body = '' }) {
  const url = `${APP_URL()}/browse/${issue.key}`;
  const subject = `[Trackr] (${issue.key}) ${issue.summary}`;
  const rows = changes.map((c) => `<tr><td style="padding:4px 12px 4px 0;color:#5b6475">${esc(c.field)}</td><td style="padding:4px 0"><s style="color:#8590a2">${esc(c.fromString ?? 'None')}</s> &rarr; <b>${esc(c.toString ?? 'None')}</b></td></tr>`).join('');
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;color:#1f2633;max-width:600px">
  <p><b>${esc(actor?.display_name ?? 'Someone')}</b> ${esc(headline)}</p>
  <p style="font-size:16px"><a href="${url}" style="color:#4c3fd1;text-decoration:none"><b>${esc(issue.key)}</b> ${esc(issue.summary)}</a></p>
  ${rows ? `<table style="border-collapse:collapse;margin:8px 0">${rows}</table>` : ''}
  ${body ? `<div style="border-left:3px solid #dfe1e6;padding:4px 12px;margin:12px 0;white-space:pre-wrap">${esc(body)}</div>` : ''}
  <p><a href="${url}" style="display:inline-block;background:#4c3fd1;color:#fff;padding:8px 14px;border-radius:4px;text-decoration:none">View issue</a></p>
  <p style="color:#8590a2;font-size:12px">You're receiving this because of this project's notification settings (you're the assignee, reporter, a watcher, or named there). Choose a daily digest, or turn emails off, in your Trackr profile.</p>
</div>`;
  const text = `${actor?.display_name ?? 'Someone'} ${headline}\n\n${issue.key} ${issue.summary}\n${changes.map((c) => `  ${c.field}: ${c.fromString ?? 'None'} -> ${c.toString ?? 'None'}`).join('\n')}${body ? `\n\n${body}` : ''}\n\n${url}\n`;
  return { subject, html, text };
}

/** Any other email (an invitation, say): sent by the same outbox, with its retries. */
export function queueEmail(to, { subject, text, html }) {
  db.prepare("INSERT INTO outbox (kind, target, payload) VALUES ('email', ?, ?)").run(to, JSON.stringify({ subject, text, html }));
}

function queueEmails(issue, actorId, msg, extraIds, events) {
  if (emailsMuted()) return; // a bulk change sent without notifications
  const actor = user(actorId);
  const list = recipients(issue, actorId, extraIds, events);
  if (!list.length) return;
  const mail = renderEmail({ issue, actor, ...msg });
  const ins = db.prepare("INSERT INTO outbox (kind, target, payload) VALUES ('email', ?, ?)");
  const later = db.prepare('INSERT INTO notification_digest (user_id, issue_id, issue_key, summary, actor, headline, changes, body, created_at) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const r of list) {
    if (r.email_digest) later.run(r.id, issue.id, issue.key, issue.summary, actor?.display_name ?? 'Someone', msg.headline, JSON.stringify((msg.changes ?? []).map((c) => ({ field: c.field, fromString: c.fromString ?? null, toString: c.toString ?? null }))), String(msg.body ?? '').slice(0, 600), now());
    else ins.run(r.email, JSON.stringify(mail));
  }
}

// ---------------- Webhooks ----------------
function queueWebhooks(event, { issueId = null, actorId = null, data = {} }) {
  const hooks = db.prepare('SELECT * FROM webhooks WHERE enabled = 1').all().filter((h) => JSON.parse(h.events).includes(event));
  if (!hooks.length) return;
  let issuePayload = data.issue;
  if (issueId != null && !issuePayload) {
    const row = issueRow(issueId);
    if (row) issuePayload = serializeIssue(row);
  }
  const body = { timestamp: Date.now(), webhookEvent: event, user: serializeUser(user(actorId)), ...data, ...(issuePayload ? { issue: issuePayload } : {}) };
  const ins = db.prepare("INSERT INTO outbox (kind, target, payload) VALUES ('webhook', ?, ?)");
  for (const h of hooks) {
    if (h.jql && issueId != null) {
      try {
        const q = compileJql(h.jql, { currentUserId: actorId, unrestricted: true });
        if (!db.prepare(`SELECT 1 FROM issues i WHERE i.id = ? AND (${q.where})`).get(issueId, ...q.params)) continue;
      } catch { continue; }
    }
    ins.run(String(h.id), JSON.stringify(body));
  }
}

// ---------------- Event wiring ----------------
const MENTION = /@([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;
const mentionedIds = (text) => [...String(text).matchAll(MENTION)]
  .map((m) => db.prepare('SELECT id FROM users WHERE email = ?').get(m[1])?.id).filter(Boolean);

let wired = false;
export function wireNotifications() {
  if (wired) return;
  wired = true;
  const safe = (fn) => (e) => { try { fn(e); } catch (err) { console.error('notification error', err); } };

  bus.on('issue_created', safe(({ issueId, actorId }) => {
    const issue = issueRow(issueId);
    queueEmails(issue, actorId, { headline: `created ${issue.type === 'Epic' ? 'an' : 'a'} ${issue.type.toLowerCase()}`, body: issue.description }, [], ['created']);
    queueWebhooks('issue_created', { issueId, actorId });
  }));

  bus.on('issue_updated', safe(({ issueId, actorId, changes }) => {
    const issue = issueRow(issueId);
    const visible = changes.filter((c) => c.field !== 'rank');
    if (!visible.length) return;
    const assigned = visible.find((c) => c.field === 'assignee');
    const status = visible.find((c) => c.field === 'status');
    const headline = assigned && visible.length === 1 ? (assigned.toString ? `assigned this issue to ${assigned.toString}` : 'unassigned this issue')
      : status && visible.filter((c) => c.field !== 'resolution').length === 1 ? `changed the status to ${status.toString}`
      : 'made changes';
    queueEmails(issue, actorId, { headline, changes: visible.filter((c) => c.field !== 'description') }, [], eventsOfChanges(visible));
    queueWebhooks('issue_updated', { issueId, actorId, data: { changelog: { items: changes } } });
  }));

  bus.on('issue_deleted', safe(({ issue, actorId }) => queueWebhooks('issue_deleted', { actorId, data: { issue } })));

  bus.on('comment_created', safe(({ issueId, actorId, comment }) => {
    const issue = issueRow(issueId);
    const mentioned = mentionedIds(comment.body);
    for (const id of mentioned) db.prepare('INSERT OR IGNORE INTO watchers (issue_id, user_id) VALUES (?, ?)').run(issueId, id);
    queueEmails(issue, actorId, { headline: 'commented', body: comment.body }, mentioned, ['commented']);
    queueWebhooks('comment_created', { issueId, actorId, data: { comment } });
  }));
  bus.on('comment_updated', safe(({ issueId, actorId, comment }) => queueWebhooks('comment_updated', { issueId, actorId, data: { comment } })));
  bus.on('comment_deleted', safe(({ issueId, actorId, commentId }) => queueWebhooks('comment_deleted', { issueId, actorId, data: { comment: { id: String(commentId) } } })));

  bus.on('attachment_created', safe(({ issueId, actorId, attachment }) => {
    const issue = issueRow(issueId);
    queueEmails(issue, actorId, { headline: `attached ${attachment.filename}` }, [], ['attached']);
    queueWebhooks('attachment_created', { issueId, actorId, data: { attachment } });
  }));
  bus.on('attachment_deleted', safe(({ issueId, actorId, attachment }) => queueWebhooks('attachment_deleted', { issueId, actorId, data: { attachment } })));

  for (const ev of ['sprint_created', 'sprint_started', 'sprint_closed'])
    bus.on(ev, safe(({ sprint, actorId }) => queueWebhooks(ev, { actorId, data: { sprint } })));
}

// ---------------- Daily digest ----------------
// People who chose "once a day" get one email with everything since the last one, at TRACKR_DIGEST_HOUR (default 8)
// in the server's time zone (System settings → Server).
db.exec(`CREATE TABLE IF NOT EXISTS notification_digest (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issue_id   INTEGER,
  issue_key  TEXT NOT NULL,
  summary    TEXT NOT NULL,
  actor      TEXT NOT NULL,
  headline   TEXT NOT NULL,
  changes    TEXT NOT NULL DEFAULT '[]',
  body       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
)`);
const digestHour = () => { const h = Number(process.env.TRACKR_DIGEST_HOUR); return Number.isInteger(h) && h >= 0 && h < 24 ? h : 8; };
const localParts = (t) => {
  const tz = getSetting('timezone') || 'UTC';
  let parts;
  try { parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t); } catch { parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t); }
  const g = (k) => parts.find((x) => x.type === k)?.value;
  return { day: `${g('year')}-${g('month')}-${g('day')}`, hour: Number(g('hour')) };
};

/** One email per person with what's waiting; `force` sends now whatever the hour. Returns how many were sent. */
export function runDigest({ at = new Date(), force = false } = {}) {
  const { day, hour } = localParts(at);
  if (!force) {
    if (hour < digestHour()) return 0;
    if (db.prepare("SELECT value FROM settings WHERE key = 'digestSentOn'").get()?.value === day) return 0;
  }
  let sent = 0;
  for (const { user_id: uid } of db.prepare('SELECT DISTINCT user_id FROM notification_digest').all()) {
    const u = user(uid);
    const items = db.prepare('SELECT * FROM notification_digest WHERE user_id = ? ORDER BY issue_key, id').all(uid);
    db.prepare('DELETE FROM notification_digest WHERE user_id = ? AND id <= ?').run(uid, Math.max(...items.map((i) => i.id)));
    if (!u || !u.active || !u.email_notifications) continue;
    // still allowed to see each issue? (it may have moved or become private since)
    const byIssue = new Map();
    for (const it of items) {
      const row = it.issue_id ? issueRow(it.issue_id) : null;
      if (!row || !canSeeIssue(u, row)) continue;
      if (!byIssue.has(row.id)) byIssue.set(row.id, { row, items: [] });
      byIssue.get(row.id).items.push(it);
    }
    if (!byIssue.size) continue;
    db.prepare("INSERT INTO outbox (kind, target, payload) VALUES ('email', ?, ?)").run(u.email, JSON.stringify(renderDigest([...byIssue.values()])));
    sent += 1;
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('digestSentOn', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(day);
  return sent;
}
function renderDigest(groups) {
  const n = groups.reduce((a, g) => a + g.items.length, 0);
  const subject = `[Trackr] Your daily digest: ${n} update${n === 1 ? '' : 's'} on ${groups.length} issue${groups.length === 1 ? '' : 's'}`;
  const block = (g) => {
    const url = `${APP_URL()}/browse/${g.row.key}`;
    const lines = g.items.map((it) => {
      const ch = JSON.parse(it.changes);
      return `<li style="margin:4px 0"><b>${esc(it.actor)}</b> ${esc(it.headline)}${ch.length ? `: ${ch.map((c) => `${esc(c.field)} <s style="color:#8590a2">${esc(c.fromString ?? 'None')}</s> &rarr; ${esc(c.toString ?? 'None')}`).join(', ')}` : ''}${it.body ? `<div style="color:#5b6475;white-space:pre-wrap">${esc(it.body.slice(0, 200))}</div>` : ''}</li>`;
    }).join('');
    return `<div style="margin:16px 0"><a href="${url}" style="color:#4c3fd1;text-decoration:none;font-size:15px"><b>${esc(g.row.key)}</b> ${esc(g.row.summary)}</a><ul style="padding-left:18px;margin:6px 0">${lines}</ul></div>`;
  };
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;color:#1f2633;max-width:640px">
  <p>Here's what changed on your issues since your last digest.</p>${groups.map(block).join('')}
  <p style="color:#8590a2;font-size:12px">You get one email a day because you chose a daily digest. Change it in your Trackr profile.</p></div>`;
  const text = `Here's what changed on your issues since your last digest.\n\n${groups.map((g) => `${g.row.key} ${g.row.summary}\n${g.items.map((it) => {
    const ch = JSON.parse(it.changes);
    return `  - ${it.actor} ${it.headline}${ch.length ? `: ${ch.map((c) => `${c.field} ${c.fromString ?? 'None'} -> ${c.toString ?? 'None'}`).join(', ')}` : ''}`;
  }).join('\n')}\n${APP_URL()}/browse/${g.row.key}`).join('\n\n')}\n`;
  return { subject, html, text };
}
let digestTimer = null;
export function startDigest() {
  if (digestTimer || process.env.NODE_ENV === 'test') return;
  digestTimer = setInterval(() => { try { runDigest(); } catch (e) { console.error('digest', e); } }, 10 * 60_000);
  digestTimer.unref?.();
}

// ---------------- Delivery worker ----------------
const BACKOFF_MIN = [1, 5, 30, 120, 720]; // minutes between attempts; gives up after 6 attempts

export function signPayload(secret, body) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
}

async function deliver(row) {
  const payload = JSON.parse(row.payload);
  if (row.kind === 'email') {
    const info = await getTransport().sendMail({
      from: mailFrom(), to: row.target,
      // with incoming email on, replying to a notification comments on the issue (its key is in the subject)
      ...(getSetting('inboundAddress') ? { replyTo: getSetting('inboundAddress') } : {}),
      subject: payload.subject, text: payload.text, html: payload.html,
    });
    if (!smtpConfigured() && process.env.NODE_ENV !== 'test') console.log(`[email not sent: SMTP_URL not set] to=${row.target} subject="${payload.subject}"`);
    return info;
  }
  const hook = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(Number(row.target));
  if (!hook || !hook.enabled) return; // deleted/disabled since queued: drop silently
  const body = JSON.stringify(payload);
  const res = await fetch(hook.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'user-agent': 'Trackr-Webhook/1.0',
      'x-trackr-event': payload.webhookEvent, 'x-trackr-delivery': String(row.id),
      'x-trackr-signature': signPayload(hook.secret, body),
    },
    body, signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

let running = false;
export async function processOutbox(limit = 25) {
  if (running) return 0;
  running = true;
  try {
    const rows = db.prepare("SELECT * FROM outbox WHERE status = 'pending' AND next_try_at <= ? ORDER BY id LIMIT ?").all(now(), limit);
    for (const row of rows) {
      try {
        await deliver(row);
        db.prepare("UPDATE outbox SET status = 'sent', attempts = attempts + 1, sent_at = ?, last_error = NULL WHERE id = ?").run(now(), row.id);
      } catch (e) {
        const attempts = row.attempts + 1;
        const giveUp = attempts > BACKOFF_MIN.length;
        const next = new Date(Date.now() + (BACKOFF_MIN[attempts - 1] ?? 0) * 60e3).toISOString();
        db.prepare('UPDATE outbox SET status = ?, attempts = ?, last_error = ?, next_try_at = ? WHERE id = ?')
          .run(giveUp ? 'failed' : 'pending', attempts, String(e.message).slice(0, 500), next, row.id);
      }
    }
    return rows.length;
  } finally { running = false; }
}

export function startOutboxWorker(intervalMs = 5000) {
  const t = setInterval(() => processOutbox().catch((e) => console.error('outbox worker', e)), intervalMs);
  t.unref();
  // keep the table small: drop delivered rows after 30 days
  setInterval(() => db.prepare("DELETE FROM outbox WHERE status = 'sent' AND sent_at < ?").run(new Date(Date.now() - 30 * 864e5).toISOString()), 3600e3).unref();
  return t;
}
