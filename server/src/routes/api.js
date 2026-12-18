// Core platform API — mirrors the layout of Jira's /rest/api/2
import { Router } from 'express';
import { db, tx, now, HttpError, bus, LANGUAGES } from '../db.js';
import { authenticate, requireAdmin, hashPassword, pickColor } from '../auth.js';
import { serializeMe, parseUserTypeId } from '../userTypes.js';
import {
  ISSUE_TYPES, PRIORITIES, serializeUser, serializeStatus, serializeIssue, serializeIssues,
  getIssueRow, createIssue, updateIssue, serializeComment, addComment,
} from '../issues.js';
import { compileJql } from '../jql.js';
import { currentViewer } from '../viewer.js';
import { identitiesOf } from '../sso.js';
import { THEMES } from '../myAccount.js';
import { can, permissionsIn, assertProject, assertIssue, assertOwnOrAll, browseSql, issueSeenSql, ACCESS_LEVELS, peopleVisibleTo } from '../permissions.js';
import { projectStatuses, transitionsFor, transitionForm } from '../workflows.js';
import { setPhoto, removePhoto } from '../avatarPhotos.js';
import { signOutOfTools } from '../toolSessions.js';
import { removeStoredFiles } from './attachments.js';

export const api = Router();
api.use(authenticate);

// ---------------- Myself & users ----------------
// with the parts of Trackr this person has (their user type): the web app only loads those
api.get('/myself', (req, res) => res.json(serializeMe(req.user)));
// Profile photos: your own, or anyone's for Trackr admins. Body: { image: "data:image/webp;base64,..." }
const photoTarget = (req, id) => {
  const target = id === 'me' ? req.user : db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.id !== req.user.id && req.user.role !== 'admin') throw new HttpError(403, 'Only administrators can change someone else\'s photo.');
  return target;
};
api.put(['/myself/avatar', '/user/:id/avatar'], (req, res) => {
  const target = photoTarget(req, req.params.id ?? 'me');
  setPhoto(target.id, req.body?.image);
  res.json(serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(target.id)));
});
api.delete(['/myself/avatar', '/user/:id/avatar'], (req, res) => {
  const target = photoTarget(req, req.params.id ?? 'me');
  removePhoto(target.id);
  res.json(serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(target.id)));
});

api.get('/user/search', (req, res) => {
  const q = `%${req.query.query ?? ''}%`;
  const rows = db.prepare(
    `SELECT * FROM users WHERE kind = 'person' AND (display_name LIKE ? OR email LIKE ?) ${req.query.includeInactive ? '' : 'AND active = 1'}
     ORDER BY display_name LIMIT ?`
  ).all(q, q, req.user.is_guest ? 100000 : Math.min(Number(req.query.maxResults) || 50, 1000))
    .filter(peopleVisibleTo(req.user)).slice(0, Math.min(Number(req.query.maxResults) || 50, 1000));
  // admins also see each person's user type (null: the default)
  res.json(rows.map((u) => (req.user.role === 'admin'
    ? { ...serializeUser(u), userTypeId: u.user_type_id == null ? null : String(u.user_type_id), signIn: identitiesOf(u.id), hasPassword: !!u.password_hash, provisioned: !!u.scim_external_id }
    : serializeUser(u))));
});

api.post('/user', requireAdmin, (req, res) => {
  const { emailAddress, displayName, password, role = 'member' } = req.body ?? {};
  const userTypeId = parseUserTypeId(req.body?.userTypeId) ?? null;
  if (!emailAddress || !displayName || !password) throw new HttpError(400, 'emailAddress, displayName and password are required.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(emailAddress)) throw new HttpError(400, 'A user with that email already exists.');
  const info = db.prepare('INSERT INTO users (email, display_name, password_hash, role, avatar_color, user_type_id) VALUES (?,?,?,?,?,?)')
    .run(emailAddress, displayName, hashPassword(password), role === 'admin' ? 'admin' : 'member', pickColor(emailAddress), userTypeId);
  res.status(201).json(serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid)));
});

api.put('/user/:id', (req, res) => {
  const id = Number(req.params.id);
  const isSelf = id === req.user.id;
  if (!isSelf && req.user.role !== 'admin') throw new HttpError(403, 'You can only edit your own profile.');
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) throw new HttpError(404, 'User not found.');
  const b = req.body ?? {};
  if (b.displayName) db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(b.displayName, id);
  if (b.password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.password), id);
  if (isSelf && b.emailNotifications !== undefined) db.prepare('UPDATE users SET email_notifications = ? WHERE id = ?').run(b.emailNotifications ? 1 : 0, id);
  if (isSelf && b.language !== undefined) {
    if (!LANGUAGES.includes(b.language)) throw new HttpError(400, `Language must be one of ${LANGUAGES.join(', ')}.`, { language: 'Choose English or Español.' });
    db.prepare('UPDATE users SET language = ? WHERE id = ?').run(b.language, id);
  }
  if (isSelf && b.theme !== undefined) {
    if (!THEMES.includes(b.theme)) throw new HttpError(400, `Theme must be one of ${THEMES.join(', ')}.`);
    db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(b.theme, id);
  }
  if (isSelf && b.emailDigest !== undefined) db.prepare('UPDATE users SET email_digest = ? WHERE id = ?').run(b.emailDigest ? 1 : 0, id);
  if (req.user.role === 'admin' && !isSelf) {
    if (b.emailAddress && b.emailAddress !== u.email) {
      if (!/^[^\s@]+@[^\s@]+$/.test(b.emailAddress)) throw new HttpError(400, 'Enter a valid email address.');
      if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(b.emailAddress, id)) throw new HttpError(400, 'A user with that email already exists.');
      db.prepare('UPDATE users SET email = ? WHERE id = ?').run(b.emailAddress, id);
    }
    if (b.role) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(b.role === 'admin' ? 'admin' : 'member', id);
    const userTypeId = parseUserTypeId(b.userTypeId);
    if (userTypeId !== undefined) db.prepare('UPDATE users SET user_type_id = ? WHERE id = ?').run(userTypeId, id);
    if (b.active !== undefined) {
      db.prepare('UPDATE users SET active = ? WHERE id = ?').run(b.active ? 1 : 0, id);
      if (!b.active) { db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); signOutOfTools(id); }
    }
  }
  res.json(serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
});

// ---------------- Metadata ----------------
api.get('/status', (_req, res) => res.json(db.prepare('SELECT * FROM statuses ORDER BY position').all().map(serializeStatus)));
api.get('/priority', (_req, res) => res.json(PRIORITIES.map((name, i) => ({ id: String(i + 1), name }))));
api.get('/issuetype', (_req, res) => res.json(ISSUE_TYPES.map((name, i) => ({ id: String(i + 1), name, subtask: name === 'Subtask', hierarchyLevel: name === 'Epic' ? 1 : name === 'Subtask' ? -1 : 0 }))));
// All labels in use. With ?project=KEY, that project's labels come first (most used first), then the rest.
api.get('/label', (req, res) => {
  const projectId = req.query.project ? getProject(String(req.query.project)).id : null;
  const seen = issueSeenSql(req.user, 'issues');
  const rows = db.prepare(`SELECT j.value AS v, SUM(issues.project_id = ?) AS here, COUNT(*) AS n
    FROM issues, json_each(issues.labels) j WHERE ${seen.sql} GROUP BY j.value
    ORDER BY here > 0 DESC, here DESC, v COLLATE NOCASE`).all(projectId ?? -1, ...seen.params);
  const values = rows.map((r) => r.v);
  res.json({ maxResults: values.length, startAt: 0, total: values.length, isLast: true, values,
    ...(projectId != null && { inProject: rows.filter((r) => r.here > 0).length }) });
});

api.post('/status', requireAdmin, (req, res) => {
  const { name, statusCategory } = req.body ?? {};
  if (!name || !['todo', 'inprogress', 'done'].includes(statusCategory)) throw new HttpError(400, 'name and statusCategory (todo|inprogress|done) are required.');
  const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM statuses').get().p;
  const info = db.prepare('INSERT INTO statuses (name, category, position) VALUES (?,?,?)').run(name, statusCategory, pos);
  res.status(201).json(serializeStatus(db.prepare('SELECT * FROM statuses WHERE id = ?').get(info.lastInsertRowid)));
});

// ---------------- Projects ----------------
function serializeProject(p) {
  const counts = db.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN s.category != 'done' THEN 1 ELSE 0 END) AS open
     FROM issues i JOIN statuses s ON s.id = i.status_id WHERE i.project_id = ?`
  ).get(p.id);
  return {
    id: String(p.id), key: p.key, name: p.name, description: p.description, projectTypeKey: p.type,
    lead: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(p.lead_id)),
    issueCount: counts.total, openIssueCount: counts.open ?? 0, created: p.created_at,
    access: p.access ?? 'open', // open | limited | private (permissions.js)
    ...(currentViewer() && { myPermissions: permissionsIn(currentViewer(), p) }),
  };
}
const getProject = (key) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? OR id = ?').get(key, Number(key) || -1);
  if (!p) throw new HttpError(404, `No project could be found with key '${key}'.`);
  return p;
};

api.get('/project', (req, res) => res.json(db.prepare('SELECT * FROM projects ORDER BY name').all().filter((p) => can(req.user, p, 'browse')).map(serializeProject)));
api.get('/project/:key', (req, res) => res.json(serializeProject(getProject(req.params.key))));

api.post('/project', (req, res) => {
  const { key, name, description = '', projectTypeKey = 'scrum', leadAccountId, access = 'open' } = req.body ?? {};
  if (!ACCESS_LEVELS.includes(access)) throw new HttpError(400, 'access must be open, limited or private.');
  if (!key || !/^[A-Z][A-Z0-9]{1,9}$/.test(key)) throw new HttpError(400, 'Project key must be 2–10 uppercase letters/digits, starting with a letter.');
  if (!name) throw new HttpError(400, 'Project name is required.');
  if (db.prepare('SELECT 1 FROM projects WHERE key = ?').get(key)) throw new HttpError(400, `A project with key '${key}' already exists.`);
  const info = db.prepare('INSERT INTO projects (key, name, description, type, lead_id, access) VALUES (?,?,?,?,?,?)')
    .run(key, name, description, projectTypeKey === 'kanban' ? 'kanban' : 'scrum', Number(leadAccountId) || req.user.id, access);
  const pid = Number(info.lastInsertRowid);
  // whoever creates a project runs it, even when they make someone else its lead
  if ((Number(leadAccountId) || req.user.id) !== req.user.id && req.user.role !== 'admin') db.prepare("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'admin')").run(pid, req.user.id);
  if (projectTypeKey !== 'kanban') db.prepare('INSERT INTO sprints (project_id, name) VALUES (?, ?)').run(pid, `${key} Sprint 1`);
  res.status(201).json(serializeProject(db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)));
});

api.put('/project/:key', (req, res) => {
  const p = getProject(req.params.key);
  assertProject(req.user, p, 'admin');
  const b = req.body ?? {};
  db.prepare('UPDATE projects SET name = ?, description = ?, lead_id = ?, type = ? WHERE id = ?').run(
    b.name ?? p.name, b.description ?? p.description,
    b.leadAccountId !== undefined ? (Number(b.leadAccountId) || null) : p.lead_id,
    ['scrum', 'kanban'].includes(b.projectTypeKey) ? b.projectTypeKey : p.type, p.id,
  );
  res.json(serializeProject(db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id)));
});

api.delete('/project/:key', requireAdmin, (req, res) => {
  const p = getProject(req.params.key);
  const files = db.prepare('SELECT a.storage FROM attachments a JOIN issues i ON i.id = a.issue_id WHERE i.project_id = ?').all(p.id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
  db.prepare("DELETE FROM stars WHERE kind = 'project' AND ref = ?").run(p.id);
  db.prepare("DELETE FROM stars WHERE kind = 'dashboard' AND ref NOT IN (SELECT id FROM dashboards)").run();
  removeStoredFiles(files.map((f) => f.storage));
  res.status(204).end();
});

// ---------------- Issues ----------------
api.post('/issue', (req, res) => {
  const row = createIssue(req.body?.fields ?? req.body ?? {}, req.user.id);
  res.status(201).json({ id: String(row.id), key: row.key, self: `/rest/api/2/issue/${row.key}` });
});

api.get('/issue/:key', (req, res) => {
  const row = getIssueRow(req.params.key);
  const issue = serializeIssue(row);
  issue.fields.subtasks = serializeIssues(db.prepare("SELECT * FROM issues WHERE parent_id = ? AND type = 'Subtask' ORDER BY rank").all(row.id));
  if (row.type === 'Epic') issue.fields.children = serializeIssues(db.prepare("SELECT * FROM issues WHERE parent_id = ? AND type != 'Subtask' ORDER BY rank").all(row.id));
  issue.fields.watchers = db.prepare('SELECT u.* FROM watchers w JOIN users u ON u.id = w.user_id WHERE w.issue_id = ?').all(row.id).map(serializeUser);
  issue.fields.commentCount = db.prepare('SELECT COUNT(*) AS n FROM comments WHERE issue_id = ?').get(row.id).n;
  res.json(issue);
});

api.put('/issue/:key', (req, res) => {
  const row = updateIssue(req.params.key, req.body?.fields ?? req.body ?? {}, req.user.id);
  res.json(serializeIssue(row));
});

api.delete('/issue/:key', (req, res) => {
  const row = getIssueRow(req.params.key);
  assertIssue(req.user, row, 'delete'); // project admins, or the reporter while they still work in it
  const snapshot = serializeIssue(row);
  const files = db.prepare("SELECT storage FROM attachments WHERE issue_id = ? OR issue_id IN (SELECT id FROM issues WHERE parent_id = ? AND type = 'Subtask')").all(row.id, row.id);
  tx(() => {
    const kids = db.prepare("SELECT COUNT(*) AS n FROM issues WHERE parent_id = ? AND type = 'Subtask'").get(row.id).n;
    if (kids && req.query.deleteSubtasks !== 'true') throw new HttpError(400, 'Issue has sub-tasks. Pass deleteSubtasks=true to delete them too.');
    db.prepare("DELETE FROM issues WHERE parent_id = ? AND type = 'Subtask'").run(row.id);
    db.prepare('DELETE FROM issues WHERE id = ?').run(row.id);
  });
  removeStoredFiles(files.map((f) => f.storage));
  bus.emit('issue_deleted', { issue: snapshot, actorId: req.user.id });
  res.status(204).end();
});

api.put('/issue/:key/assignee', (req, res) => {
  res.json(serializeIssue(updateIssue(req.params.key, { assignee: req.body?.accountId ?? null }, req.user.id)));
});

// The statuses a project's issues can be in, per issue type (all types share the project's workflow)
api.get('/project/:key/statuses', (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? OR id = ?').get(req.params.key, Number(req.params.key) || -1);
  if (!p || !can(req.user, p, 'browse')) throw new HttpError(404, `No project could be found with key '${req.params.key}'.`);
  res.json(['Epic', 'Story', 'Task', 'Bug', 'Subtask'].map((name) => ({ id: name, name, subtask: name === 'Subtask', statuses: projectStatuses(p.id, name).map(serializeStatus) })));
});

// Transitions: the moves the project's workflow allows from the issue's status (workflows.js), same shape as Jira
api.get('/issue/:key/transitions', (req, res) => {
  const row = getIssueRow(req.params.key);
  // only the moves this person may make, each with the form it asks for (fields to fill, a comment)
  res.json({ transitions: transitionsFor(row, req.user).map((t) => ({ id: String(t.id), name: t.name, to: serializeStatus(t.to), ...transitionForm(t, row.project_id) })) });
});
api.post('/issue/:key/transitions', (req, res) => {
  const t = req.body?.transition;
  if (!t?.id && !t?.name) throw new HttpError(400, 'transition.id is required.');
  const row = getIssueRow(req.params.key);
  // by id (the target status), or by the transition's name ("Start work"), or the status's name
  const byName = !t.id && transitionsFor(row, null).find((x) => x.name.toLowerCase() === String(t.name).toLowerCase());
  const comment = req.body.update?.comment?.map((c) => c.add?.body).filter(Boolean).join('\n\n') ?? req.body.comment;
  updateIssue(row.id, { status: t.id ?? byName?.id ?? t.name, ...(req.body.fields ?? {}), ...(comment ? { __comment: String(comment) } : {}) }, req.user.id);
  res.status(204).end();
});

// Watchers
api.post('/issue/:key/watchers', (req, res) => {
  const row = getIssueRow(req.params.key);
  db.prepare('INSERT OR IGNORE INTO watchers (issue_id, user_id) VALUES (?, ?)').run(row.id, Number(req.body?.accountId) || req.user.id);
  res.status(204).end();
});
api.delete('/issue/:key/watchers', (req, res) => {
  const row = getIssueRow(req.params.key);
  db.prepare('DELETE FROM watchers WHERE issue_id = ? AND user_id = ?').run(row.id, Number(req.query.accountId) || req.user.id);
  res.status(204).end();
});

// Comments
api.get('/issue/:key/comment', (req, res) => {
  const row = getIssueRow(req.params.key);
  const comments = db.prepare('SELECT * FROM comments WHERE issue_id = ? ORDER BY created_at').all(row.id).map(serializeComment);
  res.json({ comments, total: comments.length, startAt: 0, maxResults: comments.length });
});
api.post('/issue/:key/comment', (req, res) => {
  res.status(201).json(serializeComment(addComment(getIssueRow(req.params.key), req.user.id, req.body?.body, { attachmentIds: req.body?.attachmentIds })));
});
const getOwnComment = (req) => {
  const c = db.prepare('SELECT * FROM comments WHERE id = ? AND issue_id = ?').get(Number(req.params.id), getIssueRow(req.params.key).id);
  if (!c) throw new HttpError(404, 'Comment not found.');
  const project = db.prepare('SELECT * FROM projects WHERE id = (SELECT project_id FROM issues WHERE id = ?)').get(c.issue_id);
  // the project's scheme decides: their own comments, or anyone's
  if (req.method === 'DELETE') assertOwnOrAll(req.user, project, c.author_id, 'deleteOwnComments', 'deleteAllComments', 'comments');
  else assertOwnOrAll(req.user, project, c.author_id, 'editOwnComments', 'editAllComments', 'comments');
  return c;
};
api.put('/issue/:key/comment/:id', (req, res) => {
  const c = getOwnComment(req);
  const body = String(req.body?.body ?? '').trim();
  const hasFiles = db.prepare('SELECT 1 FROM attachments WHERE comment_id = ?').get(c.id);
  if (!body && !hasFiles) throw new HttpError(400, 'Comment body is required.');
  db.prepare('UPDATE comments SET body = ?, updated_at = ? WHERE id = ?').run(body, now(), c.id);
  const comment = serializeComment(db.prepare('SELECT * FROM comments WHERE id = ?').get(c.id));
  bus.emit('comment_updated', { issueId: c.issue_id, actorId: req.user.id, comment });
  res.json(comment);
});
api.delete('/issue/:key/comment/:id', (req, res) => {
  const c = getOwnComment(req);
  db.prepare('DELETE FROM comments WHERE id = ?').run(c.id);
  bus.emit('comment_deleted', { issueId: c.issue_id, actorId: req.user.id, commentId: c.id });
  res.status(204).end();
});

// Changelog (History tab)
api.get('/issue/:key/changelog', (req, res) => {
  const row = getIssueRow(req.params.key);
  const values = db.prepare('SELECT * FROM changelog WHERE issue_id = ? ORDER BY created_at DESC, id DESC').all(row.id).map((c) => ({
    id: String(c.id), created: c.created_at,
    author: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(c.author_id)),
    items: [{ field: c.field, fromString: c.from_value, toString: c.to_value }],
  }));
  res.json({ values, total: values.length });
});

// ---------------- Search (JQL) ----------------
function runSearch(req, { jql, startAt = 0, maxResults = 50 }) {
  const q = compileJql(jql, { currentUserId: req.user.id });
  const lim = Math.min(Math.max(Number(maxResults) || 50, 0), 1000);
  const off = Math.max(Number(startAt) || 0, 0);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM issues i WHERE ${q.where}`).get(...q.params).n;
  const rows = db.prepare(`SELECT i.* FROM issues i WHERE ${q.where} ORDER BY ${q.orderBy} LIMIT ? OFFSET ?`).all(...q.params, lim, off);
  return { startAt: off, maxResults: lim, total, issues: serializeIssues(rows) };
}
api.get('/search', (req, res) => res.json(runSearch(req, req.query)));
api.post('/search', (req, res) => res.json(runSearch(req, req.body ?? {})));

// Saved filters live in filters.js
