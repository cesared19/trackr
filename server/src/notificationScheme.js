// Notification settings per project: who gets an email for which kind of change.
//
// Each event (an issue created, assigned, moved to another status, commented on, given a file, or otherwise changed)
// has a list of recipients: the assignee, the reporter, the watchers, the project lead, the project's admins, every
// member, named groups or named people. A project starts with what Trackr always did (assignee, reporter and
// watchers for everything). People @mentioned in a comment always hear about it. Whoever made the change doesn't,
// nor anyone who may not see the issue, nor anyone who turned emails off; those who chose a daily digest get it there.
//
// GET / PUT /rest/trackr/1.0/project/:key/notifications (project admins).
import { Router } from 'express';
import { db, HttpError } from './db.js';
import { authenticate } from './auth.js';
import { assertProject } from './permissions.js';
import { subtreeIds } from './groups.js';

export const EVENTS = [
  { key: 'created', name: 'Issue created' },
  { key: 'assigned', name: 'Issue assigned' },
  { key: 'status', name: 'Status changed', about: 'Moved through the workflow, including resolved and reopened' },
  { key: 'commented', name: 'Comment added' },
  { key: 'attached', name: 'File attached' },
  { key: 'updated', name: 'Other changes', about: 'Summary, description, priority, dates, labels and other fields' },
];
export const ROLES = [
  { key: 'assignee', name: 'Assignee' },
  { key: 'reporter', name: 'Reporter' },
  { key: 'watchers', name: 'Watchers' },
  { key: 'lead', name: 'Project lead' },
  { key: 'admins', name: 'Project admins' },
  { key: 'members', name: 'Everyone in the project' },
];
const DEFAULT = ['assignee', 'reporter', 'watchers'];

db.exec(`CREATE TABLE IF NOT EXISTS project_notifications (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  event      TEXT NOT NULL,
  recipients TEXT NOT NULL,  -- JSON: ["assignee", "watchers", "group:3", "user:7"]
  PRIMARY KEY (project_id, event)
)`);

export function schemeFor(projectId) {
  const rows = new Map(db.prepare('SELECT event, recipients FROM project_notifications WHERE project_id = ?').all(projectId).map((r) => [r.event, JSON.parse(r.recipients)]));
  return Object.fromEntries(EVENTS.map((e) => [e.key, rows.get(e.key) ?? DEFAULT]));
}

/** The kinds of event an issue update counts as, from its changes. */
export function eventsOfChanges(changes) {
  const fields = new Set(changes.map((c) => c.field).filter((f) => f !== 'rank'));
  const out = [];
  if (fields.has('assignee')) out.push('assigned');
  if (fields.has('status') || fields.has('resolution')) out.push('status');
  for (const f of ['assignee', 'status', 'resolution']) fields.delete(f);
  if (fields.size) out.push('updated');
  return out;
}

/** User ids the project's settings name for any of these events on this issue (before the actor and visibility are taken out). */
export function schemeRecipients(issue, events) {
  const scheme = schemeFor(issue.project_id);
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(issue.project_id);
  const ids = new Set();
  const want = new Set(events.flatMap((e) => scheme[e] ?? DEFAULT));
  for (const r of want) {
    if (r === 'assignee') ids.add(issue.assignee_id);
    else if (r === 'reporter') ids.add(issue.reporter_id);
    else if (r === 'watchers') for (const w of db.prepare('SELECT user_id FROM watchers WHERE issue_id = ?').all(issue.id)) ids.add(w.user_id);
    else if (r === 'lead') ids.add(project?.lead_id);
    else if (r === 'admins' || r === 'members') {
      const roles = r === 'admins' ? ['admin'] : ['viewer', 'member', 'admin'];
      const q = roles.map(() => '?').join(',');
      for (const m of db.prepare(`SELECT user_id FROM project_members WHERE project_id = ? AND role IN (${q})`).all(issue.project_id, ...roles)) ids.add(m.user_id);
      for (const g of db.prepare(`SELECT group_id FROM project_group_roles WHERE project_id = ? AND role IN (${q})`).all(issue.project_id, ...roles)) addGroup(ids, g.group_id);
    } else if (r.startsWith('group:')) addGroup(ids, Number(r.slice(6)));
    else if (r.startsWith('user:')) ids.add(Number(r.slice(5)));
  }
  ids.delete(null); ids.delete(undefined);
  return ids;
}
function addGroup(ids, groupId) {
  const sub = subtreeIds(groupId);
  if (!sub.length) return;
  for (const m of db.prepare(`SELECT user_id FROM group_members WHERE group_id IN (${sub.map(() => '?').join(',')})`).all(...sub)) ids.add(m.user_id);
}

function cleanRecipients(list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'recipients must be a list.');
  const out = [];
  for (const r of list.map(String)) {
    if (ROLES.some((x) => x.key === r)) out.push(r);
    else if (/^group:\d+$/.test(r)) { if (!db.prepare('SELECT 1 FROM groups WHERE id = ?').get(Number(r.slice(6)))) throw new HttpError(400, `No group ${r.slice(6)}.`); out.push(r); }
    else if (/^user:\d+$/.test(r)) { if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(Number(r.slice(5)))) throw new HttpError(400, `No user ${r.slice(5)}.`); out.push(r); }
    else throw new HttpError(400, `Unknown recipient: ${r}.`);
  }
  return [...new Set(out)];
}

const describe = (r) => {
  const role = ROLES.find((x) => x.key === r);
  if (role) return { id: r, kind: 'role', name: role.name };
  if (r.startsWith('group:')) return { id: r, kind: 'group', name: db.prepare('SELECT name FROM groups WHERE id = ?').get(Number(r.slice(6)))?.name ?? 'Deleted group' };
  const u = db.prepare('SELECT display_name FROM users WHERE id = ?').get(Number(r.slice(5)));
  return { id: r, kind: 'user', name: u?.display_name ?? 'Deleted person' };
};

export const notificationSchemeApi = Router();
const projectOf = (req) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(req.params.key));
  if (!p) throw new HttpError(404, `No project could be found with key '${req.params.key}'.`);
  assertProject(req.user, p, 'admin');
  return p;
};
const answer = (p) => {
  const s = schemeFor(p.id);
  return { events: EVENTS.map((e) => ({ ...e, recipients: s[e.key].map(describe) })), roles: ROLES, defaults: DEFAULT };
};
notificationSchemeApi.get('/project/:key/notifications', authenticate, (req, res) => res.json(answer(projectOf(req))));
notificationSchemeApi.put('/project/:key/notifications', authenticate, (req, res) => {
  const p = projectOf(req);
  const body = req.body?.events ?? {};
  const up = db.prepare('INSERT INTO project_notifications (project_id, event, recipients) VALUES (?,?,?) ON CONFLICT(project_id, event) DO UPDATE SET recipients = excluded.recipients');
  for (const [event, list] of Object.entries(body)) {
    if (!EVENTS.some((e) => e.key === event)) throw new HttpError(400, `Unknown event: ${event}.`);
    up.run(p.id, event, JSON.stringify(cleanRecipients(list)));
  }
  if (req.body?.reset) db.prepare('DELETE FROM project_notifications WHERE project_id = ?').run(p.id);
  res.json(answer(p));
});
