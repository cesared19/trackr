// Jira-style issue fields beyond the basics: severity, components, fix and affects versions, environment,
// start date, time tracking, resolution, flag, linked issues and a project's own custom fields.
// Each project chooses which ones it uses and for which issue types (`projects.field_config`).
import { currentViewer } from './viewer.js';
import { canBrowseIssueId, assertOwnOrAll } from './permissions.js';
import { db, now, HttpError } from './db.js';

export const ISSUE_TYPE_NAMES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
export const DEFAULT_SEVERITIES = ['Critical', 'Major', 'Minor', 'Trivial'];
export const RESOLUTIONS = ['Done', "Won't Do", 'Duplicate', 'Cannot Reproduce'];

/** Fields a project can turn on and off. `types: null` = every issue type. */
export const FIELDS = [
  { id: 'priority', name: 'Priority', on: true, types: null },
  { id: 'severity', name: 'Severity', on: true, types: ['Bug'], options: true },
  { id: 'labels', name: 'Labels', on: true, types: null },
  { id: 'components', name: 'Components', on: true, types: null },
  { id: 'fixVersions', name: 'Fix versions', on: true, types: null },
  { id: 'versions', name: 'Affects versions', on: true, types: ['Bug'] },
  { id: 'storyPoints', name: 'Story points', on: true, types: ['Story', 'Task', 'Bug'] },
  { id: 'environment', name: 'Environment', on: true, types: ['Bug'] },
  { id: 'startDate', name: 'Start date', on: true, types: null },
  { id: 'duedate', name: 'Due date', on: true, types: null },
  { id: 'timetracking', name: 'Time tracking', on: true, types: null },
  { id: 'resolution', name: 'Resolution', on: true, types: null },
  { id: 'flagged', name: 'Flag', on: true, types: null },
  { id: 'issuelinks', name: 'Linked issues', on: true, types: null },
];
const FIELD_IDS = new Set(FIELDS.map((f) => f.id));

const json = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const cleanTypes = (t) => (Array.isArray(t) ? [...new Set(t.filter((x) => ISSUE_TYPE_NAMES.includes(x)))] : null);

/** The project's field settings, with defaults for anything it hasn't changed. */
export function fieldConfig(project) {
  const stored = json(project.field_config || '{}', {});
  return FIELDS.map((d) => {
    const s = stored[d.id] ?? {};
    const out = {
      id: d.id, name: d.name,
      on: s.on ?? d.on,
      types: s.types === undefined ? d.types : cleanTypes(s.types),
      required: !!s.required,
    };
    if (d.options) out.options = Array.isArray(s.options) && s.options.length ? s.options : DEFAULT_SEVERITIES;
    return out;
  });
}

export function saveFieldConfig(project, list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'fields must be a list.');
  const stored = json(project.field_config || '{}', {});
  for (const f of list) {
    if (!FIELD_IDS.has(f?.id)) throw new HttpError(400, `Unknown field: ${f?.id}`);
    const entry = { on: !!f.on, types: f.types == null ? null : cleanTypes(f.types), required: !!f.required };
    if (entry.types && !entry.types.length) throw new HttpError(400, `Choose at least one issue type for ${f.id}, or turn it off.`);
    if (f.id === 'severity' && f.options !== undefined) {
      const opts = [...new Set((f.options ?? []).map((o) => String(o).trim()).filter(Boolean))];
      if (!opts.length) throw new HttpError(400, 'Severity needs at least one option.', { options: 'Add at least one severity.' });
      entry.options = opts;
    }
    stored[f.id] = entry;
  }
  db.prepare('UPDATE projects SET field_config = ? WHERE id = ?').run(JSON.stringify(stored), project.id);
}

export const severityOptions = (projectId) => {
  const p = db.prepare('SELECT field_config FROM projects WHERE id = ?').get(projectId);
  return fieldConfig(p ?? {}).find((f) => f.id === 'severity').options;
};

// ---------- screens: what each issue type shows on Create, and on the issue ----------
// For every field an issue type uses, one of: optional (on Create and on the issue), required (on Create, and it
// can't be emptied later) or view (only on the issue: filled in later, e.g. Fix versions or Resolution). Fields an
// issue type doesn't use are 'off'. Kept in `projects.screens` as { fieldId: { IssueType: mode } }, only where they
// differ from the default (the field's old "required" box, else optional). Description and assignee are always used.
export const SCREEN_MODES = ['optional', 'required', 'view'];
export const ALWAYS_ON = [{ id: 'description', name: 'Description' }, { id: 'assignee', name: 'Assignee' }];
const NO_REQUIRED = new Set(['priority', 'resolution', 'flagged', 'issuelinks']); // always have a value, or none on Create

/** Every field the screens cover: [{ id, name, custom, usedBy(type), required (old default) }]. */
function screenFields(project) {
  const sys = fieldConfig(project).map((f) => ({ id: f.id, name: f.name, usedBy: (t) => f.on && (!f.types || f.types.includes(t)), required: f.required }));
  const custom = projectCustomFields(project.id).map(serializeCustomField)
    .map((c) => ({ id: c.key, name: c.name, custom: true, usedBy: (t) => c.on && (!c.types || c.types.includes(t)), required: c.required }));
  return [...ALWAYS_ON.map((f) => ({ ...f, usedBy: () => true, required: false })), ...sys, ...custom];
}

/** The project's screens, resolved: { fieldId: { IssueType: 'off' | 'optional' | 'required' | 'view' } }. */
export function screenModes(project) {
  const stored = json(project.screens || '{}', {});
  const out = {};
  for (const f of screenFields(project)) {
    out[f.id] = {};
    for (const t of ISSUE_TYPE_NAMES) {
      const m = stored[f.id]?.[t];
      out[f.id][t] = !f.usedBy(t) ? 'off' : SCREEN_MODES.includes(m) ? m : f.required && !NO_REQUIRED.has(f.id) ? 'required' : 'optional';
    }
  }
  return out;
}
export const screenMode = (project, fieldId, type) => screenModes(project)[fieldId]?.[type] ?? 'optional';

export function saveScreens(project, screens) {
  if (!screens || typeof screens !== 'object') throw new HttpError(400, 'screens must be an object.');
  const known = new Map(screenFields(project).map((f) => [f.id, f]));
  const stored = json(project.screens || '{}', {});
  for (const [id, byType] of Object.entries(screens)) {
    const f = known.get(id);
    if (!f) throw new HttpError(400, `Unknown field: ${id}`);
    stored[id] = {};
    for (const [t, m] of Object.entries(byType ?? {})) {
      if (!ISSUE_TYPE_NAMES.includes(t)) throw new HttpError(400, `Unknown issue type: ${t}`);
      if (m === 'off') continue; // whether a type uses a field is set above, with the field
      if (!SCREEN_MODES.includes(m)) throw new HttpError(400, `Choose optional, required or view for ${f.name} on ${t}.`);
      if (m === 'required' && NO_REQUIRED.has(id)) throw new HttpError(400, `${f.name} can't be required.`, { [id]: 'Optional or view only.' });
      stored[id][t] = m;
    }
  }
  db.prepare('UPDATE projects SET screens = ? WHERE id = ?').run(JSON.stringify(stored), project.id);
}

// ---------- the issue screen: what can be changed once the issue exists ----------
// Per field and issue type: editable (the default), read-only (shown; changed only through a transition's form, or by
// the project's admins) or hidden (not shown on the issue; transitions and admins can still set it). Kept in
// `projects.edit_screens` like the Create screen above.
export const EDIT_MODES = ['editable', 'readonly', 'hidden'];
export function editModes(project) {
  const stored = json(project.edit_screens || '{}', {});
  const create = screenModes(project);
  const out = {};
  for (const [id, byType] of Object.entries(create)) {
    out[id] = {};
    for (const t of ISSUE_TYPE_NAMES) out[id][t] = byType[t] === 'off' ? 'off' : EDIT_MODES.includes(stored[id]?.[t]) ? stored[id][t] : 'editable';
  }
  return out;
}
export function saveEditScreens(project, screens) {
  if (!screens || typeof screens !== 'object') throw new HttpError(400, 'editScreens must be an object.');
  const known = new Set(screenFields(project).map((f) => f.id));
  const stored = json(project.edit_screens || '{}', {});
  for (const [id, byType] of Object.entries(screens)) {
    if (!known.has(id)) throw new HttpError(400, `Unknown field: ${id}`);
    stored[id] = {};
    for (const [t, m] of Object.entries(byType ?? {})) {
      if (!ISSUE_TYPE_NAMES.includes(t)) throw new HttpError(400, `Unknown issue type: ${t}`);
      if (m === 'off') continue;
      if (!EDIT_MODES.includes(m)) throw new HttpError(400, 'Choose editable, readonly or hidden.');
      if (m !== 'editable') stored[id][t] = m;
    }
  }
  db.prepare('UPDATE projects SET edit_screens = ? WHERE id = ?').run(JSON.stringify(stored), project.id);
}
/** The screen field a key of an update request belongs to (null: not one the screens cover, e.g. summary or status). */
const EDIT_KEY = { description: 'description', assignee: 'assignee', priority: 'priority', labels: 'labels', components: 'components', fixVersions: 'fixVersions',
  versions: 'versions', storyPoints: 'storyPoints', environment: 'environment', startDate: 'startDate', duedate: 'duedate', timetracking: 'timetracking',
  originalEstimate: 'timetracking', severity: 'severity', resolution: 'resolution', flagged: 'flagged' };
/**
 * Changing an issue: fields its type's issue screen makes read-only or hidden can only change through the transition
 * being made (its form's fields) or by the project's admins.
 */
export function assertEditable(project, issue, fields, { allowed = [], isAdmin = false } = {}) {
  if (isAdmin) return;
  const modes = editModes(project);
  const names = new Map(screenFields(project).map((f) => [f.id, f.name]));
  const keys = [...Object.keys(fields), ...Object.keys(fields.custom ?? {})];
  for (const k of keys) {
    const id = k.startsWith('customfield_') ? k : EDIT_KEY[k];
    if (!id || allowed.includes(id)) continue;
    const m = modes[id]?.[issue.type];
    if (m === 'readonly' || m === 'hidden') {
      throw new HttpError(403, `${names.get(id) ?? id} can't be changed on ${issue.key}${m === 'hidden' ? '' : ' here'}: ${project.key}'s issue screen makes it ${m === 'hidden' ? 'hidden' : 'read-only'}. A transition's form or a project admin can change it.`, { [id]: 'Read-only.' });
    }
  }
}

const blank = (v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'string' && !v.trim());
/** A field's value in a create or update request, and whether the request mentions it at all. */
function valueIn(fields, id) {
  if (id === 'timetracking') {
    const t = fields.timetracking;
    const has = t != null || 'originalEstimate' in fields;
    return { has, value: t?.originalEstimate ?? t?.originalEstimateSeconds ?? fields.originalEstimate };
  }
  if (id.startsWith('customfield_')) {
    if (id in fields) return { has: true, value: fields[id] };
    if (fields.custom && id in fields.custom) return { has: true, value: fields.custom[id] };
    return { has: false };
  }
  if (id === 'assignee') {
    if (!('assignee' in fields)) return { has: false };
    const a = fields.assignee;
    return { has: true, value: a && typeof a === 'object' ? (a.accountId ?? a.id ?? a.name) : a };
  }
  return { has: id in fields, value: fields[id] };
}

/** Creating an issue: every required field of its type must have a value (Jira's per-field errors when not). */
export function assertRequiredOnCreate(project, type, fields) {
  const modes = screenModes(project);
  const names = new Map(screenFields(project).map((f) => [f.id, f.name]));
  const missing = Object.keys(modes).filter((id) => modes[id][type] === 'required' && blank(valueIn(fields, id).value));
  if (missing.length) {
    throw new HttpError(400, `${missing.map((id) => names.get(id)).join(', ')} ${missing.length === 1 ? 'is' : 'are'} required for a ${type === 'Subtask' ? 'sub-task' : type.toLowerCase()} in ${project.key}.`,
      Object.fromEntries(missing.map((id) => [id, `${names.get(id)} is required.`])));
  }
}
/** Changing an issue: a required field can't be emptied. */
export function assertRequiredOnUpdate(project, type, fields) {
  const modes = screenModes(project);
  for (const f of screenFields(project)) {
    if (modes[f.id][type] !== 'required') continue;
    const { has, value } = valueIn(fields, f.id);
    if (has && blank(value)) throw new HttpError(400, `${f.name} is required in ${project.key} and can't be left empty.`, { [f.id]: `${f.name} is required.` });
  }
}

// ---------- time tracking: Jira durations, 1d = 8h and 1w = 5d ----------
const UNIT = { w: 5 * 8 * 3600, d: 8 * 3600, h: 3600, m: 60 };
/** "1w 2d 3h 30m", "1.5h", "90" (minutes) -> seconds; null for empty. */
export function parseDuration(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Math.max(0, Math.round(v));
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60);
  let total = 0, rest = s;
  const re = /(\d+(?:\.\d+)?)\s*([wdhm])/g;
  let m;
  while ((m = re.exec(s))) { total += Number(m[1]) * UNIT[m[2]]; rest = rest.replace(m[0], ''); }
  if (rest.trim() || total === 0 && !/^0/.test(s)) throw new HttpError(400, `Invalid time "${v}". Use a format like 2w 4d 6h 45m.`, { timetracking: 'Use a format like 2w 4d 6h 45m.' });
  return Math.round(total);
}
export function formatDuration(sec) {
  if (sec == null) return null;
  if (sec === 0) return '0m';
  let r = Math.round(sec / 60) * 60;
  const parts = [];
  for (const [u, n] of Object.entries(UNIT)) {
    const q = Math.floor(r / n);
    if (q) { parts.push(`${q}${u}`); r -= q * n; }
  }
  return parts.join(' ') || '0m';
}
export function timetracking(r) {
  const o = r.original_estimate, rem = r.remaining_estimate, sp = r.time_spent;
  const t = {};
  if (o != null) Object.assign(t, { originalEstimate: formatDuration(o), originalEstimateSeconds: o });
  if (rem != null) Object.assign(t, { remainingEstimate: formatDuration(rem), remainingEstimateSeconds: rem });
  if (sp) Object.assign(t, { timeSpent: formatDuration(sp), timeSpentSeconds: sp });
  return t;
}

// ---------- components and versions ----------
export const serializeComponent = (c) => ({ id: String(c.id), name: c.name, description: c.description, ...(c.lead_id ? { leadAccountId: String(c.lead_id) } : {}), projectId: c.project_id });
export const serializeVersion = (v) => ({
  id: String(v.id), name: v.name, description: v.description, archived: !!v.archived, released: !!v.released,
  ...(v.start_date ? { startDate: v.start_date } : {}), ...(v.release_date ? { releaseDate: v.release_date } : {}), projectId: v.project_id,
});
export const projectComponents = (projectId) => db.prepare('SELECT * FROM components WHERE project_id = ? ORDER BY name COLLATE NOCASE').all(projectId);
export const projectVersions = (projectId) => db.prepare('SELECT * FROM versions WHERE project_id = ? ORDER BY position, id').all(projectId);

/** Components or versions given as names, ids, `{ name }` or `{ id }`, resolved in the project. */
function resolveNamed(table, projectId, list, label, { create = false } = {}) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new HttpError(400, `${label} must be a list.`);
  const ids = [];
  for (const v of list) {
    const ref = typeof v === 'object' && v ? (v.id ?? v.name) : v;
    if (ref == null || ref === '') continue;
    let row = db.prepare(`SELECT id FROM ${table} WHERE project_id = ? AND (id = ? OR name = ? COLLATE NOCASE)`).get(projectId, /^\d+$/.test(String(ref)) ? Number(ref) : -1, String(ref));
    if (!row && create && typeof ref === 'string') {
      row = { id: Number(db.prepare(`INSERT INTO ${table} (project_id, name) VALUES (?, ?)`).run(projectId, ref.trim()).lastInsertRowid) };
    }
    if (!row) throw new HttpError(400, `${label} "${ref}" doesn't exist in this project.`, { [label === 'Component' ? 'components' : 'versions']: `${label} "${ref}" doesn't exist in this project.` });
    if (!ids.includes(row.id)) ids.push(row.id);
  }
  return ids;
}
export const resolveComponents = (projectId, list, opts) => resolveNamed('components', projectId, list, 'Component', opts);
export const resolveVersions = (projectId, list, opts) => resolveNamed('versions', projectId, list, 'Version', opts);

export const issueComponents = (issueId) => db.prepare('SELECT c.* FROM issue_components ic JOIN components c ON c.id = ic.component_id WHERE ic.issue_id = ? ORDER BY c.name COLLATE NOCASE').all(issueId);
export const issueVersions = (issueId, kind) => db.prepare('SELECT v.* FROM issue_versions iv JOIN versions v ON v.id = iv.version_id WHERE iv.issue_id = ? AND iv.kind = ? ORDER BY v.position, v.id').all(issueId, kind);

export function setComponents(issueId, ids) {
  db.prepare('DELETE FROM issue_components WHERE issue_id = ?').run(issueId);
  const ins = db.prepare('INSERT INTO issue_components (issue_id, component_id) VALUES (?, ?)');
  ids.forEach((id) => ins.run(issueId, id));
}
export function setVersions(issueId, kind, ids) {
  db.prepare('DELETE FROM issue_versions WHERE issue_id = ? AND kind = ?').run(issueId, kind);
  const ins = db.prepare('INSERT INTO issue_versions (issue_id, version_id, kind) VALUES (?, ?, ?)');
  ids.forEach((id) => ins.run(issueId, id, kind));
}

// ---------- issue links ----------
export const LINK_TYPES = [
  { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
  { id: '10001', name: 'Cloners', inward: 'is cloned by', outward: 'clones' },
  { id: '10002', name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' },
  { id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' },
];
export function linkType(v) {
  const ref = typeof v === 'object' && v ? (v.name ?? v.id) : v;
  const t = LINK_TYPES.find((l) => l.id === String(ref) || l.name.toLowerCase() === String(ref ?? '').toLowerCase()
    || l.outward === String(ref ?? '').toLowerCase() || l.inward === String(ref ?? '').toLowerCase());
  if (!t) throw new HttpError(404, `No issue link type with name '${ref}' found.`);
  return t;
}
const typeRow = (name) => LINK_TYPES.find((l) => l.name === name);

/** Links of an issue as Jira shows them: `outwardIssue` = this issue <outward> that one. */
export function issueLinksOf(issueId, briefIssue) {
  const out = db.prepare('SELECT * FROM issue_links WHERE source_id = ? ORDER BY id').all(issueId)
    .map((l) => ({ id: String(l.id), type: typeRow(l.type), outwardIssue: briefIssue(l.target_id) }));
  const inn = db.prepare('SELECT * FROM issue_links WHERE target_id = ? ORDER BY id').all(issueId)
    .map((l) => ({ id: String(l.id), type: typeRow(l.type), inwardIssue: briefIssue(l.source_id) }));
  return [...out, ...inn].filter((l) => l.outwardIssue || l.inwardIssue);
}

/** `source <outward> target`, e.g. source blocks target. */
export function addLink(type, sourceId, targetId, actorId) {
  if (sourceId === targetId) throw new HttpError(400, 'An issue cannot be linked to itself.');
  const viewer = currentViewer();
  for (const id of [sourceId, targetId]) {
    if (viewer && !canBrowseIssueId(viewer, id)) throw new HttpError(404, 'Issue does not exist.');
  }
  const t = linkType(type);
  // "relates to" goes both ways: keep one row
  if (t.name === 'Relates' && db.prepare('SELECT 1 FROM issue_links WHERE type = ? AND source_id = ? AND target_id = ?').get(t.name, targetId, sourceId)) return null;
  const info = db.prepare('INSERT OR IGNORE INTO issue_links (type, source_id, target_id, created_by, created_at) VALUES (?,?,?,?,?)').run(t.name, sourceId, targetId, actorId, now());
  if (info.changes) {
    const key = (id) => db.prepare('SELECT key FROM issues WHERE id = ?').get(id).key;
    const log = db.prepare("INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at) VALUES (?,?,'Link',NULL,?,?)");
    log.run(sourceId, actorId, `This issue ${t.outward} ${key(targetId)}`, now());
    log.run(targetId, actorId, `This issue ${t.inward} ${key(sourceId)}`, now());
  }
  return info.changes ? Number(info.lastInsertRowid) : null;
}
export function removeLink(id, actorId) {
  const l = db.prepare('SELECT * FROM issue_links WHERE id = ?').get(Number(id));
  if (!l) throw new HttpError(404, 'No issue link with this id.');
  db.prepare('DELETE FROM issue_links WHERE id = ?').run(l.id);
  const t = typeRow(l.type);
  const key = (iid) => db.prepare('SELECT key FROM issues WHERE id = ?').get(iid)?.key;
  const log = db.prepare("INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at) VALUES (?,?,'Link',?,NULL,?)");
  log.run(l.source_id, actorId, `This issue ${t.outward} ${key(l.target_id)}`, now());
  log.run(l.target_id, actorId, `This issue ${t.inward} ${key(l.source_id)}`, now());
  return l;
}

// ---------- worklogs ----------
export const serializeWorklog = (w, user) => ({
  id: String(w.id), issueId: String(w.issue_id), author: user(w.author_id), updateAuthor: user(w.author_id),
  comment: w.comment, started: w.started, timeSpent: formatDuration(w.time_spent), timeSpentSeconds: w.time_spent,
  created: w.created_at, updated: w.updated_at,
});
/** Adds work and, like Jira's "adjust automatically", lowers the remaining estimate. */
export function addWorklog(issueRow, actorId, { timeSpent, timeSpentSeconds, started, comment = '' }) {
  const sec = parseDuration(timeSpentSeconds ?? timeSpent);
  if (!sec) throw new HttpError(400, 'Time spent is required.', { timeLogged: 'Enter the time you worked, like 2h 30m.' });
  const ts = now();
  const info = db.prepare('INSERT INTO worklogs (issue_id, author_id, time_spent, started, comment, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(issueRow.id, actorId, sec, started ? new Date(started).toISOString() : ts, String(comment ?? ''), ts, ts);
  syncTimeSpent(issueRow.id, actorId, -sec);
  return db.prepare('SELECT * FROM worklogs WHERE id = ?').get(info.lastInsertRowid);
}
export function deleteWorklog(issueRow, id, actor) {
  const w = db.prepare('SELECT * FROM worklogs WHERE id = ? AND issue_id = ?').get(Number(id), issueRow.id);
  if (!w) throw new HttpError(404, 'Worklog not found.');
  assertOwnOrAll(actor, db.prepare('SELECT * FROM projects WHERE id = ?').get(issueRow.project_id), w.author_id, 'editOwnWorklogs', 'editAllWorklogs', 'work log');
  db.prepare('DELETE FROM worklogs WHERE id = ?').run(w.id);
  syncTimeSpent(issueRow.id, actor.id, w.time_spent);
}
function syncTimeSpent(issueId, actorId, remainingDelta) {
  const row = db.prepare('SELECT time_spent, remaining_estimate, original_estimate FROM issues WHERE id = ?').get(issueId);
  const spent = db.prepare('SELECT COALESCE(SUM(time_spent), 0) AS s FROM worklogs WHERE issue_id = ?').get(issueId).s;
  const base = row.remaining_estimate ?? row.original_estimate;
  const remaining = base == null ? null : Math.max(0, base + remainingDelta);
  const ts = now();
  db.prepare('UPDATE issues SET time_spent = ?, remaining_estimate = ?, updated_at = ? WHERE id = ?').run(spent || null, remaining, ts, issueId);
  db.prepare("INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at) VALUES (?,?,'timespent',?,?,?)")
    .run(issueId, actorId, formatDuration(row.time_spent ?? 0), formatDuration(spent), ts);
}

// ---------- custom fields ----------
export const CUSTOM_TYPES = ['text', 'paragraph', 'number', 'date', 'select', 'multiselect', 'user', 'url'];
export const CUSTOM_BASE = 20000; // customfield_20001 and up, clear of Jira Cloud's usual ids
export const customKey = (id) => `customfield_${CUSTOM_BASE + Number(id)}`;
export const serializeCustomField = (c) => ({
  id: String(c.id), key: customKey(c.id), name: c.name, type: c.type, options: json(c.options, []),
  types: c.types ? json(c.types, null) : null, required: !!c.required, on: !!c.enabled, position: c.position,
});
export const projectCustomFields = (projectId) => db.prepare('SELECT * FROM custom_fields WHERE project_id = ? ORDER BY position, id').all(projectId);

export function saveCustomField(projectId, b, existing) {
  const name = String(b.name ?? existing?.name ?? '').trim();
  if (!name) throw new HttpError(400, 'A field name is required.', { name: 'Give the field a name.' });
  if (FIELDS.some((f) => f.name.toLowerCase() === name.toLowerCase()) || ['summary', 'description', 'status', 'assignee', 'reporter', 'sprint', 'parent', 'type', 'issue type'].includes(name.toLowerCase()))
    throw new HttpError(400, `"${name}" is already a Trackr field.`, { name: 'That name is already a Trackr field.' });
  const type = b.type ?? existing?.type;
  if (!CUSTOM_TYPES.includes(type)) throw new HttpError(400, `Field type must be one of ${CUSTOM_TYPES.join(', ')}.`, { type: 'Choose a field type.' });
  const options = [...new Set((b.options ?? json(existing?.options ?? '[]', [])).map((o) => String(o).trim()).filter(Boolean))];
  if (['select', 'multiselect'].includes(type) && !options.length) throw new HttpError(400, 'Add at least one option.', { options: 'Add at least one option.' });
  const types = b.types === undefined ? (existing?.types ? json(existing.types, null) : null) : cleanTypes(b.types);
  if (types && !types.length) throw new HttpError(400, 'Choose at least one issue type.', { types: 'Choose at least one issue type.' });
  const clash = db.prepare('SELECT id FROM custom_fields WHERE project_id = ? AND name = ? COLLATE NOCASE AND id != ?').get(projectId, name, existing?.id ?? -1);
  if (clash) throw new HttpError(400, `This project already has a field called "${name}".`, { name: 'This project already has a field with that name.' });
  const vals = [name, type, JSON.stringify(options), types ? JSON.stringify(types) : null, b.required ? 1 : 0, b.on === false ? 0 : 1];
  if (existing) {
    db.prepare('UPDATE custom_fields SET name = ?, type = ?, options = ?, types = ?, required = ?, enabled = ? WHERE id = ?').run(...vals, existing.id);
    return existing.id;
  }
  const pos = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM custom_fields WHERE project_id = ?').get(projectId).p;
  return Number(db.prepare('INSERT INTO custom_fields (name, type, options, types, required, enabled, project_id, position) VALUES (?,?,?,?,?,?,?,?)').run(...vals, projectId, pos).lastInsertRowid);
}

/** Checks a custom field value; returns what to store (null clears it). */
export function customValue(field, v) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return null;
  const opts = json(field.options, []);
  const bad = (msg) => { throw new HttpError(400, `${field.name}: ${msg}`, { [customKey(field.id)]: msg }); };
  const pick = (x) => {
    const ref = typeof x === 'object' && x ? (x.value ?? x.name ?? x.id) : x;
    const hit = opts.find((o) => o.toLowerCase() === String(ref).toLowerCase());
    if (!hit) bad(`"${ref}" is not one of the options (${opts.join(', ')}).`);
    return hit;
  };
  switch (field.type) {
    case 'number': { const n = Number(v); if (Number.isNaN(n)) bad('must be a number.'); return n; }
    case 'date': { const s = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) bad('must be a date (yyyy-mm-dd).'); return s; }
    case 'select': return pick(v);
    case 'multiselect': return [...new Set((Array.isArray(v) ? v : [v]).map(pick))];
    case 'user': {
      const ref = typeof v === 'object' ? (v.accountId ?? v.id) : v;
      const u = db.prepare('SELECT id FROM users WHERE id = ? OR email = ?').get(Number(ref) || -1, String(ref));
      if (!u) bad('user not found.');
      return u.id;
    }
    case 'url': { const s = String(v).trim(); if (!/^https?:\/\/\S+$/i.test(s)) bad('must be a web address starting with http:// or https://.'); return s; }
    default: return String(v);
  }
}
