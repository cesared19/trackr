// Automation rules: "when this happens to an issue, if it matches, do these things", per project.
//
// A rule has a trigger, an optional condition (JQL the issue must match) and actions, run in order:
//   triggers   an issue is created · its status changes (optionally from / to a status) · a field changes · a
//              comment is added · on a schedule (every hour, every day at an hour, or every week on a day at an
//              hour), for every issue its JQL finds. Triggers can be narrowed to issue types.
//   actions    move the issue (to a status, along its workflow) · assign it (to its reporter, to whoever triggered
//              the rule, to someone, or to nobody) · set its priority, add or remove a label, set its due date some
//              days ahead · add a comment · move its sub-tasks · move its parent once all its sub-tasks are done ·
//              send an email (to the assignee, reporter, watchers or an address).
// Comments and emails can use {{issue.key}}, {{issue.summary}}, {{issue.status}}, {{issue.type}},
// {{issue.assignee}}, {{issue.reporter}}, {{issue.url}} and {{actor}} (who triggered it).
//
// Rules act as the built-in "Automation" account, inside the project only; their changes go through the same
// service as anyone's (history, notifications, workflow validators), but workflow conditions don't hold them back.
// What a rule does doesn't trigger rules again, so rules can't loop. Each run is logged (the last 200 per rule).
// Only project admins see and change a project's rules.
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, now, tx, HttpError, bus } from './db.js';
import { authenticate } from './auth.js';
import { assertProject } from './permissions.js';
import { runAs } from './viewer.js';
import { compileJql } from './jql.js';
import { addComment, getIssueRow, publicUrl, updateIssue, ISSUE_TYPES, PRIORITIES } from './issues.js';
import { queueEmail } from './notify.js';
import { getSetting } from './settings.js';

db.exec(`
CREATE TABLE IF NOT EXISTS automation_rules (
  id          INTEGER PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  trigger     TEXT NOT NULL,             -- JSON
  condition   TEXT NOT NULL DEFAULT '',  -- JQL
  actions     TEXT NOT NULL,             -- JSON list
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  last_run_at TEXT
);
CREATE TABLE IF NOT EXISTS automation_runs (
  id        INTEGER PRIMARY KEY,
  rule_id   INTEGER NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  issue_key TEXT,
  status    TEXT NOT NULL,              -- success, no-match, error
  message   TEXT NOT NULL DEFAULT '',
  at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_automation_runs_rule ON automation_runs(rule_id, id);
`);

export const TRIGGERS = ['created', 'transitioned', 'fieldChanged', 'commented', 'scheduled'];
export const ACTIONS = ['transition', 'assign', 'setPriority', 'addLabel', 'removeLabel', 'dueInDays', 'comment', 'transitionSubtasks', 'transitionParent', 'email'];
const EVERY = ['hour', 'day', 'week'];

/** The account rules act as, made the first time it's needed. */
export function automationAccount() {
  const row = db.prepare("SELECT * FROM users WHERE email = 'automation@trackr.app'").get();
  if (row) return row;
  const id = db.prepare("INSERT INTO users (email, display_name, password_hash, role, kind, email_notifications) VALUES ('automation@trackr.app', 'Automation', ?, 'member', 'app', 0)")
    .run(`!${crypto.randomBytes(24).toString('hex')}`).lastInsertRowid;
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

const statusRow = (v) => (v == null || v === '' ? null : db.prepare('SELECT * FROM statuses WHERE id = ? OR name = ? COLLATE NOCASE').get(Number(v) || -1, String(v)));
const userRow = (id) => (id == null ? null : db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)));

// ---------------- checking what an admin saves ----------------
function cleanTrigger(t = {}) {
  if (!TRIGGERS.includes(t.type)) throw new HttpError(400, '', { trigger: 'Choose what starts the rule.' });
  const out = { type: t.type, issueTypes: Array.isArray(t.issueTypes) ? t.issueTypes.filter((x) => ISSUE_TYPES.includes(x)) : [] };
  if (t.type === 'transitioned') {
    for (const k of ['from', 'to']) {
      if (t[k] == null || t[k] === '') continue;
      const s = statusRow(t[k]);
      if (!s) throw new HttpError(400, '', { trigger: `Unknown status: ${t[k]}` });
      out[k] = String(s.id);
    }
  }
  if (t.type === 'fieldChanged') {
    if (!String(t.field ?? '').trim()) throw new HttpError(400, '', { trigger: 'Choose the field to watch.' });
    out.field = String(t.field).trim();
  }
  if (t.type === 'scheduled') {
    const every = EVERY.includes(t.every) ? t.every : 'day';
    out.every = every;
    out.hour = Math.min(Math.max(Number(t.hour ?? 9) || 0, 0), 23);
    out.weekday = Math.min(Math.max(Number(t.weekday ?? 1) || 0, 0), 6); // 0 = Sunday
  }
  return out;
}
function cleanActions(list, project) {
  if (!Array.isArray(list) || !list.length) throw new HttpError(400, '', { actions: 'Add at least one action.' });
  if (list.length > 20) throw new HttpError(400, '', { actions: 'Use at most 20 actions.' });
  return list.map((a) => {
    if (!ACTIONS.includes(a?.type)) throw new HttpError(400, '', { actions: `Unknown action: ${a?.type}` });
    const out = { type: a.type };
    if (['transition', 'transitionSubtasks', 'transitionParent'].includes(a.type)) {
      const s = statusRow(a.to);
      if (!s) throw new HttpError(400, '', { actions: 'Choose the status to move to.' });
      out.to = String(s.id);
    }
    if (a.type === 'assign') {
      if (['reporter', 'trigger', 'none'].includes(a.to)) out.to = a.to;
      else {
        const u = userRow(a.to);
        if (!u) throw new HttpError(400, '', { actions: 'Choose who to assign issues to.' });
        out.to = String(u.id);
      }
    }
    if (a.type === 'setPriority') {
      if (!PRIORITIES.includes(a.value)) throw new HttpError(400, '', { actions: 'Choose a priority.' });
      out.value = a.value;
    }
    if (a.type === 'addLabel' || a.type === 'removeLabel') {
      const v = String(a.value ?? '').trim().replace(/\s+/g, '-');
      if (!v) throw new HttpError(400, '', { actions: 'Enter the label.' });
      out.value = v.slice(0, 100);
    }
    if (a.type === 'dueInDays') {
      const n = Number(a.value);
      if (!Number.isInteger(n) || n < 0 || n > 3650) throw new HttpError(400, '', { actions: 'Due in how many days (0 to 3650)?' });
      out.value = n;
    }
    if (a.type === 'comment') {
      if (!String(a.body ?? '').trim()) throw new HttpError(400, '', { actions: 'Write the comment.' });
      out.body = String(a.body).slice(0, 5000);
    }
    if (a.type === 'email') {
      const to = String(a.to ?? '');
      if (!['assignee', 'reporter', 'watchers'].includes(to) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new HttpError(400, '', { actions: 'Send the email to the assignee, reporter, watchers or an address.' });
      if (!String(a.subject ?? '').trim()) throw new HttpError(400, '', { actions: 'Give the email a subject.' });
      Object.assign(out, { to, subject: String(a.subject).slice(0, 200), body: String(a.body ?? '').slice(0, 5000) });
    }
    return out;
  });
  void project;
}
function cleanCondition(jql, project) {
  const q = String(jql ?? '').trim();
  if (!q) return '';
  try { compileJql(`project = "${project.key}" AND (${q})`, { unrestricted: true }); } catch (e) { throw new HttpError(400, '', { condition: `The condition isn't valid JQL: ${e.message}` }); }
  return q.slice(0, 2000);
}

const serializeRule = (r) => ({
  id: String(r.id), name: r.name, enabled: !!r.enabled, trigger: JSON.parse(r.trigger), condition: r.condition, actions: JSON.parse(r.actions),
  createdBy: userRow(r.created_by)?.display_name ?? null, created: r.created_at, updated: r.updated_at, lastRun: r.last_run_at,
  runs: db.prepare("SELECT status, COUNT(*) n FROM automation_runs WHERE rule_id = ? AND status != 'no-match' GROUP BY status").all(r.id).reduce((o, x) => ({ ...o, [x.status]: x.n }), {}),
});

// ---------------- running ----------------
const fill = (text, issue, actor) => String(text ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) => {
  const st = db.prepare('SELECT name FROM statuses WHERE id = ?').get(issue.status_id)?.name;
  return ({
    'issue.key': issue.key, 'issue.summary': issue.summary, 'issue.status': st, 'issue.type': issue.type,
    'issue.assignee': userRow(issue.assignee_id)?.display_name ?? 'Unassigned', 'issue.reporter': userRow(issue.reporter_id)?.display_name ?? '',
    'issue.url': `${publicUrl()}/browse/${issue.key}`, actor: actor?.display_name ?? 'Someone',
  })[k] ?? m;
});
const matches = (rule, issue) => !rule.condition || db.prepare(`SELECT 1 FROM issues i WHERE i.id = ? AND (${compileJql(rule.condition, { unrestricted: true }).where})`)
  .get(issue.id, ...compileJql(rule.condition, { unrestricted: true }).params);

/** Does one rule's actions on one issue. Returns a line for the log. */
function act(rule, issueId, actor) {
  const bot = automationAccount();
  const done = [];
  for (const a of JSON.parse(rule.actions)) {
    const issue = getIssueRow(issueId); // fresh: earlier actions may have changed it
    switch (a.type) {
      case 'transition':
        if (String(issue.status_id) !== a.to) { updateIssue(issue.id, { status: a.to }, bot.id); done.push(`moved to ${statusRow(a.to).name}`); }
        break;
      case 'assign': {
        const to = a.to === 'reporter' ? issue.reporter_id : a.to === 'trigger' ? actor?.id ?? null : a.to === 'none' ? null : Number(a.to);
        if ((issue.assignee_id ?? null) !== (to ?? null)) { updateIssue(issue.id, { assignee: to == null ? null : String(to) }, bot.id); done.push(to ? `assigned to ${userRow(to)?.display_name}` : 'unassigned'); }
        break;
      }
      case 'setPriority':
        if (issue.priority !== a.value) { updateIssue(issue.id, { priority: a.value }, bot.id); done.push(`priority ${a.value}`); }
        break;
      case 'addLabel': case 'removeLabel': {
        const labels = JSON.parse(issue.labels || '[]');
        const next = a.type === 'addLabel' ? [...new Set([...labels, a.value])] : labels.filter((l) => l !== a.value);
        if (next.length !== labels.length) { updateIssue(issue.id, { labels: next }, bot.id); done.push(`${a.type === 'addLabel' ? 'added' : 'removed'} label ${a.value}`); }
        break;
      }
      case 'dueInDays': {
        const d = new Date(Date.now() + a.value * 864e5).toISOString().slice(0, 10);
        if (issue.due_date !== d) { updateIssue(issue.id, { duedate: d }, bot.id); done.push(`due ${d}`); }
        break;
      }
      case 'comment':
        addComment(issue, bot.id, fill(a.body, issue, actor)); done.push('commented');
        break;
      case 'transitionSubtasks': {
        const subs = db.prepare("SELECT * FROM issues WHERE parent_id = ? AND type = 'Subtask'").all(issue.id).filter((s) => String(s.status_id) !== a.to);
        for (const s of subs) updateIssue(s.id, { status: a.to }, bot.id);
        if (subs.length) done.push(`moved ${subs.length} sub-task${subs.length === 1 ? '' : 's'} to ${statusRow(a.to).name}`);
        break;
      }
      case 'transitionParent': {
        if (!issue.parent_id) break;
        const open = db.prepare(`SELECT COUNT(*) n FROM issues i JOIN statuses s ON s.id = i.status_id WHERE i.parent_id = ? AND i.type = 'Subtask' AND s.category != 'done'`).get(issue.parent_id).n;
        const parent = getIssueRow(issue.parent_id);
        if (!open && String(parent.status_id) !== a.to) { updateIssue(parent.id, { status: a.to }, bot.id); done.push(`moved ${parent.key} to ${statusRow(a.to).name}`); }
        break;
      }
      case 'email': {
        const to = a.to === 'assignee' ? [userRow(issue.assignee_id)?.email] : a.to === 'reporter' ? [userRow(issue.reporter_id)?.email]
          : a.to === 'watchers' ? db.prepare('SELECT u.email FROM watchers w JOIN users u ON u.id = w.user_id WHERE w.issue_id = ? AND u.active = 1').all(issue.id).map((r) => r.email)
            : [a.to];
        const body = fill(a.body, issue, actor);
        for (const addr of to.filter(Boolean)) queueEmail(addr, { subject: fill(a.subject, issue, actor), text: `${body}\n\n${publicUrl()}/browse/${issue.key}`, html: `<p style="white-space:pre-wrap">${body.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</p><p><a href="${publicUrl()}/browse/${issue.key}">${issue.key}</a></p>` });
        if (to.filter(Boolean).length) done.push(`emailed ${to.filter(Boolean).length}`);
        break;
      }
      default: break;
    }
  }
  return done.join(', ') || 'nothing to change';
}

const logRun = (rule, key, status, message) => {
  db.prepare('INSERT INTO automation_runs (rule_id, issue_key, status, message, at) VALUES (?, ?, ?, ?, ?)').run(rule.id, key, status, String(message).slice(0, 500), now());
  db.prepare('UPDATE automation_rules SET last_run_at = ? WHERE id = ?').run(now(), rule.id);
  // keep the last 200 runs of each rule
  db.prepare('DELETE FROM automation_runs WHERE rule_id = ? AND id NOT IN (SELECT id FROM automation_runs WHERE rule_id = ? ORDER BY id DESC LIMIT 200)').run(rule.id, rule.id);
};
/** Runs one rule on one issue, as the Automation account: checks its condition, then its actions, in one transaction. */
function runOn(rule, issueId, actor, { quietNoMatch = true } = {}) {
  const issue = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
  if (!issue) return;
  const bot = automationAccount();
  runAs(bot, () => {
    try {
      if (!matches(rule, issue)) { if (!quietNoMatch) logRun(rule, issue.key, 'no-match', "The issue didn't match the condition."); return; }
      const msg = tx(() => act(rule, issue.id, actor));
      logRun(rule, issue.key, 'success', msg);
    } catch (e) {
      logRun(rule, issue.key, 'error', e.message || Object.values(e.fields ?? {}).join(' ') || 'Failed.');
    }
  });
}

/** The rules of a project a trigger fires, for an issue of a type. */
const rulesFor = (projectId, type, issueType) => db.prepare('SELECT * FROM automation_rules WHERE project_id = ? AND enabled = 1').all(projectId)
  .filter((r) => { const t = JSON.parse(r.trigger); return t.type === type && (!t.issueTypes.length || t.issueTypes.includes(issueType)); });

let wired = false;
/** Listens to what happens to issues. Changes the Automation account makes don't trigger rules (no loops). */
export function wireAutomation() {
  if (wired) return;
  wired = true;
  const bot = () => automationAccount().id;
  const later = (fn) => setImmediate(() => { try { fn(); } catch (e) { console.error('[automation]', e); } });
  bus.on('issue_created', ({ issueId, actorId }) => later(() => {
    if (actorId === bot()) return;
    const issue = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
    if (!issue) return;
    for (const r of rulesFor(issue.project_id, 'created', issue.type)) runOn(r, issueId, userRow(actorId));
  }));
  bus.on('issue_updated', ({ issueId, actorId, changes = [] }) => later(() => {
    if (actorId === bot()) return;
    const issue = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
    if (!issue) return;
    const status = changes.find((c) => c.field === 'status');
    if (status) {
      const fromId = statusRow(status.fromString)?.id, toId = statusRow(status.toString)?.id;
      for (const r of rulesFor(issue.project_id, 'transitioned', issue.type)) {
        const t = JSON.parse(r.trigger);
        if ((t.from && String(fromId) !== t.from) || (t.to && String(toId) !== t.to)) continue;
        runOn(r, issueId, userRow(actorId));
      }
    }
    for (const r of rulesFor(issue.project_id, 'fieldChanged', issue.type)) {
      const field = JSON.parse(r.trigger).field.toLowerCase();
      if (changes.some((c) => String(c.field).toLowerCase() === field || (field === 'fixversions' && c.field === 'Fix Version') || (field === 'components' && c.field === 'Component'))) runOn(r, issueId, userRow(actorId));
    }
  }));
  bus.on('comment_created', ({ issueId, actorId }) => later(() => {
    if (actorId === bot()) return;
    const issue = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
    if (!issue) return;
    for (const r of rulesFor(issue.project_id, 'commented', issue.type)) runOn(r, issueId, userRow(actorId));
  }));
}

// ---------------- schedules ----------------
/** When a scheduled rule is next due after `from` (server time zone hours, as Trackr's other dates). */
function dueAfter(t, from) {
  const d = new Date(from);
  if (t.every === 'hour') { d.setUTCMinutes(0, 0, 0); d.setUTCHours(d.getUTCHours() + 1); return d; }
  const tz = getSetting('timezone') || 'UTC';
  // the next moment whose local hour is t.hour (and weekday, weekly) after `from`
  const local = (x) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(x).map((p) => [p.type, p.value]));
    return { hour: Number(parts.hour), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday) };
  };
  d.setUTCMinutes(0, 0, 0);
  for (let i = 1; i <= 24 * 8; i++) {
    const c = new Date(d.getTime() + i * 3600e3);
    const l = local(c);
    if (l.hour === t.hour && (t.every === 'day' || l.weekday === t.weekday)) return c;
  }
  return new Date(from.getTime() + 864e5);
}
/** Runs scheduled rules that are due at `at`: each on every issue of its project its JQL finds (up to 500). */
export function runScheduled(at = new Date(), { force = null } = {}) {
  const rules = db.prepare('SELECT * FROM automation_rules WHERE enabled = 1').all().filter((r) => JSON.parse(r.trigger).type === 'scheduled');
  let ran = 0;
  for (const r of rules) {
    if (force && r.id !== force) continue;
    const t = JSON.parse(r.trigger);
    const since = new Date(r.last_run_at ?? r.created_at);
    if (!force && dueAfter(t, since) > at) continue;
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(r.project_id);
    const q = compileJql(`project = "${project.key}"${r.condition ? ` AND (${r.condition})` : ''}`, { unrestricted: true });
    const ids = db.prepare(`SELECT i.id FROM issues i WHERE ${q.where} ORDER BY i.id LIMIT 500`).all(...q.params).map((x) => x.id);
    for (const id of ids) {
      const issue = db.prepare('SELECT type FROM issues WHERE id = ?').get(id);
      if (t.issueTypes.length && !t.issueTypes.includes(issue.type)) continue;
      runOn({ ...r, condition: '' }, id, null); // the JQL already chose these issues
    }
    if (!ids.length) logRun(r, null, 'no-match', 'No issue matched.');
    else db.prepare('UPDATE automation_rules SET last_run_at = ? WHERE id = ?').run(at.toISOString(), r.id);
    ran++;
  }
  return ran;
}
let ticker = null;
export function startAutomationSchedule() {
  if (ticker || process.env.NODE_ENV === 'test') return;
  ticker = setInterval(() => { try { runScheduled(); } catch (e) { console.error('[automation schedule]', e); } }, 60_000);
  ticker.unref?.();
}

// ---------------- REST: /rest/trackr/1.0/project/:key/automation ----------------
export const automationApi = Router();
automationApi.use('/project', authenticate);
const projectOf = (req) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(String(req.params.key), Number(req.params.key) || -1);
  if (!p) throw new HttpError(404, `No project could be found with key '${req.params.key}'.`);
  assertProject(req.user, p, 'admin');
  return p;
};
const ruleOf = (p, id) => {
  const r = db.prepare('SELECT * FROM automation_rules WHERE id = ? AND project_id = ?').get(Number(id), p.id);
  if (!r) throw new HttpError(404, 'Rule not found.');
  return r;
};
automationApi.get('/project/:key/automation', (req, res) => {
  const p = projectOf(req);
  res.json({ rules: db.prepare('SELECT * FROM automation_rules WHERE project_id = ? ORDER BY id').all(p.id).map(serializeRule), triggers: TRIGGERS, actions: ACTIONS });
});
function saveRule(p, b, user, existing) {
  const name = String(b.name ?? existing?.name ?? '').trim().slice(0, 120);
  if (!name) throw new HttpError(400, '', { name: 'Name the rule.' });
  const trigger = cleanTrigger(b.trigger ?? (existing && JSON.parse(existing.trigger)));
  const condition = b.condition !== undefined ? cleanCondition(b.condition, p) : existing?.condition ?? '';
  const actions = cleanActions(b.actions ?? (existing && JSON.parse(existing.actions)), p);
  const enabled = b.enabled === undefined ? (existing ? existing.enabled : 1) : (b.enabled ? 1 : 0);
  const ts = now();
  if (existing) {
    db.prepare('UPDATE automation_rules SET name = ?, enabled = ?, trigger = ?, condition = ?, actions = ?, updated_at = ? WHERE id = ?')
      .run(name, enabled, JSON.stringify(trigger), condition, JSON.stringify(actions), ts, existing.id);
    return db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(existing.id);
  }
  const id = db.prepare('INSERT INTO automation_rules (project_id, name, enabled, trigger, condition, actions, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(p.id, name, enabled, JSON.stringify(trigger), condition, JSON.stringify(actions), user.id, ts, ts).lastInsertRowid;
  return db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(id);
}
automationApi.post('/project/:key/automation', (req, res) => { const p = projectOf(req); res.status(201).json(serializeRule(saveRule(p, req.body ?? {}, req.user))); });
automationApi.put('/project/:key/automation/:id', (req, res) => { const p = projectOf(req); res.json(serializeRule(saveRule(p, req.body ?? {}, req.user, ruleOf(p, req.params.id)))); });
automationApi.delete('/project/:key/automation/:id', (req, res) => {
  const p = projectOf(req);
  db.prepare('DELETE FROM automation_rules WHERE id = ?').run(ruleOf(p, req.params.id).id);
  res.status(204).end();
});
automationApi.get('/project/:key/automation/:id/runs', (req, res) => {
  const p = projectOf(req);
  const r = ruleOf(p, req.params.id);
  res.json({ runs: db.prepare('SELECT * FROM automation_runs WHERE rule_id = ? ORDER BY id DESC LIMIT 100').all(r.id).map((x) => ({ issueKey: x.issue_key, status: x.status, message: x.message, at: x.at })) });
});
/** Run a rule now: on one issue (any trigger), or a scheduled rule on what its JQL finds. */
automationApi.post('/project/:key/automation/:id/run', (req, res) => {
  const p = projectOf(req);
  const r = ruleOf(p, req.params.id);
  if (JSON.parse(r.trigger).type === 'scheduled' && !req.body?.issueKey) runScheduled(new Date(), { force: r.id });
  else {
    const issue = getIssueRow(String(req.body?.issueKey ?? ''));
    if (issue.project_id !== p.id) throw new HttpError(400, `${issue.key} is not in ${p.key}.`);
    runOn(r, issue.id, req.user, { quietNoMatch: false });
  }
  res.json(serializeRule(db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(r.id)));
});
