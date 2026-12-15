// Workflows: which statuses issues use, in board order, which moves between them are allowed, and the rules on each.
//
// Statuses themselves are shared by every project (GET /rest/api/2/status); a workflow picks the ones it uses. A
// project that never changed its workflow uses all of them, and any status can move to any other (Trackr's behaviour
// before workflows, kept for every existing project). Once a project admin saves a workflow, the project has its own
// statuses and transitions: each transition goes from one status, or from any status, to another, with a name shown on
// the button ("Start work", "Send to review"). An issue type can also have a workflow of its own (bugs through QA,
// stories straight to done); types without one use the project's.
//
// A transition can carry rules, as Jira's workflows do:
//   conditions  who may use it (its assignee, its reporter, people with at least a project role, members of groups;
//               any one of them is enough), and "only once all its sub-tasks are done". Transitions someone can't use
//               aren't offered to them.
//   validators  fields that must have a value once the issue has moved (Resolution, Fix versions, a project field…),
//               and whether a comment is required.
//   screen      fields asked for while moving (the issue view and boards open a small form for them).
//   assign      afterwards, assign the issue to the person who moved it, to its reporter, or to nobody.
// Moving an issue along a transition that isn't there, or breaking its rules, is refused everywhere: the issue view,
// boards, and the v2, v3 and Agile APIs. Imports and background work aren't held back by conditions.
//
// A transition's id is the id of the status it leads to, as Trackr has always answered GET .../transitions, so tools
// that read the transitions and post one back keep working; from a given status there is one transition to each
// target at most.
import { Router } from 'express';
import { db, tx, HttpError, now } from './db.js';
import { assertProject, projectRole, USER_GROUPS } from './permissions.js';
import { authenticate } from './auth.js';
import { serializeStatus } from './issues.js';
import { FIELDS, ALWAYS_ON, projectCustomFields, customKey } from './fields.js';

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
`);
// Workflows per issue type ('' = the project's own): the statuses table is rebuilt once with the type in its key
if (!db.prepare("SELECT 1 FROM pragma_table_info('project_statuses') WHERE name = 'issue_type'").get()) {
  db.exec(`
    CREATE TABLE project_statuses_new (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      issue_type TEXT NOT NULL DEFAULT '',
      status_id  INTEGER NOT NULL REFERENCES statuses(id),
      position   INTEGER NOT NULL,
      PRIMARY KEY (project_id, issue_type, status_id)
    );
    INSERT INTO project_statuses_new (project_id, issue_type, status_id, position) SELECT project_id, '', status_id, position FROM project_statuses;
    DROP TABLE project_statuses;
    ALTER TABLE project_statuses_new RENAME TO project_statuses;
  `);
}
if (!db.prepare("SELECT 1 FROM pragma_table_info('workflow_transitions') WHERE name = 'issue_type'").get()) {
  db.exec(`
    ALTER TABLE workflow_transitions ADD COLUMN issue_type TEXT NOT NULL DEFAULT '';
    ALTER TABLE workflow_transitions ADD COLUMN rules TEXT NOT NULL DEFAULT '{}';
    DROP INDEX IF EXISTS idx_wf_transition;
  `);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_wf_transition_type ON workflow_transitions(project_id, issue_type, COALESCE(from_status_id, 0), to_status_id)');

// statuses made in a project's own workflow stay out of the default one, so they don't become columns everywhere
try { db.exec('ALTER TABLE statuses ADD COLUMN in_default INTEGER NOT NULL DEFAULT 1'); } catch { /* already there */ }

export const CATEGORIES = ['todo', 'inprogress', 'done'];
const CATEGORY_NAME = { todo: 'To Do', inprogress: 'In Progress', done: 'Done' };
export const ISSUE_TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
const RANK = { viewer: 1, member: 2, admin: 3 };
const ASSIGN = ['', 'me', 'reporter', 'none'];

const projectOf = (ref) => {
  const p = typeof ref === 'object' && ref ? ref : db.prepare('SELECT * FROM projects WHERE key = ? OR id = ?').get(String(ref ?? ''), Number(ref) || -1);
  if (!p) throw new HttpError(404, `No project could be found with key '${ref}'.`);
  return p;
};
const statusById = (id) => db.prepare('SELECT * FROM statuses WHERE id = ?').get(id);
const hasRows = (projectId, type) => !!db.prepare('SELECT 1 FROM project_statuses WHERE project_id = ? AND issue_type = ? LIMIT 1').get(projectId, type);
/** Which workflow an issue type follows: its own (the type), the project's (''), or the default (null). */
export function scopeFor(projectId, type) {
  if (type && hasRows(projectId, type)) return type;
  return hasRows(projectId, '') ? '' : null;
}
const typesWithOwn = (projectId) => db.prepare("SELECT DISTINCT issue_type FROM project_statuses WHERE project_id = ? AND issue_type != ''").all(projectId).map((r) => r.issue_type);

const defaultStatuses = (projectId) => db.prepare(`SELECT * FROM statuses WHERE in_default = 1 OR id IN (SELECT status_id FROM issues WHERE project_id = ?)
  ORDER BY position`).all(projectId);
const scopeStatuses = (projectId, scope) => (scope == null ? defaultStatuses(projectId)
  : db.prepare(`SELECT s.* FROM project_statuses ps JOIN statuses s ON s.id = ps.status_id
    WHERE ps.project_id = ? AND ps.issue_type = ? ORDER BY ps.position`).all(projectId, scope));

/**
 * The statuses issues of a type use, in board order. Without a type: every status any of the project's workflows
 * uses, the project's own first (a board's columns).
 */
export function projectStatuses(projectId, type) {
  if (type) return scopeStatuses(projectId, scopeFor(projectId, type));
  const out = scopeStatuses(projectId, scopeFor(projectId, null));
  const seen = new Set(out.map((s) => s.id));
  for (const t of typesWithOwn(projectId)) for (const s of scopeStatuses(projectId, t)) if (!seen.has(s.id)) { seen.add(s.id); out.push(s); }
  return out;
}

/** Where new issues of a type start: the first status of their workflow. */
export const initialStatus = (projectId, type) => projectStatuses(projectId, type || 'Task')[0];

const parseRules = (raw) => { try { return cleanRules(JSON.parse(raw || '{}')); } catch { return cleanRules({}); } };
/** A transition's rules with every part present, unknown bits dropped. */
export function cleanRules(r = {}) {
  const c = r.conditions ?? {};
  const v = r.validators ?? {};
  const list = (x) => (Array.isArray(x) ? [...new Set(x.map(String).filter(Boolean))] : []);
  return {
    conditions: {
      assignee: !!c.assignee, reporter: !!c.reporter,
      role: RANK[c.role] ? c.role : null, // at least this project role
      groups: list(c.groups),
      subtasksDone: !!c.subtasksDone,
    },
    validators: { fields: list(v.fields), comment: !!v.comment },
    screen: list(r.screen),
    assign: ASSIGN.includes(r.assign) ? r.assign : '',
  };
}
const hasWho = (c) => c.assignee || c.reporter || c.role || c.groups.length;

/** All of a workflow's transitions from a status (rules not applied): [{ id, name, to, rules }]. */
function rawTransitionsFrom(projectId, type, fromStatusId) {
  const scope = scopeFor(projectId, type);
  const statuses = scopeStatuses(projectId, scope);
  if (scope == null) {
    return statuses.filter((s) => s.id !== fromStatusId).map((s) => ({ id: s.id, name: s.name, to: s, rules: cleanRules({}) }));
  }
  const order = new Map(statuses.map((s, i) => [s.id, i]));
  // a transition from this very status beats one "from any status" to the same place
  const rows = db.prepare(`SELECT * FROM workflow_transitions WHERE project_id = ? AND issue_type = ? AND (from_status_id = ? OR from_status_id IS NULL)
    AND to_status_id != ? ORDER BY from_status_id IS NULL`).all(projectId, scope, fromStatusId, fromStatusId);
  const byTarget = new Map();
  for (const t of rows) if (!byTarget.has(t.to_status_id) && order.has(t.to_status_id)) byTarget.set(t.to_status_id, t);
  return [...byTarget.values()].sort((a, b) => order.get(a.to_status_id) - order.get(b.to_status_id))
    .map((t) => ({ id: t.to_status_id, name: t.name, to: statusById(t.to_status_id), rules: parseRules(t.rules) }));
}

/** Why someone may not use a transition on an issue, or null when they may. */
export function blockedBy(t, issue, user) {
  const c = t.rules.conditions;
  if (user && user.kind !== 'app' && hasWho(c)) {
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(issue.project_id);
    const role = projectRole(user, project);
    const groups = c.groups.length ? new Set(db.prepare(USER_GROUPS).all(user.id).map((g) => String(g.id))) : new Set();
    const ok = (c.assignee && issue.assignee_id === user.id) || (c.reporter && issue.reporter_id === user.id)
      || (c.role && (RANK[role] ?? 0) >= RANK[c.role]) || c.groups.some((g) => groups.has(g));
    if (!ok) {
      const who = [c.assignee && 'its assignee', c.reporter && 'its reporter', c.role && `project ${c.role}s${c.role === 'admin' ? '' : ' and up'}`,
        c.groups.length && 'members of the chosen groups'].filter(Boolean).join(', ');
      return `Only ${who} can ${t.name}.`;
    }
  }
  if (c.subtasksDone) {
    const open = db.prepare(`SELECT COUNT(*) n FROM issues i JOIN statuses s ON s.id = i.status_id
      WHERE i.parent_id = ? AND i.type = 'Subtask' AND s.category != 'done'`).get(issue.id).n;
    if (open) return `${open} sub-task${open === 1 ? ' is' : 's are'} not done yet.`;
  }
  return null;
}

/**
 * The moves open to an issue: [{ id (= the target status id), name, to, rules }]. With `user`, only the ones whose
 * conditions they meet.
 */
export function transitionsFor(issue, user) {
  const all = rawTransitionsFrom(issue.project_id, issue.type, issue.status_id);
  return user ? all.filter((t) => !blockedBy(t, issue, user)) : all;
}
/** For code that only knows the project and the status (kept for callers that have no issue). */
export function transitionsFrom(projectId, fromStatusId, type) { return rawTransitionsFrom(projectId, type, fromStatusId); }

/**
 * Checks a move of `issue` to `toStatus` by `user` (null: imports and background work, which conditions don't hold
 * back) and returns the transition, whose validators and assignment the caller applies; null when the status doesn't
 * change.
 */
export function assertTransition(issue, toStatus, user) {
  if (issue.status_id === toStatus.id) return null;
  const t = rawTransitionsFrom(issue.project_id, issue.type, issue.status_id).find((x) => x.id === toStatus.id);
  const key = db.prepare('SELECT key FROM projects WHERE id = ?').get(issue.project_id)?.key;
  if (!t) {
    const from = statusById(issue.status_id)?.name ?? 'its status';
    if (!projectStatuses(issue.project_id, issue.type).some((s) => s.id === toStatus.id)) {
      throw new HttpError(400, `${toStatus.name} isn't a status in ${key}'s workflow for ${typeName(issue.type)}.`, { status: 'Not in this workflow' });
    }
    throw new HttpError(400, `${key}'s workflow has no transition from ${from} to ${toStatus.name}.`, { status: 'Transition not allowed' });
  }
  const why = blockedBy(t, issue, user);
  if (why) throw new HttpError(403, why, { status: why });
  return t;
}
const typeName = (t) => (t === 'Subtask' ? 'sub-tasks' : `${String(t).toLowerCase()}s`);

/** A status new issues of a type may start in. */
export function assertStartStatus(projectId, status, type) {
  if (!projectStatuses(projectId, type || 'Task').some((s) => s.id === status.id)) {
    const key = db.prepare('SELECT key FROM projects WHERE id = ?').get(projectId)?.key;
    throw new HttpError(400, `${status.name} isn't a status in ${key}'s workflow.`, { status: 'Not in this workflow' });
  }
}

// ---------------- the fields rules can name ----------------
/** Fields a transition can ask for or require: [{ id, name }]. */
export function ruleFields(projectId) {
  return [
    { id: 'resolution', name: 'Resolution' }, { id: 'assignee', name: 'Assignee' }, ...ALWAYS_ON.filter((f) => f.id !== 'assignee'),
    ...FIELDS.filter((f) => !['resolution', 'flagged', 'issuelinks', 'priority'].includes(f.id)).map((f) => ({ id: f.id, name: f.name })),
    ...projectCustomFields(projectId).filter((c) => c.enabled).map((c) => ({ id: customKey(c.id), name: c.name })),
  ];
}
/** A field's value on a stored issue, for validators. */
function valueOn(issue, id) {
  switch (id) {
    case 'assignee': return issue.assignee_id;
    case 'resolution': return issue.resolution;
    case 'description': return issue.description;
    case 'duedate': return issue.due_date;
    case 'startDate': return issue.start_date;
    case 'storyPoints': return issue.story_points;
    case 'labels': return JSON.parse(issue.labels || '[]');
    case 'environment': return issue.environment;
    case 'severity': return issue.severity;
    case 'timetracking': return issue.original_estimate;
    case 'components': return db.prepare('SELECT component_id FROM issue_components WHERE issue_id = ?').all(issue.id);
    case 'fixVersions': case 'versions':
      return db.prepare('SELECT version_id FROM issue_versions WHERE issue_id = ? AND kind = ?').all(issue.id, id === 'fixVersions' ? 'fix' : 'affects');
    default: {
      const m = id.match(/^customfield_(\d+)$/);
      if (!m) return 'n/a';
      const def = projectCustomFields(issue.project_id).find((c) => customKey(c.id) === id);
      return def ? JSON.parse(issue.custom || '{}')[def.id] : 'n/a';
    }
  }
}
const blank = (v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'string' && !v.trim());
/** After a move: the transition's required fields have values, and its comment was written if one is required. */
export function assertValidators(t, issueAfter, { comment } = {}) {
  if (!t) return;
  const names = new Map(ruleFields(issueAfter.project_id).map((f) => [f.id, f.name]));
  const missing = t.rules.validators.fields.filter((id) => blank(valueOn(issueAfter, id)));
  if (t.rules.validators.comment && blank(comment)) missing.push('comment');
  if (missing.length) {
    const list = missing.map((id) => (id === 'comment' ? 'a comment' : names.get(id) ?? id));
    throw new HttpError(400, `To ${t.name}, fill in ${list.join(', ')}.`, Object.fromEntries(missing.map((id) => [id, `${id === 'comment' ? 'A comment' : names.get(id) ?? id} is required to ${t.name}.`])));
  }
}
/** The assignee a transition sets afterwards, as a value for updateIssue's `assignee`, or undefined to leave it. */
export function assignmentAfter(t, issue, user) {
  if (!t?.rules.assign) return undefined;
  if (t.rules.assign === 'none') return null;
  if (t.rules.assign === 'reporter') return issue.reporter_id ? String(issue.reporter_id) : null;
  return user ? String(user.id) : undefined;
}
/** What the issue view and API say about a transition's form: { hasScreen, fields: { id: { name, required } } }. */
export function transitionForm(t, projectId) {
  const names = new Map(ruleFields(projectId).map((f) => [f.id, f.name]));
  const ids = [...new Set([...t.rules.screen, ...t.rules.validators.fields])];
  const fields = Object.fromEntries(ids.map((id) => [id, { name: names.get(id) ?? id, required: t.rules.validators.fields.includes(id) }]));
  if (t.rules.validators.comment || t.rules.screen.includes('comment')) fields.comment = { name: 'Comment', required: t.rules.validators.comment };
  return { hasScreen: Object.keys(fields).length > 0, fields };
}

export const serializeWfStatus = (s) => ({ ...serializeStatus(s), category: s.category, categoryName: CATEGORY_NAME[s.category], shared: !!s.in_default });

/** A workflow, for the editor and the board: the project's own (no type) or an issue type's. */
export function workflowOf(ref, type = '') {
  const p = projectOf(ref);
  if (type && !ISSUE_TYPES.includes(type)) throw new HttpError(400, `Unknown issue type: ${type}`);
  // the workflow the editor shows: the type's own, else the project's, else the default
  const src = type && hasRows(p.id, type) ? type : hasRows(p.id, '') ? '' : null;
  const statuses = scopeStatuses(p.id, src);
  const transitions = src == null ? null
    : db.prepare('SELECT * FROM workflow_transitions WHERE project_id = ? AND issue_type = ? ORDER BY from_status_id IS NOT NULL, id').all(p.id, src);
  const counts = Object.fromEntries(db.prepare(`SELECT status_id, COUNT(*) n FROM issues WHERE project_id = ? ${type ? 'AND type = ?' : ''} GROUP BY status_id`)
    .all(...(type ? [p.id, type] : [p.id])).map((r) => [String(r.status_id), r.n]));
  const own = typesWithOwn(p.id);
  return {
    project: { key: p.key, name: p.name },
    issueType: type || null,
    // the project's own workflow: custom once saved; an issue type's: whether it has one of its own
    custom: type ? src === type : src === '',
    projectCustom: hasRows(p.id, ''),
    typesWithOwn: own,
    statuses: statuses.map((s) => ({ ...serializeWfStatus(s), issueCount: counts[String(s.id)] ?? 0 })),
    transitions: transitions
      ? transitions.map((t) => ({ from: t.from_status_id == null ? null : String(t.from_status_id), to: String(t.to_status_id), name: t.name, rules: parseRules(t.rules) }))
      : statuses.map((s) => ({ from: null, to: String(s.id), name: s.name, rules: cleanRules({}) })),
    allStatuses: db.prepare('SELECT * FROM statuses ORDER BY position').all().map(serializeWfStatus),
    fields: ruleFields(p.id),
    // for the board: every issue type's transitions, so a card can only go where its own workflow lets it
    ...(type ? {} : { byType: Object.fromEntries(ISSUE_TYPES.map((t) => [t, boardTransitions(p.id, t)])) }),
  };
}
const boardTransitions = (projectId, type) => {
  const scope = scopeFor(projectId, type);
  if (scope == null) return { statuses: scopeStatuses(projectId, null).map((s) => String(s.id)), transitions: scopeStatuses(projectId, null).map((s) => ({ from: null, to: String(s.id), form: false })) };
  return {
    statuses: scopeStatuses(projectId, scope).map((s) => String(s.id)),
    transitions: db.prepare('SELECT * FROM workflow_transitions WHERE project_id = ? AND issue_type = ?').all(projectId, scope).map((t) => {
      const rules = parseRules(t.rules);
      return { from: t.from_status_id == null ? null : String(t.from_status_id), to: String(t.to_status_id), form: transitionForm({ rules, name: t.name }, projectId).hasScreen };
    }),
  };
};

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

/** Rules as sent by the editor, checked against the project's fields and groups. */
function checkRules(raw, projectId) {
  const r = cleanRules(raw ?? {});
  const known = new Set([...ruleFields(projectId).map((f) => f.id), 'comment']);
  for (const id of [...r.validators.fields, ...r.screen]) if (!known.has(id)) throw new HttpError(400, '', { transitions: `Unknown field in a transition's rules: ${id}` });
  r.validators.fields = r.validators.fields.filter((id) => id !== 'comment');
  for (const g of r.conditions.groups) if (!db.prepare('SELECT 1 FROM groups WHERE id = ?').get(Number(g))) throw new HttpError(400, '', { transitions: 'A group in a transition\'s rules could not be found.' });
  return r;
}

/**
 * Saves a workflow: { issueType?: '' | 'Bug' …, statuses: [{ id } | { name, category }], transitions: [{ from, to, name,
 * rules }], moves: { <removed status id>: <status id> } }. Issues (of that type, or of every type using the project's
 * workflow) in a status the workflow drops must be moved: without a move for each, the answer is 409 with the
 * statuses that need one.
 */
export function saveWorkflow(ref, body, user) {
  const p = projectOf(ref);
  assertProject(user, p, 'admin');
  const type = body?.issueType || '';
  if (type && !ISSUE_TYPES.includes(type)) throw new HttpError(400, `Unknown issue type: ${type}`);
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
      transitions.push({ from, to, name, rules: checkRules(t.rules, p.id) });
    }
    if (!transitions.length && statuses.length > 1) throw new HttpError(400, '', { transitions: 'Add at least one transition, or issues could never move.' });

    // issues this workflow covers, in statuses that are going away
    const covered = type ? [type] : ISSUE_TYPES.filter((t) => !hasRows(p.id, t));
    const stranded = db.prepare(`SELECT status_id, COUNT(*) n FROM issues WHERE project_id = ? AND type IN (${covered.map(() => '?').join(',')}) GROUP BY status_id`)
      .all(p.id, ...covered).filter((r) => !ids.has(r.status_id));
    const moves = body?.moves ?? {};
    const missing = stranded.filter((r) => !ids.has(Number(moves[r.status_id])));
    if (missing.length) {
      const e = new HttpError(409, `Some issues are in statuses this workflow drops. Choose where they go.`);
      e.errors = { moves: JSON.stringify(missing.map((r) => ({ id: String(r.status_id), name: statusById(r.status_id).name, issueCount: r.n }))) };
      throw e;
    }
    for (const r of stranded) moveIssues(p.id, r.status_id, statusById(Number(moves[r.status_id])), user, covered);

    // a type's own workflow is saved beside the project's; the project's one is made at the same time if it had none
    if (type && !hasRows(p.id, '')) copyDefault(p.id);
    db.prepare('DELETE FROM project_statuses WHERE project_id = ? AND issue_type = ?').run(p.id, type);
    db.prepare('DELETE FROM workflow_transitions WHERE project_id = ? AND issue_type = ?').run(p.id, type);
    const insS = db.prepare('INSERT INTO project_statuses (project_id, issue_type, status_id, position) VALUES (?, ?, ?, ?)');
    statuses.forEach((s, i) => insS.run(p.id, type, s.id, i));
    const insT = db.prepare('INSERT INTO workflow_transitions (project_id, issue_type, from_status_id, to_status_id, name, rules) VALUES (?, ?, ?, ?, ?, ?)');
    for (const t of transitions) insT.run(p.id, type, t.from, t.to, t.name, JSON.stringify(t.rules));
    return workflowOf(p, type);
  });
}
/** The default workflow written down as the project's own (every status, any to any). */
function copyDefault(projectId) {
  const statuses = defaultStatuses(projectId);
  statuses.forEach((s, i) => db.prepare("INSERT INTO project_statuses (project_id, issue_type, status_id, position) VALUES (?, '', ?, ?)").run(projectId, s.id, i));
  for (const s of statuses) db.prepare("INSERT INTO workflow_transitions (project_id, issue_type, from_status_id, to_status_id, name) VALUES (?, '', NULL, ?, ?)").run(projectId, s.id, s.name);
}

/**
 * Back to the default. For an issue type: it follows the project's workflow again (its issues in statuses that
 * workflow lacks need `moves`). For the project: every status, any to any (types with their own keep them).
 */
export function resetWorkflow(ref, user, { issueType = '', moves = {} } = {}) {
  const p = projectOf(ref);
  assertProject(user, p, 'admin');
  return tx(() => {
    if (issueType) {
      const keep = new Set(scopeStatuses(p.id, hasRows(p.id, '') ? '' : null).map((s) => s.id));
      const stranded = db.prepare('SELECT status_id, COUNT(*) n FROM issues WHERE project_id = ? AND type = ? GROUP BY status_id').all(p.id, issueType).filter((r) => !keep.has(r.status_id));
      const missing = stranded.filter((r) => !keep.has(Number(moves[r.status_id])));
      if (missing.length) {
        const e = new HttpError(409, `Some ${typeName(issueType)} are in statuses the project's workflow doesn't have. Choose where they go.`);
        e.errors = { moves: JSON.stringify(missing.map((r) => ({ id: String(r.status_id), name: statusById(r.status_id).name, issueCount: r.n }))) };
        throw e;
      }
      for (const r of stranded) moveIssues(p.id, r.status_id, statusById(Number(moves[r.status_id])), user, [issueType]);
    }
    db.prepare('DELETE FROM project_statuses WHERE project_id = ? AND issue_type = ?').run(p.id, issueType);
    db.prepare('DELETE FROM workflow_transitions WHERE project_id = ? AND issue_type = ?').run(p.id, issueType);
    return workflowOf(p, issueType);
  });
}

/** Moves a project's issues (of these types) from one status to another, with a history entry on each. */
function moveIssues(projectId, fromId, to, user, types = ISSUE_TYPES) {
  const from = statusById(fromId);
  const done = to.category === 'done';
  const ts = now();
  for (const i of db.prepare(`SELECT id, resolution, resolved_at FROM issues WHERE project_id = ? AND status_id = ? AND type IN (${types.map(() => '?').join(',')})`).all(projectId, fromId, ...types)) {
    db.prepare('UPDATE issues SET status_id = ?, resolution = ?, resolved_at = ?, updated_at = ? WHERE id = ?')
      .run(to.id, done ? (i.resolution ?? 'Done') : null, done ? (i.resolved_at ?? ts) : null, ts, i.id);
    db.prepare(`INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at, from_id, to_id)
      VALUES (?, ?, 'status', ?, ?, ?, ?, ?)`).run(i.id, user.id, from.name, to.name, ts, String(from.id), String(to.id));
  }
}

/**
 * After an import: statuses the imported issues use, that their workflow doesn't have, join it (at the end,
 * reachable from any status), so no issue is left off the board.
 */
export function adoptIssueStatuses(projectId) {
  for (const { type } of db.prepare('SELECT DISTINCT type FROM issues WHERE project_id = ?').all(projectId)) {
    const scope = scopeFor(projectId, type);
    if (scope == null) continue;
    const have = new Set(scopeStatuses(projectId, scope).map((s) => s.id));
    let pos = have.size;
    for (const r of db.prepare('SELECT DISTINCT status_id FROM issues WHERE project_id = ? AND type = ?').all(projectId, type)) {
      if (have.has(r.status_id)) continue;
      db.prepare('INSERT INTO project_statuses (project_id, issue_type, status_id, position) VALUES (?, ?, ?, ?)').run(projectId, scope, r.status_id, pos++);
      db.prepare('INSERT OR IGNORE INTO workflow_transitions (project_id, issue_type, from_status_id, to_status_id, name) VALUES (?, ?, NULL, ?, ?)')
        .run(projectId, scope, r.status_id, statusById(r.status_id).name);
      have.add(r.status_id);
    }
  }
}

// ---------- REST: /rest/trackr/1.0/project/:key/workflow[?issueType=Bug] ----------
export const workflowApi = Router();
workflowApi.use('/project', authenticate);
workflowApi.get('/project/:key/workflow', (req, res) => {
  const p = projectOf(req.params.key);
  assertProject(req.user, p, 'browse');
  res.json(workflowOf(p, String(req.query.issueType ?? '')));
});
workflowApi.put('/project/:key/workflow', (req, res) => res.json(saveWorkflow(req.params.key, { ...(req.body ?? {}), issueType: req.body?.issueType ?? req.query.issueType ?? '' }, req.user)));
workflowApi.delete('/project/:key/workflow', (req, res) => {
  let moves = {};
  try { moves = req.query.moves ? JSON.parse(String(req.query.moves)) : {}; } catch { /* none */ }
  res.json(resetWorkflow(req.params.key, req.user, { issueType: String(req.query.issueType ?? ''), moves }));
});
