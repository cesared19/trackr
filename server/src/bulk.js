// Bulk changes: one request changes many issues, each as if it had been changed on its own.
//
// POST /rest/trackr/1.0/bulk { issues: [keys], action, ... } with action:
// - edit: { fields } — assignee, priority, labels (or labelsAdd / labelsRemove), sprint, fixVersions (or
//   fixVersionsAdd), components, due and start dates, parent, severity, story points, flag, security level;
// - transition: { status } — the status to move to, by name or id; each issue's own workflow decides;
// - move: { project } — to another project: new key (the old one keeps working), a status of the new workflow,
//   and what belongs to the old project (sprint, components, versions, security level, its fields) left behind;
// - delete (sub-tasks go with their issue), watch, unwatch.
// Any of them can add { comment }. { notify: false } sends no notification emails (webhooks still go).
// Each issue is checked and changed in its own transaction with the usual permissions and workflow rules, so one
// that can't be changed doesn't hold back the rest: the answer lists what happened to each.
import { Router } from 'express';
import { db, tx, now, HttpError, bus, afterCommit } from './db.js';
import { authenticate } from './auth.js';
import { assertIssue, assertProject, editNeeds, can } from './permissions.js';
import { addComment, getIssueRow, serializeIssue, updateIssue } from './issues.js';
import { projectStatuses, initialStatus } from './workflows.js';
import { defaultLevel } from './securityLevels.js';
import { removeStoredFiles } from './routes/attachments.js';
import { muteEmails } from './viewer.js';

export const BULK_LIMIT = 1000;
const EDITABLE = new Set(['assignee', 'priority', 'labels', 'labelsAdd', 'labelsRemove', 'sprint', 'fixVersions', 'fixVersionsAdd', 'versions',
  'components', 'duedate', 'startDate', 'parent', 'severity', 'storyPoints', 'flagged', 'security', 'environment']);

/** Moves an issue (and its sub-tasks) to another project; returns the moved row. */
export function moveIssue(row, target, actorId) {
  if (row.project_id === target.id) return row;
  const from = db.prepare('SELECT * FROM projects WHERE id = ?').get(row.project_id);
  const ts = now();
  const moveOne = (r, parentId) => {
    const number = (db.prepare('SELECT MAX(number) AS n FROM issues WHERE project_id = ?').get(target.id).n ?? 0) + 1;
    const key = `${target.key}-${number}`;
    // a status of the new project's workflow: the same one if it has it, else one of the same kind, else its first
    const statuses = projectStatuses(target.id, r.type);
    const cur = db.prepare('SELECT * FROM statuses WHERE id = ?').get(r.status_id);
    const to = statuses.find((s) => s.id === cur.id) ?? statuses.find((s) => s.category === cur.category) ?? initialStatus(target.id, r.type);
    const done = to.category === 'done';
    // the parent stays only if it lives in the new project (an epic elsewhere, say); sub-tasks follow theirs
    const parent = parentId !== undefined ? parentId
      : r.parent_id && db.prepare('SELECT project_id FROM issues WHERE id = ?').get(r.parent_id)?.project_id === target.id ? r.parent_id : null;
    db.prepare(`UPDATE issues SET project_id = ?, number = ?, key = ?, status_id = ?, sprint_id = NULL, security_level_id = ?, custom = '{}', parent_id = ?,
      resolution = ?, resolved_at = ?, updated_at = ? WHERE id = ?`).run(target.id, number, key, to.id, defaultLevel(target.id)?.id ?? null, parent,
      done ? (r.resolution ?? 'Done') : null, done ? (r.resolved_at ?? ts) : null, ts, r.id);
    db.prepare('DELETE FROM issue_components WHERE issue_id = ?').run(r.id);
    db.prepare('DELETE FROM issue_versions WHERE issue_id = ?').run(r.id);
    db.prepare('INSERT OR REPLACE INTO issue_key_aliases (old_key, issue_id) VALUES (?, ?)').run(r.key, r.id);
    const log = [['project', from.name, target.name], ['Key', r.key, key]];
    if (to.id !== cur.id) log.push(['status', cur.name, to.name]);
    const ins = db.prepare('INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at) VALUES (?,?,?,?,?,?)');
    for (const [f, a, b] of log) ins.run(r.id, actorId, f, a, b, ts);
    afterCommit(() => bus.emit('issue_updated', { issueId: r.id, actorId, changes: log.map(([field, fromString, toString]) => ({ field, fromString, toString })) }));
    for (const s of db.prepare("SELECT * FROM issues WHERE parent_id = ? AND type = 'Subtask'").all(r.id)) moveOne(s, r.id);
  };
  moveOne(row, undefined);
  return db.prepare('SELECT * FROM issues WHERE id = ?').get(row.id);
}

/** Deletes an issue and its sub-tasks, as DELETE /issue/{key}?deleteSubtasks=true does. */
function deleteIssue(row, actorId) {
  const snapshot = serializeIssue(row);
  const files = db.prepare("SELECT storage FROM attachments WHERE issue_id = ? OR issue_id IN (SELECT id FROM issues WHERE parent_id = ? AND type = 'Subtask')").all(row.id, row.id);
  db.prepare("DELETE FROM issues WHERE parent_id = ? AND type = 'Subtask'").run(row.id);
  db.prepare('DELETE FROM issues WHERE id = ?').run(row.id);
  afterCommit(() => { removeStoredFiles(files.map((f) => f.storage)); bus.emit('issue_deleted', { issue: snapshot, actorId }); });
}

const list = (v) => (v == null ? [] : (Array.isArray(v) ? v : [v])).map((x) => (typeof x === 'object' ? (x.name ?? x.id) : x)).filter((x) => x != null && x !== '').map(String);

/** The fields to set on one issue, with "add" and "remove" worked out against what it has. */
function fieldsFor(row, given) {
  const fields = {};
  for (const [k, v] of Object.entries(given)) if (!['labelsAdd', 'labelsRemove', 'fixVersionsAdd'].includes(k)) fields[k] = v;
  if (given.labelsAdd || given.labelsRemove) {
    const have = new Set(fields.labels ?? JSON.parse(row.labels || '[]'));
    for (const l of list(given.labelsAdd)) have.add(l);
    for (const l of list(given.labelsRemove)) have.delete(l);
    fields.labels = [...have];
  }
  if (given.fixVersionsAdd) {
    const have = db.prepare("SELECT v.name FROM issue_versions iv JOIN versions v ON v.id = iv.version_id WHERE iv.issue_id = ? AND iv.kind = 'fix'").all(row.id).map((v) => v.name);
    fields.fixVersions = [...new Set([...have, ...list(given.fixVersionsAdd)])].map((name) => ({ name }));
  }
  return fields;
}

export function runBulk(user, body) {
  const action = String(body?.action ?? '');
  if (!['edit', 'transition', 'move', 'delete', 'watch', 'unwatch'].includes(action)) throw new HttpError(400, 'action must be edit, transition, move, delete, watch or unwatch.');
  const keys = [...new Set((Array.isArray(body.issues) ? body.issues : []).map((k) => String(k?.key ?? k).trim().toUpperCase()).filter(Boolean))];
  if (!keys.length) throw new HttpError(400, 'Choose at least one issue.', { issues: 'Choose at least one issue.' });
  if (keys.length > BULK_LIMIT) throw new HttpError(400, `At most ${BULK_LIMIT} issues at a time.`, { issues: `At most ${BULK_LIMIT} issues.` });
  const comment = String(body.comment ?? '').trim();
  let given = {};
  let target = null;
  if (action === 'edit') {
    given = body.fields && typeof body.fields === 'object' ? body.fields : {};
    const bad = Object.keys(given).filter((k) => !EDITABLE.has(k));
    if (bad.length) throw new HttpError(400, `These fields can't be changed in bulk: ${bad.join(', ')}.`);
    if (!Object.keys(given).length && !comment) throw new HttpError(400, 'Choose what to change.', { fields: 'Choose what to change.' });
  }
  if (action === 'transition' && (body.status == null || body.status === '')) throw new HttpError(400, 'Choose the status to move to.', { status: 'Choose a status.' });
  if (action === 'move') {
    target = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(body.project ?? ''));
    if (!target) throw new HttpError(400, 'Choose the project to move to.', { project: 'Choose a project.' });
    assertProject(user, target, 'createIssues');
  }
  const rows = keys.map((k) => { try { return getIssueRow(k); } catch { return { missing: k }; } });
  const chosen = new Set(rows.filter((r) => !r.missing).map((r) => r.id));
  const results = [];
  const run = () => {
    for (const row of rows) {
      if (row.missing) { results.push({ key: row.missing, ok: false, error: `Issue does not exist: ${row.missing}` }); continue; }
      const fresh = db.prepare('SELECT * FROM issues WHERE id = ?').get(row.id);
      if (!fresh) { results.push({ key: row.key, ok: true, skipped: 'Deleted with its parent.' }); continue; }
      // sub-tasks move and go with their parent
      if ((action === 'move' || action === 'delete') && fresh.type === 'Subtask' && chosen.has(fresh.parent_id)) {
        results.push({ key: row.key, ok: true, skipped: action === 'move' ? 'Moved with its parent.' : 'Deleted with its parent.' });
        continue;
      }
      try {
        assertIssue(user, fresh, 'browse');
        let after = fresh;
        tx(() => {
          if (action === 'edit') {
            const fields = fieldsFor(fresh, given);
            for (const k of editNeeds(Object.keys(fields))) assertIssue(user, fresh, k);
            if (Object.keys(fields).length) after = updateIssue(fresh.id, fields, user.id);
          } else if (action === 'transition') {
            assertIssue(user, fresh, 'transitionIssues');
            const st = db.prepare('SELECT * FROM statuses WHERE id = ? OR name = ? COLLATE NOCASE').get(Number(body.status) || -1, String(body.status));
            if (!st) throw new HttpError(400, `There is no status ${body.status}.`);
            if (st.id === fresh.status_id) { after = fresh; return; }
            after = updateIssue(fresh.id, { status: st.id, ...(body.fields && typeof body.fields === 'object' ? body.fields : {}), ...(comment ? { __comment: comment } : {}) }, user.id);
          } else if (action === 'move') {
            assertIssue(user, fresh, 'editIssues');
            after = moveIssue(fresh, target, user.id);
          } else if (action === 'delete') {
            assertIssue(user, fresh, 'delete');
            deleteIssue(fresh, user.id);
            after = null;
          } else if (action === 'watch') {
            db.prepare('INSERT OR IGNORE INTO watchers (issue_id, user_id) VALUES (?, ?)').run(fresh.id, user.id);
          } else {
            db.prepare('DELETE FROM watchers WHERE issue_id = ? AND user_id = ?').run(fresh.id, user.id);
          }
          if (comment && after && action !== 'transition') { assertIssue(user, after, 'addComments'); addComment(after, user.id, comment); }
        });
        results.push({ key: row.key, ok: true, ...(after && after.key !== row.key ? { newKey: after.key } : {}) });
      } catch (e) {
        if (!(e instanceof HttpError)) console.error('[bulk]', e);
        results.push({ key: row.key, ok: false, error: e instanceof HttpError ? (e.message || Object.values(e.fields ?? {}).join(' ')) : 'Something went wrong.' });
      }
    }
  };
  if (body.notify === false) muteEmails(run); else run();
  const changed = results.filter((r) => r.ok && !r.skipped).length;
  return { action, changed, failed: results.filter((r) => !r.ok).length, results };
}

export const bulkApi = Router();
bulkApi.post('/', authenticate, (req, res) => {
  res.json(runBulk(req.user, req.body ?? {}));
});
/** What bulk changes can offer for a set of issues: the projects to move to, statuses, sprints and versions. */
bulkApi.post('/options', authenticate, (req, res) => {
  const keys = (Array.isArray(req.body?.issues) ? req.body.issues : []).slice(0, BULK_LIMIT).map(String);
  const rows = keys.map((k) => { try { return getIssueRow(k); } catch { return null; } }).filter(Boolean);
  const projectIds = [...new Set(rows.map((r) => r.project_id))];
  const projects = projectIds.map((id) => db.prepare('SELECT * FROM projects WHERE id = ?').get(id)).filter((p) => can(req.user, p, 'browse'));
  const statuses = new Map();
  for (const p of projects) for (const t of [...new Set(rows.filter((r) => r.project_id === p.id).map((r) => r.type))]) for (const s of projectStatuses(p.id, t)) statuses.set(s.id, s);
  const one = projects.length === 1 ? projects[0] : null;
  res.json({
    projects: projects.map((p) => p.key),
    statuses: [...statuses.values()].map((s) => ({ id: String(s.id), name: s.name, category: s.category })),
    sprints: one ? db.prepare("SELECT id, name, state FROM sprints WHERE project_id = ? AND state != 'closed' ORDER BY id").all(one.id).map((s) => ({ id: String(s.id), name: s.name, state: s.state })) : [],
    versions: one ? db.prepare('SELECT id, name FROM versions WHERE project_id = ? AND released = 0 ORDER BY position, id').all(one.id).map((v) => ({ id: String(v.id), name: v.name })) : [],
    moveTo: db.prepare('SELECT * FROM projects ORDER BY name COLLATE NOCASE').all().filter((p) => can(req.user, p, 'createIssues')).map((p) => ({ key: p.key, name: p.name })),
    limit: BULK_LIMIT,
  });
});
