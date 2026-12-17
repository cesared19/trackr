// Jira Cloud REST API v3 (/rest/api/3): the surface tools built for Jira Cloud call — SparkyTC, co-bord,
// ProDash and other scripts. Rich text is Atlassian Document Format; search is the enhanced /search/jql
// with nextPageToken paging; users carry accountType and avatarUrls; errors use { errorMessages, errors }.
import { can, browseSql, issueSeenSql, permissionsIn, assertProject, peopleVisibleTo } from '../permissions.js';
import { currentViewer } from '../viewer.js';
import { Router } from 'express';
import { db, tx, now, HttpError, bus } from '../db.js';
import { authenticate } from '../auth.js';
import {
  ISSUE_TYPES, PRIORITIES, serializeUser, getIssueRow, createIssue, updateIssue, addComment, publicUrl,
} from '../issues.js';
import { adfToText } from '../adf.js';
import {
  fieldConfig, projectCustomFields, customKey, projectComponents, projectVersions, serializeComponent, serializeVersion,
  issueComponents, issueVersions, addLink, removeLink, RESOLUTIONS, screenModes,
} from '../fields.js';
import {
  serializeIssuesV3, parseFieldList, ALL_FIELDS, projectV3, allIssueTypes, issueTypeV3, issueTypeName, priorityName,
  priorityV3, statusV3, commentV3, fieldList, searchV3, STORY_POINTS_FIELD, SPRINT_FIELD, STATUS_CATEGORIES, FLAGGED_FIELD, SEVERITY_FIELD, customSchema,
} from '../jira3.js';
import { projectStatuses, transitionsFor, transitionForm } from '../workflows.js';
import { api as v2 } from './api.js';

export const v3 = Router();
v3.use(authenticate);

const userRow = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const getProject = (ref) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? OR id = ?').get(String(ref).toUpperCase(), Number(ref) || -1);
  if (!p) throw new HttpError(404, `No project could be found with key '${ref}'.`);
  return p;
};
const page = (values, req, extra = {}) => {
  const startAt = Math.max(Number(req.query.startAt) || 0, 0);
  const maxResults = Math.min(Math.max(Number(req.query.maxResults) || 50, 1), 1000);
  const slice = values.slice(startAt, startAt + maxResults);
  return { self: `${publicUrl()}${req.originalUrl}`, maxResults, startAt, total: values.length, isLast: startAt + slice.length >= values.length, values: slice, ...extra };
};

/** Jira v3 field values -> Trackr's internal field names. */
function fromV3Fields(fields = {}) {
  const out = { ...fields };
  if ('description' in out) out.description = adfToText(out.description);
  if ('issuetype' in out) out.issuetype = issueTypeName(out.issuetype);
  if ('priority' in out) out.priority = priorityName(out.priority);
  if (STORY_POINTS_FIELD in out) { out.storyPoints = out[STORY_POINTS_FIELD]; delete out[STORY_POINTS_FIELD]; }
  if (SPRINT_FIELD in out) {
    const v = out[SPRINT_FIELD];
    out.sprint = Array.isArray(v) ? (v.at(-1)?.id ?? v.at(-1) ?? null) : (v?.id ?? v);
    delete out[SPRINT_FIELD];
  }
  if ('environment' in out) out.environment = adfToText(out.environment);
  if (FLAGGED_FIELD in out) { out.flagged = out[FLAGGED_FIELD]; delete out[FLAGGED_FIELD]; }
  if (SEVERITY_FIELD in out) { out.severity = out[SEVERITY_FIELD]; delete out[SEVERITY_FIELD]; }
  if ('startdate' in out) { out.startDate = out.startdate; delete out.startdate; }
  // paragraph custom fields arrive as ADF
  for (const [k, v] of Object.entries(out)) if (k.startsWith('customfield_') && v && typeof v === 'object' && v.type === 'doc') out[k] = adfToText(v);
  return out;
}

/** Jira's `update` verbs: { labels: [{ add }, { remove }, { set }], comment: [{ add: { body } }], ... }. */
function applyUpdateOps(row, update = {}, fields, actorId) {
  for (const [field, ops] of Object.entries(update)) {
    if (!Array.isArray(ops)) continue;
    if (field === 'comment') {
      for (const op of ops) if (op.add) addComment(row, actorId, adfToText(op.add.body));
      continue;
    }
    if (field === 'labels') {
      let labels = fields.labels ?? JSON.parse(row.labels || '[]');
      for (const op of ops) {
        if (op.set) labels = op.set;
        if (op.add) labels = [...labels, op.add];
        if (op.remove) labels = labels.filter((l) => l !== op.remove);
      }
      fields.labels = labels;
      continue;
    }
    if (['components', 'fixVersions', 'versions'].includes(field)) {
      const current = { components: () => issueComponents(row.id), fixVersions: () => issueVersions(row.id, 'fix'), versions: () => issueVersions(row.id, 'affects') }[field]();
      let list = fields[field] ?? current.map((x) => ({ id: String(x.id) }));
      const same = (a, b) => (a.id != null && b.id != null ? String(a.id) === String(b.id) : String(a.name ?? '').toLowerCase() === String(b.name ?? current.find((c) => String(c.id) === String(b.id))?.name ?? '').toLowerCase());
      for (const op of ops) {
        if (op.set) list = op.set;
        if (op.add) list = [...list, op.add];
        if (op.remove) list = list.filter((x) => !same(op.remove, x) && !same(x, op.remove));
      }
      fields[field] = list;
      continue;
    }
    if (field === 'issuelinks') {
      // on this issue: outwardIssue = this <outward> that; inwardIssue = that <outward> this
      for (const op of ops) {
        if (op.add) {
          const other = op.add.outwardIssue ?? op.add.inwardIssue;
          const o = getIssueRow(other?.key ?? other?.id);
          if (op.add.outwardIssue) addLink(op.add.type, row.id, o.id, actorId); else addLink(op.add.type, o.id, row.id, actorId);
        }
        if (op.remove?.id) removeLink(op.remove.id, actorId);
      }
      continue;
    }
    const set = ops.find((o) => 'set' in o);
    if (set) Object.assign(fields, fromV3Fields({ [field]: set.set }));
  }
}

// ---------------- Server, myself, users ----------------
v3.get('/serverInfo', (_req, res) => res.json({
  baseUrl: publicUrl(), version: '1001.0.0-SNAPSHOT', versionNumbers: [1001, 0, 0], deploymentType: 'Cloud',
  buildNumber: 100000, serverTitle: 'Trackr', serverTime: now(),
}));
v3.get('/myself', (req, res) => res.json({ self: `${publicUrl()}/rest/api/3/user?accountId=${req.user.id}`, ...serializeUser(req.user), locale: req.user.language === 'es' ? 'es_ES' : 'en_US', groups: { size: 1, items: [] } }));

const searchUsers = (query, max, includeInactive = false) => {
  const viewer = currentViewer(); // a guest finds only the people of their projects
  return db.prepare(
    `SELECT * FROM users WHERE kind = 'person' AND (display_name LIKE ? OR email LIKE ?) ${includeInactive ? '' : 'AND active = 1'} ORDER BY display_name LIMIT ?`,
  ).all(`%${query ?? ''}%`, `%${query ?? ''}%`, viewer?.is_guest ? 100000 : Math.min(Number(max) || 50, 1000))
    .filter(peopleVisibleTo(viewer)).slice(0, Math.min(Number(max) || 50, 1000)).map(serializeUser);
};

v3.get('/user', (req, res) => {
  const u = userRow(Number(req.query.accountId) || -1);
  if (!u) throw new HttpError(404, `Specified user does not exist or you do not have required permissions`);
  res.json({ self: `${publicUrl()}/rest/api/3/user?accountId=${u.id}`, ...serializeUser(u) });
});
v3.get('/user/search', (req, res) => res.json(searchUsers(req.query.query ?? req.query.username, req.query.maxResults, true)));
v3.get('/users/search', (req, res) => res.json(searchUsers('', req.query.maxResults, true)));
v3.get('/users', (req, res) => res.json(searchUsers('', req.query.maxResults, true)));
// People who can be assigned: those who may work on the project's issues (permissions.js)
v3.get('/user/assignable/search', (req, res) => {
  let project = null;
  if (req.query.issueKey) project = db.prepare('SELECT * FROM projects WHERE id = ?').get(getIssueRow(req.query.issueKey).project_id);
  else if (req.query.project) project = getProject(req.query.project);
  if (project && !can(req.user, project, 'browse')) throw new HttpError(404, 'No project could be found.');
  const found = searchUsers(req.query.query ?? req.query.username, project ? 1000 : req.query.maxResults);
  const max = Math.min(Number(req.query.maxResults) || 50, 1000);
  res.json(project ? found.filter((u) => can(db.prepare('SELECT * FROM users WHERE id = ?').get(Number(u.accountId)), project, 'work')).slice(0, max) : found);
});
v3.get('/user/assignable/multiProjectSearch', (req, res) => res.json(searchUsers(req.query.query, req.query.maxResults)));
v3.get('/user/picker', (req, res) => {
  const users = searchUsers(req.query.query, req.query.maxResults);
  res.json({ users: users.map((u) => ({ accountId: u.accountId, displayName: u.displayName, html: u.displayName, avatarUrl: u.avatarUrls['24x24'] })), total: users.length, header: `Showing ${users.length} matching users` });
});

// Site admins can do everything; elsewhere it depends on the person's role in the project (permissions.js)
const GLOBAL_ONLY = new Set(['ADMINISTER', 'SYSTEM_ADMIN']);
// Jira's permission keys, and the project permission (permissions.js PERMISSIONS) each one is
const JIRA_PERMS = {
  BROWSE_PROJECTS: 'browse', VIEW_READONLY_WORKFLOW: 'browse', VIEW_VOTERS_AND_WATCHERS: 'browse', ADMINISTER_PROJECTS: 'admin',
  CREATE_ISSUES: 'createIssues', EDIT_ISSUES: 'editIssues', TRANSITION_ISSUES: 'transitionIssues', ASSIGN_ISSUES: 'assignIssues',
  ASSIGNABLE_USER: 'work', SCHEDULE_ISSUES: 'scheduleIssues', LINK_ISSUES: 'linkIssues', DELETE_ISSUES: 'deleteIssues',
  SET_ISSUE_SECURITY: 'setIssueSecurity', MANAGE_WATCHERS: 'manageWatchers', MANAGE_SPRINTS_PERMISSION: 'manageSprints',
  ADD_COMMENTS: 'addComments', EDIT_OWN_COMMENTS: 'editOwnComments', EDIT_ALL_COMMENTS: 'editAllComments',
  DELETE_OWN_COMMENTS: 'deleteOwnComments', DELETE_ALL_COMMENTS: 'deleteAllComments', CREATE_ATTACHMENTS: 'createAttachments',
  DELETE_OWN_ATTACHMENTS: 'deleteOwnAttachments', DELETE_ALL_ATTACHMENTS: 'deleteAllAttachments', WORK_ON_ISSUES: 'workOnIssues',
  EDIT_OWN_WORKLOGS: 'editOwnWorklogs', DELETE_OWN_WORKLOGS: 'editOwnWorklogs', EDIT_ALL_WORKLOGS: 'editAllWorklogs', DELETE_ALL_WORKLOGS: 'editAllWorklogs',
};
const NEEDS = (key) => JIRA_PERMS[key] ?? 'work';
v3.get('/mypermissions', (req, res) => {
  let projects;
  if (req.query.issueKey) projects = [db.prepare('SELECT * FROM projects WHERE id = ?').get(getIssueRow(req.query.issueKey).project_id)];
  else if (req.query.projectKey || req.query.projectId) projects = [getProject(req.query.projectKey ?? req.query.projectId)];
  else projects = db.prepare('SELECT * FROM projects').all(); // without a project: in any of them, as Jira answers
  const perms = projects.map((p) => permissionsIn(req.user, p));
  if (projects.length === 1 && !perms[0].browse) throw new HttpError(404, req.query.issueKey ? `Issue does not exist: ${req.query.issueKey}` : 'No project could be found.');
  const keys = String(req.query.permissions ?? '').split(',').map((k) => k.trim()).filter(Boolean);
  if (!keys.length) throw new HttpError(400, 'The permissions query parameter is required.');
  res.json({
    permissions: Object.fromEntries(keys.map((key, i) => [key, {
      id: String(i + 1), key, name: key.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()),
      type: GLOBAL_ONLY.has(key) ? 'GLOBAL' : 'PROJECT', description: '',
      havePermission: GLOBAL_ONLY.has(key) ? req.user.role === 'admin' : perms.some((p) => p[NEEDS(key)]),
    }])),
  });
});

// ---------------- Metadata ----------------
v3.get('/status', (_req, res) => res.json(db.prepare('SELECT * FROM statuses ORDER BY position').all().map(statusV3)));
v3.get('/status/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM statuses WHERE id = ? OR lower(name) = lower(?)').get(Number(req.params.id) || -1, req.params.id);
  if (!s) throw new HttpError(404, 'The status does not exist.');
  res.json(statusV3(s));
});
v3.get('/statuscategory', (_req, res) => res.json(Object.values(STATUS_CATEGORIES).map((c) => ({ self: `${publicUrl()}/rest/api/3/statuscategory/${c.id}`, ...c }))));
v3.get('/priority', (_req, res) => res.json(PRIORITIES.map(priorityV3)));
v3.get('/priority/search', (req, res) => res.json(page(PRIORITIES.map(priorityV3), req)));
v3.get('/issuetype', (_req, res) => res.json(allIssueTypes()));
v3.get('/issuetype/project', (_req, res) => res.json(allIssueTypes()));
v3.get('/issuetype/:id', (req, res) => {
  const name = ISSUE_TYPES[Number(req.params.id) - 1];
  if (!name) throw new HttpError(404, 'The issue type does not exist.');
  res.json(issueTypeV3(name));
});
v3.get('/field', (_req, res) => res.json(fieldList()));
v3.get('/label', (req, res) => {
  const seen = issueSeenSql(req.user, 'issues'); // labels of issues someone can't see stay out
  const rows = db.prepare(`SELECT DISTINCT j.value AS v FROM issues, json_each(issues.labels) j WHERE ${seen.sql} ORDER BY v`).all(...seen.params);
  res.json(page(rows.map((r) => r.v), req));
});

// ---------------- Projects ----------------
v3.get('/project', (req, res) => res.json(db.prepare('SELECT * FROM projects ORDER BY name').all().filter((p) => can(req.user, p, 'browse')).map((p) => projectV3(p))));
v3.get('/project/search', (req, res) => {
  const q = String(req.query.query ?? '').toLowerCase();
  const keys = req.query.keys ? [].concat(req.query.keys).flatMap((k) => String(k).split(',')).map((k) => k.toUpperCase()) : null;
  let rows = db.prepare('SELECT * FROM projects').all()
    .filter((p) => can(req.user, p, 'browse'))
    .filter((p) => (!q || p.name.toLowerCase().includes(q) || p.key.toLowerCase().includes(q)) && (!keys || keys.includes(p.key)));
  const order = String(req.query.orderBy ?? 'key');
  const desc = order.startsWith('-');
  const col = order.replace(/^[+-]/, '');
  rows.sort((a, b) => String(col === 'name' ? a.name : a.key).localeCompare(String(col === 'name' ? b.name : b.key)) * (desc ? -1 : 1));
  const withTypes = String(req.query.expand ?? '').includes('issueTypes');
  res.json(page(rows.map((p) => projectV3(p, { withIssueTypes: withTypes })), req, { nextPage: undefined }));
});
v3.get('/project/:key', (req, res) => res.json(projectV3(getProject(req.params.key))));
v3.get('/project/:key/statuses', (req, res) => {
  const p = getProject(req.params.key);
  res.json(allIssueTypes().map((t) => ({ self: t.self, id: t.id, name: t.name, subtask: t.subtask, statuses: projectStatuses(p.id, t.name).map(statusV3) })));
});

// Create metadata (what SparkyTC and similar tools call before creating an issue)
const createFields = (type, project) => {
  const cfg = Object.fromEntries(fieldConfig(project).map((x) => [x.id, x]));
  // the project's Create screen for this issue type (Fields → Screens): 'view' fields are left out, like Jira
  const modes = screenModes(project);
  const uses = (id) => ['optional', 'required'].includes(modes[id]?.[type]);
  const req = (id) => modes[id]?.[type] === 'required';
  const f = {
    summary: { required: true, schema: { type: 'string', system: 'summary' }, name: 'Summary', key: 'summary', hasDefaultValue: false, operations: ['set'] },
    issuetype: { required: true, schema: { type: 'issuetype', system: 'issuetype' }, name: 'Issue Type', key: 'issuetype', hasDefaultValue: false, operations: [], allowedValues: [issueTypeV3(type)] },
    project: { required: true, schema: { type: 'project', system: 'project' }, name: 'Project', key: 'project', hasDefaultValue: false, operations: ['set'] },
    description: { required: req('description'), schema: { type: 'string', system: 'description' }, name: 'Description', key: 'description', hasDefaultValue: false, operations: ['set'] },
    reporter: { required: false, schema: { type: 'user', system: 'reporter' }, name: 'Reporter', key: 'reporter', hasDefaultValue: true, operations: ['set'] },
    assignee: { required: req('assignee'), schema: { type: 'user', system: 'assignee' }, name: 'Assignee', key: 'assignee', hasDefaultValue: false, operations: ['set'] },
    priority: { required: false, schema: { type: 'priority', system: 'priority' }, name: 'Priority', key: 'priority', hasDefaultValue: true, operations: ['set'], allowedValues: PRIORITIES.map(priorityV3), defaultValue: priorityV3('Medium') },
    labels: { required: false, schema: { type: 'array', items: 'string', system: 'labels' }, name: 'Labels', key: 'labels', hasDefaultValue: false, operations: ['add', 'set', 'remove'] },
    duedate: { required: false, schema: { type: 'date', system: 'duedate' }, name: 'Due date', key: 'duedate', hasDefaultValue: false, operations: ['set'] },
    parent: { required: type === 'Subtask', schema: { type: 'issuelink', system: 'parent' }, name: 'Parent', key: 'parent', hasDefaultValue: false, operations: ['set'] },
    [STORY_POINTS_FIELD]: { required: false, schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float', customId: 10016 }, name: 'Story Points', key: STORY_POINTS_FIELD, hasDefaultValue: false, operations: ['set'] },
    [SPRINT_FIELD]: { required: false, schema: { type: 'array', items: 'json', custom: 'com.pyxis.greenhopper.jira:gh-sprint', customId: 10020 }, name: 'Sprint', key: SPRINT_FIELD, hasDefaultValue: false, operations: ['set'] },
    [SEVERITY_FIELD]: { required: req('severity'), schema: { type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select', customId: 10200 }, name: 'Severity', key: SEVERITY_FIELD, hasDefaultValue: false, operations: ['set'], allowedValues: cfg.severity.options.map((o) => ({ value: o, id: o })) },
    components: { required: req('components'), schema: { type: 'array', items: 'component', system: 'components' }, name: 'Components', key: 'components', hasDefaultValue: false, operations: ['add', 'set', 'remove'], allowedValues: projectComponents(project.id).map(serializeComponent) },
    fixVersions: { required: req('fixVersions'), schema: { type: 'array', items: 'version', system: 'fixVersions' }, name: 'Fix versions', key: 'fixVersions', hasDefaultValue: false, operations: ['set', 'add', 'remove'], allowedValues: projectVersions(project.id).map(serializeVersion) },
    versions: { required: req('versions'), schema: { type: 'array', items: 'version', system: 'versions' }, name: 'Affects versions', key: 'versions', hasDefaultValue: false, operations: ['set', 'add', 'remove'], allowedValues: projectVersions(project.id).map(serializeVersion) },
    environment: { required: req('environment'), schema: { type: 'string', system: 'environment' }, name: 'Environment', key: 'environment', hasDefaultValue: false, operations: ['set'] },
    startdate: { required: req('startDate'), schema: { type: 'date', system: 'startdate' }, name: 'Start date', key: 'startdate', hasDefaultValue: false, operations: ['set'] },
    timetracking: { required: req('timetracking'), schema: { type: 'timetracking', system: 'timetracking' }, name: 'Time tracking', key: 'timetracking', hasDefaultValue: false, operations: ['set', 'edit'] },
    [FLAGGED_FIELD]: { required: false, schema: { type: 'array', items: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:multicheckboxes', customId: 10021 }, name: 'Flagged', key: FLAGGED_FIELD, hasDefaultValue: false, operations: ['add', 'set', 'remove'], allowedValues: [{ value: 'Impediment', id: '10019' }] },
    issuelinks: { required: false, schema: { type: 'array', items: 'issuelinks', system: 'issuelinks' }, name: 'Linked Issues', key: 'issuelinks', hasDefaultValue: false, operations: ['add', 'copy'] },
  };
  const ids = { [SEVERITY_FIELD]: 'severity', components: 'components', fixVersions: 'fixVersions', versions: 'versions', environment: 'environment', startdate: 'startDate', timetracking: 'timetracking', [FLAGGED_FIELD]: 'flagged', issuelinks: 'issuelinks', priority: 'priority', labels: 'labels', duedate: 'duedate', [STORY_POINTS_FIELD]: 'storyPoints' };
  for (const [k, id] of Object.entries({ ...ids, description: 'description', assignee: 'assignee' })) if (!uses(id)) delete f[k];
  for (const c of projectCustomFields(project.id)) {
    if (!uses(customKey(c.id))) continue;
    const opts = JSON.parse(c.options);
    f[customKey(c.id)] = { required: req(customKey(c.id)), schema: customSchema(c), name: c.name, key: customKey(c.id), hasDefaultValue: false, operations: ['set'],
      ...(opts.length && ['select', 'multiselect'].includes(c.type) ? { allowedValues: opts.map((o) => ({ value: o, id: o })) } : {}) };
  }
  return Object.entries(f).map(([fieldId, v]) => ({ fieldId, ...v }));
};
v3.get('/issue/createmeta/:key/issuetypes', (req, res) => {
  assertProject(req.user, getProject(req.params.key), 'createIssues');
  const p = page(allIssueTypes(), req);
  res.json({ maxResults: p.maxResults, startAt: p.startAt, total: p.total, issueTypes: p.values });
});
v3.get('/issue/createmeta/:key/issuetypes/:typeId', (req, res) => {
  const project = getProject(req.params.key);
  assertProject(req.user, project, 'createIssues');
  const type = ISSUE_TYPES[Number(req.params.typeId) - 1];
  if (!type) throw new HttpError(404, 'The issue type does not exist.');
  const p = page(createFields(type, project), req);
  res.json({ maxResults: p.maxResults, startAt: p.startAt, total: p.total, fields: p.values, results: p.values });
});
v3.get('/issue/createmeta', (req, res) => {
  const keys = req.query.projectKeys ? String(req.query.projectKeys).split(',') : null;
  // only projects this person may create issues in, as in Jira
  const projects = db.prepare('SELECT * FROM projects ORDER BY key').all().filter((p) => (!keys || keys.includes(p.key)) && can(req.user, p, 'createIssues'));
  const withFields = String(req.query.expand ?? '').includes('fields');
  res.json({
    expand: 'projects',
    projects: projects.map((p) => ({
      ...projectV3(p, { withIssueTypes: false }),
      issuetypes: ISSUE_TYPES.map((t) => ({ ...issueTypeV3(t), ...(withFields ? { fields: Object.fromEntries(createFields(t, p).map((f) => [f.fieldId, f])) } : {}) })),
    })),
  });
});

// ---------------- Issues ----------------
v3.post('/issue', (req, res) => {
  const fields = fromV3Fields(req.body?.fields ?? {});
  let reporterId = req.user.id;
  if (fields.reporter) {
    const ref = fields.reporter.accountId ?? fields.reporter.id ?? fields.reporter;
    const u = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(Number(ref) || -1);
    if (!u) throw new HttpError(400, '', { reporter: 'Specify a valid value for reporter' });
    reporterId = u.id;
  }
  delete fields.reporter;
  if (!fields.summary) throw new HttpError(400, '', { summary: 'You must specify a summary of the issue.' });
  if (!fields.project) throw new HttpError(400, '', { project: 'Specify a valid project ID or key' });
  const row = tx(() => {
    const created = createIssue(fields, reporterId);
    if (req.body?.update) {
      const extra = {};
      applyUpdateOps(created, req.body.update, extra, req.user.id);
      if (Object.keys(extra).length) return updateIssue(created.id, extra, req.user.id);
    }
    return created;
  });
  res.status(201).json({ id: String(row.id), key: row.key, self: `${publicUrl()}/rest/api/3/issue/${row.id}` });
});

v3.post('/issue/bulk', (req, res) => {
  const issues = [], errors = [];
  (req.body?.issueUpdates ?? []).forEach((u, i) => {
    try {
      const row = createIssue(fromV3Fields(u.fields ?? {}), req.user.id);
      issues.push({ id: String(row.id), key: row.key, self: `${publicUrl()}/rest/api/3/issue/${row.id}` });
    } catch (e) {
      errors.push({ status: e.status ?? 500, elementErrors: { errorMessages: [e.message], errors: e.errors ?? {} }, failedElementNumber: i });
    }
  });
  res.status(201).json({ issues, errors });
});

// Before /issue/:key, which would otherwise take "picker" as a key
v3.get('/issue/picker', (req, res) => {
  const q = String(req.query.query ?? '').trim();
  const seen = issueSeenSql(req.user, 'issues');
  const rows = db.prepare(`SELECT * FROM issues WHERE (key LIKE ? OR summary LIKE ?) AND ${seen.sql} ORDER BY updated_at DESC LIMIT 20`).all(`${q.toUpperCase()}%`, `%${q}%`, ...seen.params);
  res.json({ sections: [{ label: 'History Search', id: 'hs', issues: rows.map((r) => ({ id: r.id, key: r.key, keyHtml: r.key, summary: r.summary, summaryText: r.summary, img: '' })) }] });
});

v3.get('/issue/:key', (req, res) => {
  const row = getIssueRow(req.params.key);
  const [issue] = serializeIssuesV3([row], { fields: parseFieldList(req.query.fields, ['*all']), expand: req.query.expand });
  res.json(issue);
});

v3.put('/issue/:key', (req, res) => {
  const row = getIssueRow(req.params.key);
  tx(() => {
    const fields = fromV3Fields(req.body?.fields ?? {});
    applyUpdateOps(row, req.body?.update, fields, req.user.id);
    if (Object.keys(fields).length) updateIssue(row.id, fields, req.user.id);
  });
  if (req.query.returnIssue === 'true') return res.json(serializeIssuesV3([getIssueRow(row.id)])[0]);
  res.status(204).end();
});

v3.put('/issue/:key/assignee', (req, res) => {
  const ref = req.body?.accountId;
  // accountId "-1" means the project's default assignee in Jira; Trackr has none, so it unassigns
  updateIssue(req.params.key, { assignee: ref == null || ref === '-1' ? null : ref }, req.user.id);
  res.status(204).end();
});

v3.get('/issue/:key/transitions', (req, res) => {
  const row = getIssueRow(req.params.key);
  res.json({
    expand: 'transitions',
    transitions: transitionsFor(row, req.user).map((t) => {
      const form = transitionForm(t, row.project_id);
      return {
        id: String(t.id), name: t.name, to: statusV3(t.to), hasScreen: form.hasScreen, isGlobal: true, isInitial: false,
        isAvailable: true, isConditional: !!(t.rules.conditions.assignee || t.rules.conditions.reporter || t.rules.conditions.role || t.rules.conditions.groups.length || t.rules.conditions.subtasksDone), isLooped: false,
        ...(String(req.query.expand ?? '').includes('transitions.fields') ? { fields: Object.fromEntries(Object.entries(form.fields).map(([k, f]) => [k, { required: f.required, name: f.name, key: k }])) } : {}),
      };
    }),
  });
});
v3.post('/issue/:key/transitions', (req, res) => {
  const row = getIssueRow(req.params.key);
  const t = req.body?.transition;
  if (!t?.id) throw new HttpError(400, 'Transition id must be specified.');
  const target = db.prepare('SELECT * FROM statuses WHERE id = ?').get(Number(t.id) || -1);
  if (!target || !transitionsFor(row, null).some((x) => x.id === target.id)) throw new HttpError(400, `Transition id '${t.id}' is not valid for this issue.`);
  tx(() => {
    const fields = fromV3Fields(req.body?.fields ?? {});
    // a comment sent with the move is written after it, and counts for a transition that requires one
    const { comment, ...update } = req.body?.update ?? {};
    const text = (comment ?? []).map((op) => (op.add ? adfToText(op.add.body) : '')).filter(Boolean).join('\n\n');
    applyUpdateOps(row, update, fields, req.user.id);
    updateIssue(row.id, { ...fields, status: target.id, ...(text ? { __comment: text } : {}) }, req.user.id);
  });
  res.status(204).end();
});

// Comments (bodies in ADF)
v3.get('/issue/:key/comment', (req, res) => {
  const row = getIssueRow(req.params.key);
  const desc = String(req.query.orderBy ?? 'created').startsWith('-');
  const all = db.prepare(`SELECT * FROM comments WHERE issue_id = ? ORDER BY created_at ${desc ? 'DESC' : 'ASC'}, id ${desc ? 'DESC' : 'ASC'}`).all(row.id);
  const startAt = Math.max(Number(req.query.startAt) || 0, 0);
  const maxResults = Math.min(Math.max(Number(req.query.maxResults) || 5000, 1), 5000);
  res.json({ startAt, maxResults, total: all.length, comments: all.slice(startAt, startAt + maxResults).map(commentV3) });
});
v3.post('/issue/:key/comment', (req, res) => {
  const row = getIssueRow(req.params.key);
  res.status(201).json(commentV3(addComment(row, req.user.id, adfToText(req.body?.body))));
});
v3.get('/issue/:key/comment/:id', (req, res) => {
  const row = getIssueRow(req.params.key);
  const c = db.prepare('SELECT * FROM comments WHERE id = ? AND issue_id = ?').get(Number(req.params.id), row.id);
  if (!c) throw new HttpError(404, 'Can not find a comment for the id.');
  res.json(commentV3(c));
});
// Edit/delete reuse the v2 handlers after converting the body to text
const adfBodyToText = (req, _res, next) => { if (req.body?.body !== undefined) req.body.body = adfToText(req.body.body); next(); };
v3.put('/issue/:key/comment/:id', adfBodyToText, (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (v2comment) => json(commentV3(db.prepare('SELECT * FROM comments WHERE id = ?').get(Number(v2comment.id))));
  next();
});

// Remote links (e.g. "Test case in SparkyTC", "Board in co-bord")
const remoteLinkV3 = (l) => ({
  id: l.id, self: `${publicUrl()}/rest/api/3/issue/${l.issue_id}/remotelink/${l.id}`, globalId: l.global_id ?? undefined,
  application: l.application ? JSON.parse(l.application) : {}, relationship: 'mentioned in',
  object: { url: l.url, title: l.title, summary: l.summary ?? undefined, icon: {} },
});
v3.get('/issue/:key/remotelink', (req, res) => {
  const row = getIssueRow(req.params.key);
  const rows = db.prepare(`SELECT * FROM remote_links WHERE issue_id = ? ${req.query.globalId ? 'AND global_id = ?' : ''} ORDER BY id`)
    .all(row.id, ...(req.query.globalId ? [req.query.globalId] : []));
  res.json(rows.map(remoteLinkV3));
});
v3.post('/issue/:key/remotelink', (req, res) => {
  const row = getIssueRow(req.params.key);
  const { globalId = null, object = {}, application = null } = req.body ?? {};
  if (!object.url || !object.title) throw new HttpError(400, '', { object: 'The remote link object must have a url and a title.' });
  if (!/^https?:\/\//i.test(object.url)) throw new HttpError(400, '', { url: 'Only http and https links are allowed.' });
  const existing = globalId && db.prepare('SELECT * FROM remote_links WHERE issue_id = ? AND global_id = ?').get(row.id, globalId);
  if (existing) {
    db.prepare('UPDATE remote_links SET url = ?, title = ?, summary = ?, application = ? WHERE id = ?')
      .run(object.url, object.title, object.summary ?? null, application ? JSON.stringify(application) : null, existing.id);
    return res.status(200).json({ id: existing.id, self: remoteLinkV3(existing).self });
  }
  const info = db.prepare('INSERT INTO remote_links (issue_id, global_id, url, title, summary, application, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(row.id, globalId, object.url, object.title, object.summary ?? null, application ? JSON.stringify(application) : null, req.user.id, now());
  db.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').run(now(), row.id);
  bus.emit('remotelink_created', { issueId: row.id, actorId: req.user.id, link: { url: object.url, title: object.title } });
  res.status(201).json({ id: Number(info.lastInsertRowid), self: `${publicUrl()}/rest/api/3/issue/${row.id}/remotelink/${info.lastInsertRowid}` });
});
v3.delete('/issue/:key/remotelink/:id', (req, res) => {
  const row = getIssueRow(req.params.key);
  const info = db.prepare('DELETE FROM remote_links WHERE id = ? AND issue_id = ?').run(Number(req.params.id), row.id);
  if (!info.changes) throw new HttpError(404, 'Remote link not found.');
  res.status(204).end();
});
v3.delete('/issue/:key/remotelink', (req, res) => {
  const row = getIssueRow(req.params.key);
  db.prepare('DELETE FROM remote_links WHERE issue_id = ? AND global_id = ?').run(row.id, String(req.query.globalId ?? ''));
  res.status(204).end();
});

v3.get('/issue/:key/changelog', (req, res) => {
  const row = getIssueRow(req.params.key);
  const [issue] = serializeIssuesV3([row], { fields: new Set(), expand: 'changelog' });
  res.json(page(issue.changelog.histories, req));
});

v3.get('/issue/:key/watchers', (req, res) => {
  const row = getIssueRow(req.params.key);
  const watchers = db.prepare('SELECT u.* FROM watchers w JOIN users u ON u.id = w.user_id WHERE w.issue_id = ?').all(row.id).map(serializeUser);
  res.json({ self: `${publicUrl()}/rest/api/3/issue/${row.key}/watchers`, isWatching: watchers.some((w) => w.accountId === String(req.user.id)), watchCount: watchers.length, watchers });
});
v3.post('/issue/:key/watchers', (req, res) => {
  const row = getIssueRow(req.params.key);
  // Jira's body is the accountId as a bare JSON string
  const ref = typeof req.body === 'string' ? req.body : req.body?.accountId;
  const id = Number(ref) || req.user.id;
  if (!userRow(id)) throw new HttpError(404, 'The user does not exist.');
  db.prepare('INSERT OR IGNORE INTO watchers (issue_id, user_id) VALUES (?, ?)').run(row.id, id);
  res.status(204).end();
});

// ---------------- Search ----------------
function enhancedSearch(req, res, b) {
  const startAt = b.nextPageToken ? Number(Buffer.from(String(b.nextPageToken), 'base64url').toString()) || 0 : 0;
  const maxResults = Math.min(Math.max(Number(b.maxResults) || 50, 1), 5000);
  const r = searchV3({ jql: b.jql, fields: b.fields, expand: Array.isArray(b.expand) ? b.expand.join(',') : b.expand, startAt, maxResults, userId: req.user.id });
  res.json({
    issues: r.issues,
    isLast: !r.more,
    ...(r.more ? { nextPageToken: Buffer.from(String(startAt + maxResults)).toString('base64url') } : {}),
  });
}
v3.post('/search/jql', (req, res) => enhancedSearch(req, res, req.body ?? {}));
v3.get('/search/jql', (req, res) => enhancedSearch(req, res, req.query));
v3.post('/search/approximate-count', (req, res) => res.json({ count: searchV3({ jql: req.body?.jql, maxResults: 0, userId: req.user.id }).count() }));

// The older offset-paged search, which Jira Cloud has retired but many scripts still call
function legacySearch(req, res, b) {
  const startAt = Math.max(Number(b.startAt) || 0, 0);
  const maxResults = Math.min(Math.max(Number(b.maxResults) || 50, 0), 1000);
  const r = searchV3({ jql: b.jql, fields: b.fields, expand: b.expand, startAt, maxResults, userId: req.user.id, defaultFields: ['*navigable'] });
  res.json({ expand: 'schema,names', startAt, maxResults, total: r.count(), issues: r.issues });
}
v3.get('/search', (req, res) => legacySearch(req, res, req.query));
v3.post('/search', (req, res) => legacySearch(req, res, req.body ?? {}));

// Everything else (filters, delete issue, comment delete, attachments...) behaves as in v2
v3.use(v2);

export { ALL_FIELDS };
