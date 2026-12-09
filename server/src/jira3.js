// Jira Cloud REST API v3 shapes: issues with ADF rich text, `fields` selection, changelog expansion,
// projects with issue types, and the custom field ids Jira Cloud uses for Story Points and Sprint.
import { db } from './db.js';
import { ISSUE_TYPES, PRIORITIES, serializeUser, serializeStatus, publicUrl, STATUS_CATEGORIES } from './issues.js';
import { textToAdf } from './adf.js';
import { compileJql } from './jql.js';

export const STORY_POINTS_FIELD = 'customfield_10016';
export const SPRINT_FIELD = 'customfield_10020';

export const issueTypeV3 = (name) => {
  const i = ISSUE_TYPES.indexOf(name);
  return {
    self: `${publicUrl()}/rest/api/3/issuetype/${i + 1}`,
    id: String(i + 1),
    name,
    description: { Epic: 'A big user story that needs to be broken down.', Story: 'Functionality or a feature expressed as a user goal.', Task: 'A small, distinct piece of work.', Bug: 'A problem or error.', Subtask: 'A small piece of work that\'s part of a larger task.' }[name],
    subtask: name === 'Subtask',
    hierarchyLevel: name === 'Epic' ? 1 : name === 'Subtask' ? -1 : 0,
    iconUrl: `${publicUrl()}/issuetype/${name.toLowerCase()}.svg`,
  };
};
export const allIssueTypes = () => ISSUE_TYPES.map(issueTypeV3);

/** Accepts an issue type as a name, an id, or `{ id }` / `{ name }`, and returns its name. */
export function issueTypeName(v) {
  if (v == null) return v;
  const ref = typeof v === 'object' ? (v.name ?? v.id) : v;
  if (/^\d+$/.test(String(ref)) && ISSUE_TYPES[Number(ref) - 1]) return ISSUE_TYPES[Number(ref) - 1];
  return ref;
}
export function priorityName(v) {
  if (v == null) return v;
  const ref = typeof v === 'object' ? (v.name ?? v.id) : v;
  if (/^\d+$/.test(String(ref)) && PRIORITIES[Number(ref) - 1]) return PRIORITIES[Number(ref) - 1];
  return ref;
}
export const priorityV3 = (name) => {
  const i = PRIORITIES.indexOf(name);
  return { self: `${publicUrl()}/rest/api/3/priority/${i + 1}`, id: String(i + 1), name, iconUrl: `${publicUrl()}/priority/${name.toLowerCase()}.svg` };
};

export const statusV3 = (s) => {
  const base = serializeStatus(s);
  return {
    self: `${publicUrl()}/rest/api/3/status/${s.id}`,
    description: '',
    iconUrl: `${publicUrl()}/status.svg`,
    name: base.name,
    id: base.id,
    statusCategory: { self: `${publicUrl()}/rest/api/3/statuscategory/${base.statusCategory.id}`, ...base.statusCategory },
  };
};

export function projectV3(p, { withIssueTypes = true } = {}) {
  return {
    self: `${publicUrl()}/rest/api/3/project/${p.id}`,
    id: String(p.id),
    key: p.key,
    name: p.name,
    description: p.description ?? '',
    projectTypeKey: 'software',
    simplified: false,
    style: 'classic',
    isPrivate: false,
    lead: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(p.lead_id)),
    avatarUrls: Object.fromEntries(['16x16', '24x24', '32x32', '48x48'].map((k) => [k, `${publicUrl()}/project-avatar/${p.key}.svg`])),
    ...(withIssueTypes ? { issueTypes: allIssueTypes() } : {}),
  };
}

const sprintV3 = (s) => s && ({
  id: s.id, name: s.name, state: s.state, boardId: s.project_id, goal: s.goal ?? '',
  ...(s.start_date ? { startDate: s.start_date } : {}), ...(s.end_date ? { endDate: s.end_date } : {}),
  ...(s.completed_at ? { completeDate: s.completed_at } : {}),
});

// Every field a v3 issue can carry; `*navigable` is the same set minus nothing heavy.
export const ALL_FIELDS = [
  'summary', 'description', 'issuetype', 'status', 'priority', 'assignee', 'reporter', 'creator', 'project', 'parent',
  'labels', 'components', 'fixVersions', 'versions', 'duedate', 'resolution', 'resolutiondate', 'created', 'updated',
  'statuscategorychangedate', 'subtasks', 'watches', 'comment', 'attachment', 'issuelinks', STORY_POINTS_FIELD, SPRINT_FIELD,
];
const HEAVY = new Set(['comment', 'attachment']);

/** Turns Jira's `fields` parameter (array or comma string, with *all, *navigable and -field) into a Set. */
export function parseFieldList(fields, fallback) {
  let list = fields == null || fields === '' ? fallback : Array.isArray(fields) ? fields : String(fields).split(',');
  list = list.map((f) => String(f).trim()).filter(Boolean);
  const out = new Set();
  for (const f of list) {
    if (f === '*all') ALL_FIELDS.forEach((x) => out.add(x));
    else if (f === '*navigable') ALL_FIELDS.filter((x) => !HEAVY.has(x)).forEach((x) => out.add(x));
    else if (!f.startsWith('-')) out.add(f);
  }
  for (const f of list) if (f.startsWith('-')) out.delete(f.slice(1));
  return out;
}

function changelogFor(issueId) {
  const rows = db.prepare('SELECT * FROM changelog WHERE issue_id = ? ORDER BY created_at, id').all(issueId);
  const histories = [];
  for (const c of rows) {
    let h = histories.at(-1);
    if (!h || h.created !== c.created_at || h._author !== c.author_id) {
      h = { id: String(c.id), author: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(c.author_id)), created: c.created_at, items: [], _author: c.author_id };
      histories.push(h);
    }
    const fieldId = { status: 'status', assignee: 'assignee', reporter: 'reporter', Sprint: SPRINT_FIELD, 'Story Points': STORY_POINTS_FIELD, priority: 'priority', summary: 'summary', description: 'description', labels: 'labels', issuetype: 'issuetype', resolution: 'resolution', duedate: 'duedate', Parent: 'parent', Attachment: 'attachment' }[c.field] ?? c.field;
    h.items.push({
      field: c.field, fieldtype: fieldId.startsWith('customfield_') ? 'custom' : 'jira', fieldId,
      from: c.from_id, fromString: c.from_value, to: c.to_id, toString: c.to_value,
    });
  }
  histories.forEach((h) => delete h._author);
  return { startAt: 0, maxResults: histories.length, total: histories.length, histories };
}

/**
 * Issues in the v3 shape. `fields` is a Set of field ids (see parseFieldList); `expand` a comma list
 * (changelog, renderedFields, names are understood).
 */
export function serializeIssuesV3(rows, { fields, expand = '' } = {}) {
  const want = fields ?? new Set(ALL_FIELDS);
  const exp = new Set(String(expand ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const users = new Map();
  const user = (id) => {
    if (id == null) return null;
    if (!users.has(id)) users.set(id, serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
    return users.get(id);
  };
  const statuses = new Map(db.prepare('SELECT * FROM statuses').all().map((s) => [s.id, s]));
  const projects = new Map();
  const project = (id) => {
    if (!projects.has(id)) projects.set(id, projectV3(db.prepare('SELECT * FROM projects WHERE id = ?').get(id), { withIssueTypes: false }));
    return projects.get(id);
  };
  const sprintRow = db.prepare('SELECT * FROM sprints WHERE id = ?');
  const issueRow = db.prepare('SELECT * FROM issues WHERE id = ?');

  return rows.map((r) => {
    const f = {};
    const has = (k) => want.has(k);
    if (has('summary')) f.summary = r.summary;
    if (has('description')) f.description = textToAdf(r.description);
    if (has('issuetype')) f.issuetype = issueTypeV3(r.type);
    if (has('status')) f.status = statusV3(statuses.get(r.status_id));
    if (has('priority')) f.priority = priorityV3(r.priority);
    if (has('assignee')) f.assignee = user(r.assignee_id);
    if (has('reporter')) f.reporter = user(r.reporter_id);
    if (has('creator')) f.creator = user(r.reporter_id);
    if (has('project')) f.project = project(r.project_id);
    if (has('parent') && r.parent_id != null) {
      const p = issueRow.get(r.parent_id);
      if (p) f.parent = {
        id: String(p.id), key: p.key, self: `${publicUrl()}/rest/api/3/issue/${p.id}`,
        fields: { summary: p.summary, status: statusV3(statuses.get(p.status_id)), priority: priorityV3(p.priority), issuetype: issueTypeV3(p.type) },
      };
    }
    if (has('labels')) f.labels = JSON.parse(r.labels || '[]');
    if (has('components')) f.components = [];
    if (has('fixVersions')) f.fixVersions = [];
    if (has('versions')) f.versions = [];
    if (has('issuelinks')) f.issuelinks = [];
    if (has('duedate')) f.duedate = r.due_date ?? null;
    if (has('resolution')) f.resolution = r.resolution ? { id: '10000', name: r.resolution, description: 'Work has been completed on this issue.' } : null;
    if (has('resolutiondate')) f.resolutiondate = r.resolved_at ?? null;
    if (has('created')) f.created = r.created_at;
    if (has('updated')) f.updated = r.updated_at;
    if (has('statuscategorychangedate')) {
      // The last time the issue moved to a status of another category (or its creation)
      const moves = db.prepare("SELECT from_id, to_id, created_at FROM changelog WHERE issue_id = ? AND field = 'status' ORDER BY created_at DESC, id DESC").all(r.id);
      const cat = (id) => statuses.get(Number(id))?.category;
      f.statuscategorychangedate = moves.find((m) => !m.from_id || cat(m.from_id) !== cat(m.to_id))?.created_at ?? r.created_at;
    }
    if (has('subtasks')) {
      f.subtasks = db.prepare("SELECT * FROM issues WHERE parent_id = ? AND type = 'Subtask' ORDER BY rank").all(r.id).map((s) => ({
        id: String(s.id), key: s.key, self: `${publicUrl()}/rest/api/3/issue/${s.id}`,
        fields: { summary: s.summary, status: statusV3(statuses.get(s.status_id)), priority: priorityV3(s.priority), issuetype: issueTypeV3(s.type) },
      }));
    }
    if (has('watches')) {
      const n = db.prepare('SELECT COUNT(*) AS n FROM watchers WHERE issue_id = ?').get(r.id).n;
      f.watches = { self: `${publicUrl()}/rest/api/3/issue/${r.key}/watchers`, watchCount: n, isWatching: false };
    }
    if (has('comment')) {
      const comments = db.prepare('SELECT * FROM comments WHERE issue_id = ? ORDER BY created_at').all(r.id).map((c) => commentV3(c, r.id));
      f.comment = { comments, maxResults: comments.length, total: comments.length, startAt: 0 };
    }
    if (has('attachment')) {
      f.attachment = db.prepare('SELECT * FROM attachments WHERE issue_id = ? ORDER BY created_at').all(r.id).map((a) => ({
        self: `${publicUrl()}/rest/api/3/attachment/${a.id}`, id: String(a.id), filename: a.filename, author: user(a.author_id),
        created: a.created_at, size: a.size, mimeType: a.mime_type, content: `${publicUrl()}/rest/api/2/attachment/content/${a.id}`,
      }));
    }
    if (has(STORY_POINTS_FIELD)) f[STORY_POINTS_FIELD] = r.story_points ?? null;
    if (has(SPRINT_FIELD)) {
      // Jira lists every sprint the issue has been in; Trackr keeps the current one plus past ones from the changelog
      const ids = new Set(db.prepare("SELECT from_id FROM changelog WHERE issue_id = ? AND field = 'Sprint' AND from_id IS NOT NULL").all(r.id).map((x) => Number(x.from_id)));
      if (r.sprint_id != null) ids.add(r.sprint_id);
      const list = [...ids].map((id) => sprintV3(sprintRow.get(id))).filter(Boolean);
      f[SPRINT_FIELD] = list.length ? list : null;
    }
    const issue = { expand: 'renderedFields,names,schema,operations,editmeta,changelog,versionedRepresentations', id: String(r.id), self: `${publicUrl()}/rest/api/3/issue/${r.id}`, key: r.key, fields: f };
    if (exp.has('changelog')) issue.changelog = changelogFor(r.id);
    if (exp.has('renderedFields')) issue.renderedFields = { description: r.description ? escapeHtml(r.description).replace(/\n/g, '<br/>') : null };
    if (exp.has('names')) issue.names = Object.fromEntries([...want].map((k) => [k, fieldName(k)]));
    return issue;
  });
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fieldName = (k) => ({ [STORY_POINTS_FIELD]: 'Story Points', [SPRINT_FIELD]: 'Sprint', issuetype: 'Issue Type', duedate: 'Due date', resolutiondate: 'Resolved', statuscategorychangedate: 'Status Category Changed' }[k] ?? k.charAt(0).toUpperCase() + k.slice(1));

export function commentV3(c) {
  const author = serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(c.author_id));
  return {
    self: `${publicUrl()}/rest/api/3/issue/${c.issue_id}/comment/${c.id}`,
    id: String(c.id), author, updateAuthor: author, body: textToAdf(c.body) ?? { type: 'doc', version: 1, content: [] },
    created: c.created_at, updated: c.updated_at, jsdPublic: true,
  };
}

/** The fields Jira Cloud lists in GET /rest/api/3/field, limited to what Trackr has. */
export function fieldList() {
  const sys = (id, name, type, extra = {}) => ({ id, key: id, name, custom: false, orderable: true, navigable: true, searchable: true, clauseNames: [id], schema: { type, system: id }, ...extra });
  return [
    sys('summary', 'Summary', 'string'), sys('description', 'Description', 'string'), sys('issuetype', 'Issue Type', 'issuetype'),
    sys('status', 'Status', 'status'), sys('priority', 'Priority', 'priority'), sys('assignee', 'Assignee', 'user'),
    sys('reporter', 'Reporter', 'user'), sys('project', 'Project', 'project'), sys('labels', 'Labels', 'array'),
    sys('parent', 'Parent', 'issuelink'), sys('duedate', 'Due date', 'date'), sys('resolution', 'Resolution', 'resolution'),
    sys('resolutiondate', 'Resolved', 'datetime'), sys('created', 'Created', 'datetime'), sys('updated', 'Updated', 'datetime'),
    sys('components', 'Components', 'array'), sys('fixVersions', 'Fix versions', 'array'),
    { id: STORY_POINTS_FIELD, key: STORY_POINTS_FIELD, name: 'Story Points', untranslatedName: 'Story point estimate', custom: true, orderable: true, navigable: true, searchable: true, clauseNames: ['cf[10016]', 'Story Points', 'Story point estimate'], schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float', customId: 10016 } },
    { id: SPRINT_FIELD, key: SPRINT_FIELD, name: 'Sprint', custom: true, orderable: true, navigable: true, searchable: true, clauseNames: ['cf[10020]', 'Sprint'], schema: { type: 'array', items: 'json', custom: 'com.pyxis.greenhopper.jira:gh-sprint', customId: 10020 } },
  ];
}

/** Runs a JQL search for a user; used by /search/jql and by the built-in Insights (ProDash) module. */
export function searchV3({ jql, fields, expand, startAt = 0, maxResults = 50, userId, defaultFields = ['id'] }) {
  const q = compileJql(jql || '', { currentUserId: userId });
  const lim = Math.min(Math.max(Number(maxResults) || 50, 0), 5000);
  const off = Math.max(Number(startAt) || 0, 0);
  const rows = db.prepare(`SELECT i.* FROM issues i WHERE ${q.where} ORDER BY ${q.orderBy} LIMIT ? OFFSET ?`).all(...q.params, lim + 1, off);
  const more = rows.length > lim;
  return {
    issues: serializeIssuesV3(rows.slice(0, lim), { fields: parseFieldList(fields, defaultFields), expand }),
    more,
    count: () => db.prepare(`SELECT COUNT(*) AS n FROM issues i WHERE ${q.where}`).get(...q.params).n,
  };
}

export { STATUS_CATEGORIES };
