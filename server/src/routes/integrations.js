// Integrations: outgoing webhooks (like Jira's /rest/webhooks/1.0/webhook), personal API tokens,
// email delivery status and the outbound delivery log.
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, HttpError } from '../db.js';
import { authenticate, requireAdmin, createApiToken } from '../auth.js';
import { WEBHOOK_EVENTS, smtpConfigured, processOutbox, mailFrom } from '../notify.js';
import { compileJql } from '../jql.js';

export const integrations = Router();
integrations.use(authenticate);

// ---------------- Webhooks (admin) ----------------
const serializeHook = (h, { withSecret = false } = {}) => {
  const stats = db.prepare(`SELECT SUM(status = 'sent') AS sent, SUM(status = 'failed') AS failed, SUM(status = 'pending') AS pending
    FROM outbox WHERE kind = 'webhook' AND target = ?`).get(String(h.id));
  return {
    id: String(h.id), name: h.name, url: h.url, events: JSON.parse(h.events), jqlFilter: h.jql, enabled: !!h.enabled,
    created: h.created_at, deliveries: { sent: stats.sent ?? 0, failed: stats.failed ?? 0, pending: stats.pending ?? 0 },
    ...(withSecret ? { secret: h.secret } : {}),
  };
};

function validateHook(b, existing) {
  const url = b.url ?? existing?.url;
  if (!url || !/^https?:\/\/[^\s]+$/i.test(url)) throw new HttpError(400, 'A valid http(s) URL is required.');
  const events = b.events ?? (existing ? JSON.parse(existing.events) : []);
  if (!Array.isArray(events) || !events.length) throw new HttpError(400, 'Select at least one event.');
  const bad = events.filter((e) => !WEBHOOK_EVENTS.includes(e));
  if (bad.length) throw new HttpError(400, `Unknown event(s): ${bad.join(', ')}. Allowed: ${WEBHOOK_EVENTS.join(', ')}`);
  const jql = b.jqlFilter ?? existing?.jql ?? '';
  if (jql) compileJql(jql, {});
  return { url, events, jql, name: (b.name ?? existing?.name ?? '').trim() || new URL(url).host };
}

integrations.get('/webhooks/1.0/events', (_req, res) => res.json(WEBHOOK_EVENTS));
integrations.get('/webhooks/1.0/webhook', requireAdmin, (_req, res) => res.json(db.prepare('SELECT * FROM webhooks ORDER BY id').all().map((h) => serializeHook(h))));
integrations.post('/webhooks/1.0/webhook', requireAdmin, (req, res) => {
  const v = validateHook(req.body ?? {});
  const secret = crypto.randomBytes(24).toString('hex');
  const info = db.prepare('INSERT INTO webhooks (name, url, events, jql, secret, created_by) VALUES (?,?,?,?,?,?)')
    .run(v.name, v.url, JSON.stringify(v.events), v.jql, secret, req.user.id);
  res.status(201).json(serializeHook(db.prepare('SELECT * FROM webhooks WHERE id = ?').get(info.lastInsertRowid), { withSecret: true }));
});
const getHook = (id) => {
  const h = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(Number(id));
  if (!h) throw new HttpError(404, 'Webhook not found.');
  return h;
};
integrations.get('/webhooks/1.0/webhook/:id', requireAdmin, (req, res) => res.json(serializeHook(getHook(req.params.id), { withSecret: true })));
integrations.put('/webhooks/1.0/webhook/:id', requireAdmin, (req, res) => {
  const h = getHook(req.params.id);
  const v = validateHook(req.body ?? {}, h);
  const enabled = req.body?.enabled === undefined ? h.enabled : (req.body.enabled ? 1 : 0);
  db.prepare('UPDATE webhooks SET name = ?, url = ?, events = ?, jql = ?, enabled = ? WHERE id = ?').run(v.name, v.url, JSON.stringify(v.events), v.jql, enabled, h.id);
  res.json(serializeHook(getHook(h.id)));
});
integrations.delete('/webhooks/1.0/webhook/:id', requireAdmin, (req, res) => {
  const h = getHook(req.params.id);
  db.prepare('DELETE FROM webhooks WHERE id = ?').run(h.id);
  db.prepare("DELETE FROM outbox WHERE kind = 'webhook' AND target = ? AND status = 'pending'").run(String(h.id));
  res.status(204).end();
});
// Send a test "ping" right now and report the outcome
integrations.post('/webhooks/1.0/webhook/:id/test', requireAdmin, async (req, res) => {
  const h = getHook(req.params.id);
  const payload = { timestamp: Date.now(), webhookEvent: 'ping', webhook: { id: String(h.id), name: h.name } };
  const info = db.prepare("INSERT INTO outbox (kind, target, payload) VALUES ('webhook', ?, ?)").run(String(h.id), JSON.stringify(payload));
  await processOutbox(50);
  const row = db.prepare('SELECT status, last_error FROM outbox WHERE id = ?').get(info.lastInsertRowid);
  res.json({ ok: row.status === 'sent', error: row.last_error });
});

// ---------------- Delivery log (admin) ----------------
integrations.get('/delivery/log', requireAdmin, (req, res) => {
  const kind = ['email', 'webhook'].includes(req.query.kind) ? req.query.kind : null;
  const rows = db.prepare(`SELECT id, kind, target, status, attempts, last_error, created_at, sent_at, next_try_at,
      json_extract(payload, '$.subject') AS subject, json_extract(payload, '$.webhookEvent') AS event
    FROM outbox ${kind ? 'WHERE kind = ?' : ''} ORDER BY id DESC LIMIT 200`).all(...(kind ? [kind] : []));
  res.json({
    email: { configured: smtpConfigured(), from: smtpConfigured() ? mailFrom() : null },
    values: rows.map((r) => ({
      id: r.id, kind: r.kind, status: r.status, attempts: r.attempts, error: r.last_error, created: r.created_at, sent: r.sent_at,
      nextAttempt: r.status === 'pending' ? r.next_try_at : null,
      target: r.kind === 'webhook' ? (db.prepare('SELECT name FROM webhooks WHERE id = ?').get(Number(r.target))?.name ?? `webhook #${r.target}`) : r.target,
      description: r.subject ?? r.event,
    })),
  });
});
integrations.post('/delivery/:id/retry', requireAdmin, (req, res) => {
  db.prepare("UPDATE outbox SET status = 'pending', next_try_at = ?, attempts = 0 WHERE id = ? AND status = 'failed'").run(new Date().toISOString(), Number(req.params.id));
  res.status(204).end();
});
integrations.post('/delivery/test-email', requireAdmin, async (req, res) => {
  const payload = { subject: '[Trackr] Test email', text: 'If you can read this, Trackr email notifications are working.', html: '<p>If you can read this, Trackr email notifications are working.</p>' };
  const info = db.prepare("INSERT INTO outbox (kind, target, payload) VALUES ('email', ?, ?)").run(req.user.email, JSON.stringify(payload));
  await processOutbox(50);
  const row = db.prepare('SELECT status, last_error FROM outbox WHERE id = ?').get(info.lastInsertRowid);
  res.json({ ok: row.status === 'sent', configured: smtpConfigured(), error: row.last_error, to: req.user.email });
});

// ---------------- Personal API tokens ----------------
integrations.get('/api/2/myself/tokens', (req, res) => {
  res.json(db.prepare('SELECT id, label, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC').all(req.user.id)
    .map((t) => ({ id: String(t.id), label: t.label, created: t.created_at, lastUsed: t.last_used_at })));
});
integrations.post('/api/2/myself/tokens', (req, res) => {
  const label = String(req.body?.label ?? '').trim();
  if (!label) throw new HttpError(400, 'Give the token a label so you can recognise it later.');
  const { id, token } = createApiToken(req.user.id, label);
  res.status(201).json({ id: String(id), label, token }); // shown once
});
integrations.delete('/api/2/myself/tokens/:id', (req, res) => {
  db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.status(204).end();
});
