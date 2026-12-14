// Workflows: which statuses a project uses, in board order, and which moves between them are allowed.
//
// Statuses themselves are shared by every project (GET /rest/api/2/status); a project picks the ones it uses. A
// project that never changed its workflow uses all of them, and any status can move to any other (Trackr's behaviour
// before workflows, kept for every existing project). Once a project admin saves a workflow, the project has its own
// list of statuses and transitions: each transition goes from one status, or from any status, to another, with a
// name shown on the button ("Start work", "Send to review"). Moving an issue along a transition that isn't there is
// refused everywhere: the issue view, boards, and the v2, v3 and Agile APIs.
//
// A transition's id is the id of the status it leads to, as Trackr has always answered GET .../transitions, so tools
// that read the transitions and post one back keep working; from a given status there is one transition to each
// target at most.
import { Router } from 'express';
import { db, tx, HttpError, now } from './db.js';
import { assertProject } from './permissions.js';
import { authenticate } from './auth.js';
import { serializeStatus } from './issues.js';

db.exec(`
CREATE TABLE IF NOT EXISTS project_statuses (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status_id  INTEGER NOT NULL REFERENCES statuses(id),
  position   INTEGER NOT NULL,
  PRIMARY KEY (project_id, status_id)
);
CREATE TABLE IF NOT EXISTS workflow_transitions (
  id             INTEGER PRIMARY KEY,
  project_id     INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_status_id INTEGER REFERENCES statuses(id),       -- NULL: from any status
  to_status_id   INTEGER NOT NULL REFERENCES statuses(id),
  name           TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_wf_transition ON workflow_transitions(project_id, COALESCE(from_status_id, 0), to_status_id);
`);

// statuses made in a project's own workflow stay out of the default one, so they don't become columns everywhere
try { db.exec('ALTER TABLE statuses ADD COLUMN in_default INTEGER NOT NULL DEFAULT 1'); } catch { /* already there */ }

export const CATEGORIES = ['todo', 'inprogress', 'done'];
const CATEGORY_NAME = { todo: 'To Do', inprogress: 'In Progress', done: 'Done' };

const projectOf = (ref) => {
  const p = typeof ref === 'object' && ref ? ref : db.prepare('SELECT * FROM projects WHERE key = ? OR id = ?').get(String(ref ?? ''), Number(ref) || -1);
  if (!p) throw new HttpError(404, `No project could be found with key '${ref}'.`);
  return p;
};
const isCustom = (projectId) => !!db.prepare('SELECT 1 FROM project_statuses WHERE project_id = ? LIMIT 1').get(projectId);
const statusById = (id) => db.prepare('SELECT * FROM statuses WHERE id = ?').get(id);

/** The statuses a project uses, in board order. */
export function projectStatuses(projectId) {
  if (!isCustom(projectId)) { // the shared statuses, and any other its issues are already in (e.g. after a reset)
    return db.prepare(`SELECT * FROM statuses WHERE in_default = 1 OR id IN (SELECT status_id FROM issues WHERE project_id = ?)
      ORDER BY position`).all(projectId);
  }
  return db.prepare(`SELECT s.* FROM project_statuses ps JOIN statuses s ON s.id = ps.status_id
    WHERE ps.project_id = ? ORDER BY ps.position`).all(projectId);
}

/** Where new issues start: the project's first status. */
export const initialStatus = (projectId) => projectStatuses(projectId)[0];

/** The moves open to an issue in `fromStatusId`: [{ id (= the target status id), name, to }]. */
export function transitionsFrom(projectId, fromStatusId) {
  if (!isCustom(projectId)) {
    return projectStatuses(projectId).filter((s) => s.id !== fromStatusId).map((s) => ({ id: s.id, name: s.name, to: s }));
  }
  const order = new Map(projectStatuses(projectId).map((s, i) => [s.id, i]));
  // a transition from this very status beats one "from any status" to the same place
  const rows = db.prepare(`SELECT * FROM workflow_transitions WHERE project_id = ? AND (from_status_id = ? OR from_status_id IS NULL)
    AND to_status_id != ? ORDER BY from_status_id IS NULL`).all(projectId, fromStatusId, fromStatusId);
  const byTarget = new Map();
  for (const t of rows) if (!byTarget.has(t.to_status_id) && order.has(t.to_status_id)) byTarget.set(t.to_status_id, t);
  return [...byTarget.values()].sort((a, b) => order.get(a.to_status_id) - order.get(b.to_status_id))
    .map((t) => ({ id: t.to_status_id, name: t.name, to: statusById(t.to_status_id) }));
}

/** Refuses a move the project's workflow doesn't have. */
export function assertTransition(projectId, fromStatusId, toStatus) {
  if (fromStatusId === toStatus.id) return;
  if (transitionsFrom(projectId, fromStatusId).some((t) => t.id === toStatus.id)) return;
  const from = statusById(fromStatusId)?.name ?? 'its status';
  const key = db.prepare('SELECT key FROM projects WHERE id = ?').get(projectId)?.key;
  if (!projectStatuses(projectId).some((s) => s.id === toStatus.id)) {
    throw new HttpError(400, `${toStatus.name} isn't a status in ${key}'s workflow.`, { status: 'Not in this workflow' });
  }
  throw new HttpError(400, `${key}'s workflow has no transition from ${from} to ${toStatus.name}.`, { status: 'Transition not allowed' });
}

/** A status that new issues may start in: the given one if the workflow has it, else the initial one. */
export function assertStartStatus(projectId, status) {
  if (!projectStatuses(projectId).some((s) => s.id === status.id)) {
    const key = db.prepare('SELECT key FROM projects WHERE id = ?').get(projectId)?.key;
    throw new HttpError(400, `${status.name} isn't a status in ${key}'s workflow.`, { status: 'Not in this workflow' });
  }
}

export const serializeWfStatus = (s) => ({ ...serializeStatus(s), category: s.category, categoryName: CATEGORY_NAME[s.category], shared: !!s.in_default });

/** The whole workflow, for the editor and the board. */
export function workflowOf(ref) {
  const p = projectOf(ref);
  const custom = isCustom(p.id);
  const statuses = projectStatuses(p.id);
  const transitions = custom
    ? db.prepare('SELECT * FROM workflow_transitions WHERE project_id = ? ORDER BY from_status_id IS NOT NULL, id').all(p.id)
      .map((t) => ({ from: t.from_status_id == null ? null : String(t.from_status_id), to: String(t.to_status_id), name: t.name }))
    : statuses.map((s) => ({ from: null, to: String(s.id), name: s.name }));
  const counts = Object.fromEntries(db.prepare('SELECT status_id, COUNT(*) n FROM issues WHERE project_id = ? GROUP BY status_id').all(p.id).map((r) => [String(r.status_id), r.n]));
  return {
    project: { key: p.key, name: p.name },
    custom,
    statuses: statuses.map((s) => ({ ...serializeWfStatus(s), issueCount: counts[String(s.id)] ?? 0 })),
    transitions,
    allStatuses: db.prepare('SELECT * FROM statuses ORDER BY position').all().map(serializeWfStatus),
  };
}

/** A status by id, or by name (made, shared by every project, if it doesn't exist yet). */
function statusFor(entry) {
  if (entry.id) {
    const s = statusById(Number(entry.id));
    if (!s) throw new HttpError(400, '', { statuses: `Status ${entry.id} doesn't exist.` });
    return s;
  }
  const name = String(entry.name ?? '').trim().slice(0, 60);
  if (!name) throw new HttpError(400, '', { statuses: 'Every status needs a name.' });
  const found = db.prepare('SELECT * FROM statuses WHERE name = ?').get(name);
  if (found) return found;
  const category = CATEGORIES.includes(entry.category) ? entry.category : 'inprogress';
  const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM statuses').get().p;
  return statusById(Number(db.prepare('INSERT INTO statuses (name, category, position, in_default) VALUES (?, ?, ?, 0)').run(name, category, pos).lastInsertRowid));
}

/**
 * Saves a project's workflow: { statuses: [{ id } | { name, category }], transitions: [{ from: id|null, to: id, name }],
 * moves: { <removed status id>: <status id> } }. Issues in a status the workflow drops must be moved: without a move
 * for each, the answer is 409 with the statuses that need one.
 */
export function saveWorkflow(ref, body, user) {
  const p = projectOf(ref);
  assertProject(user, p, 'admin');
  return tx(() => {
    const list = Array.isArray(body?.statuses) ? body.statuses : [];
    if (!list.length) throw new HttpError(400, '', { statuses: 'A workflow needs at least one status.' });
    const statuses = [];
    for (const e of list) {
      const s = statusFor(e);
      // the category of a status made for workflows can change while only this project uses it; shared ones keep theirs
      const othersUse = db.prepare('SELECT 1 FROM project_statuses WHERE status_id = ? AND project_id != ? LIMIT 1').get(s.id, p.id)
        || db.prepare('SELECT 1 FROM issues WHERE status_id = ? AND project_id != ? LIMIT 1').get(s.id, p.id);
      if (e.category && CATEGORIES.includes(e.category) && e.category !== s.category && e.id && !s.in_default && !othersUse) {
        db.prepare('UPDATE statuses SET category = ? WHERE id = ?').run(e.category, s.id);
        s.category = e.category;
      }
      if (!statuses.some((x) => x.id === s.id)) statuses.push(s);
    }
    const ids = new Set(statuses.map((s) => s.id));
    const ref2 = (v, what) => {
      if (v == null || v === '' || v === 'any') return null;
      // a status by id, or by the name of one in this workflow (for statuses made in the same save)
      const s = statuses.find((x) => String(x.id) === String(v) || x.name.toLowerCase() === String(v).toLowerCase());
      if (!s) throw new HttpError(400, '', { transitions: `A transition ${what} a status that isn't in the workflow (${v}).` });
      return s.id;
    };
    const transitions = [];
    for (const t of Array.isArray(body?.transitions) ? body.transitions : []) {
      const from = ref2(t.from, 'starts from');
      const to = ref2(t.to, 'leads to');
      if (to == null) throw new HttpError(400, '', { transitions: 'Every transition leads to a status.' });
      if (from === to) continue;
      if (transitions.some((x) => x.from === from && x.to === to)) continue;
      const name = String(t.name ?? '').trim().slice(0, 60) || statuses.find((s) => s.id === to).name;
      transitions.push({ from, to, name });
    }
    if (!transitions.length && statuses.length > 1) throw new HttpError(400, '', { transitions: 'Add at least one transition, or issues could never move.' });

    // issues in statuses that are going away
    const stranded = db.prepare('SELECT status_id, COUNT(*) n FROM issues WHERE project_id = ? GROUP BY status_id').all(p.id).filter((r) => !ids.has(r.status_id));
    const moves = body?.moves ?? {};
    const missing = stranded.filter((r) => !ids.has(Number(moves[r.status_id])));
    if (missing.length) {
      const e = new HttpError(409, `Some issues are in statuses this workflow drops. Choose where they go.`);
      e.errors = { moves: JSON.stringify(missing.map((r) => ({ id: String(r.status_id), name: statusById(r.status_id).name, issueCount: r.n }))) };
      throw e;
    }
    for (const r of stranded) moveIssues(p.id, r.status_id, statusById(Number(moves[r.status_id])), user);

    db.prepare('DELETE FROM project_statuses WHERE project_id = ?').run(p.id);
    db.prepare('DELETE FROM workflow_transitions WHERE project_id = ?').run(p.id);
    const insS = db.prepare('INSERT INTO project_statuses (project_id, status_id, position) VALUES (?, ?, ?)');
    statuses.forEach((s, i) => insS.run(p.id, s.id, i));
    const insT = db.prepare('INSERT INTO workflow_transitions (project_id, from_status_id, to_status_id, name) VALUES (?, ?, ?, ?)');
    for (const t of transitions) insT.run(p.id, t.from, t.to, t.name);
    return workflowOf(p);
  });
}

/** Back to the default: every status, any to any. */
export function resetWorkflow(ref, user) {
  const p = projectOf(ref);
  assertProject(user, p, 'admin');
  tx(() => {
    db.prepare('DELETE FROM project_statuses WHERE project_id = ?').run(p.id);
    db.prepare('DELETE FROM workflow_transitions WHERE project_id = ?').run(p.id);
  });
  return workflowOf(p);
}

/** Moves every issue of a project from one status to another, with a history entry on each. */
function moveIssues(projectId, fromId, to, user) {
  const from = statusById(fromId);
  const done = to.category === 'done';
  const ts = now();
  for (const i of db.prepare('SELECT id, resolution, resolved_at FROM issues WHERE project_id = ? AND status_id = ?').all(projectId, fromId)) {
    db.prepare('UPDATE issues SET status_id = ?, resolution = ?, resolved_at = ?, updated_at = ? WHERE id = ?')
      .run(to.id, done ? (i.resolution ?? 'Done') : null, done ? (i.resolved_at ?? ts) : null, ts, i.id);
    db.prepare(`INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at, from_id, to_id)
      VALUES (?, ?, 'status', ?, ?, ?, ?, ?)`).run(i.id, user.id, from.name, to.name, ts, String(from.id), String(to.id));
  }
}

/**
 * After an import: statuses the imported issues use, that a project's own workflow doesn't have, join it (at the end,
 * reachable from any status), so no issue is left off the board.
 */
export function adoptIssueStatuses(projectId) {
  if (!isCustom(projectId)) return;
  const have = new Set(projectStatuses(projectId).map((s) => s.id));
  let pos = have.size;
  for (const r of db.prepare('SELECT DISTINCT status_id FROM issues WHERE project_id = ?').all(projectId)) {
    if (have.has(r.status_id)) continue;
    db.prepare('INSERT INTO project_statuses (project_id, status_id, position) VALUES (?, ?, ?)').run(projectId, r.status_id, pos++);
    db.prepare('INSERT OR IGNORE INTO workflow_transitions (project_id, from_status_id, to_status_id, name) VALUES (?, NULL, ?, ?)')
      .run(projectId, r.status_id, statusById(r.status_id).name);
    have.add(r.status_id);
  }
}

// ---------- REST: /rest/trackr/1.0/project/:key/workflow ----------
export const workflowApi = Router();
workflowApi.use('/project', authenticate);
workflowApi.get('/project/:key/workflow', (req, res) => {
  const p = projectOf(req.params.key);
  assertProject(req.user, p, 'browse');
  res.json(workflowOf(p));
});
workflowApi.put('/project/:key/workflow', (req, res) => res.json(saveWorkflow(req.params.key, req.body ?? {}, req.user)));
workflowApi.delete('/project/:key/workflow', (req, res) => res.json(resetWorkflow(req.params.key, req.user)));
