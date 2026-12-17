// Per-project permissions. Each project has an access level and members with a role:
//   open     everyone signed in works on its issues (Trackr's behaviour before permissions existed)
//   limited  everyone sees its issues and comments; only members change them
//   private  only members see it at all
// Roles: viewer (sees, comments), member (also creates and changes issues), admin (also the project's settings and
// members). A role can be given to a person or to a group (groups.js): a group's role reaches everyone in it and in
// the teams and groups inside it, so giving an org a role gives it to all its teams. Someone's role is the highest of
// all of these. The project lead is always an admin of it; site admins and built-in app accounts can do everything.
// A project someone may not see answers 404, as if it didn't exist, so private keys and titles don't leak.
import { Router } from 'express';
import { db, HttpError } from './db.js';
import { authenticate } from './auth.js';
import { serializeUser } from './issues.js';
import { requestCache } from './viewer.js';

export const ACCESS_LEVELS = ['open', 'limited', 'private'];
const RANK = { viewer: 1, member: 2, admin: 3 };
const DEFAULT_ROLE = { open: 'member', limited: 'viewer', private: null };

/** SQL for the ids of the groups someone is in (one ? = user id): directly, and every group those sit inside. */
export const USER_GROUPS = `WITH RECURSIVE ug(id) AS (SELECT group_id FROM group_members WHERE user_id = ?
  UNION SELECT g.parent_id FROM groups g JOIN ug ON g.id = ug.id WHERE g.parent_id IS NOT NULL) SELECT id FROM ug`;

const isSuper = (user) => user && (user.role === 'admin' || user.kind === 'app');

/** Someone's role in a project: admin, member, viewer, or null when they may not see it. */
export function projectRole(user, project) {
  if (!user || !project) return null;
  if (isSuper(user) || project.lead_id === user.id) return 'admin';
  const roles = [
    db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(project.id, user.id)?.role,
    ...db.prepare(`SELECT role FROM project_group_roles WHERE project_id = ? AND group_id IN (${USER_GROUPS})`).all(project.id, user.id).map((r) => r.role),
    // guests get nothing by default: only the projects, and groups, they've been given
    user.is_guest ? null : DEFAULT_ROLE[project.access ?? 'open'],
  ];
  return roles.reduce((best, r) => ((RANK[r] ?? 0) > (RANK[best] ?? 0) ? r : best), null);
}

// ---------------- permission schemes ----------------
// What each role may do in a project, finer than viewer / member / admin: each permission has the least role that
// has it (viewers and up, members and up, or admins only), set in Project settings → Permissions. The defaults are
// what Trackr has always done. Project admins (and Trackr admins and app accounts) always have every permission.
export const PERMISSIONS = [
  { key: 'createIssues', group: 'Issues', name: 'Create issues', default: 'member' },
  { key: 'editIssues', group: 'Issues', name: 'Edit issues', about: 'Summary, description and fields', default: 'member' },
  { key: 'transitionIssues', group: 'Issues', name: 'Move issues through the workflow', about: 'Change status (the workflow\'s rules still apply)', default: 'member' },
  { key: 'assignIssues', group: 'Issues', name: 'Assign issues', default: 'member' },
  { key: 'scheduleIssues', group: 'Issues', name: 'Rank issues and plan them into sprints', default: 'member' },
  { key: 'linkIssues', group: 'Issues', name: 'Link issues', default: 'member' },
  { key: 'deleteOwnIssues', group: 'Issues', name: 'Delete issues they reported', default: 'member' },
  { key: 'deleteIssues', group: 'Issues', name: 'Delete any issue', default: 'admin' },
  { key: 'setIssueSecurity', group: 'Issues', name: 'Set security levels', about: 'Only levels they are in', default: 'member' },
  { key: 'manageWatchers', group: 'Issues', name: 'Add and remove other watchers', default: 'admin' },
  { key: 'manageSprints', group: 'Sprints', name: 'Create, start and complete sprints', default: 'member' },
  { key: 'addComments', group: 'Comments', name: 'Add comments', default: 'viewer' },
  { key: 'editOwnComments', group: 'Comments', name: 'Edit their own comments', default: 'viewer' },
  { key: 'editAllComments', group: 'Comments', name: "Edit anyone's comments", default: 'admin' },
  { key: 'deleteOwnComments', group: 'Comments', name: 'Delete their own comments', default: 'viewer' },
  { key: 'deleteAllComments', group: 'Comments', name: "Delete anyone's comments", default: 'admin' },
  { key: 'createAttachments', group: 'Attachments', name: 'Attach files', default: 'member' },
  { key: 'deleteOwnAttachments', group: 'Attachments', name: 'Delete files they attached', default: 'member' },
  { key: 'deleteAllAttachments', group: 'Attachments', name: "Delete anyone's files", default: 'admin' },
  { key: 'workOnIssues', group: 'Time tracking', name: 'Log work', default: 'member' },
  { key: 'editOwnWorklogs', group: 'Time tracking', name: 'Edit and delete their own work log', default: 'member' },
  { key: 'editAllWorklogs', group: 'Time tracking', name: "Edit and delete anyone's work log", default: 'admin' },
  { key: 'manageTestCases', group: 'Tests', name: 'Create, edit and delete test cases', about: 'Also suites, sections and shared steps. Everyone who can see the project can read them and run tests', default: 'member' },
];
const PERM_KEYS = new Set(PERMISSIONS.map((p) => p.key));
export const PERMISSION_ROLES = ['viewer', 'member', 'admin'];
/** The project's scheme: { permission: least role }, defaults filled in. */
export function permissionScheme(project) {
  let stored = {};
  try { stored = JSON.parse(project?.permission_scheme || '{}'); } catch { /* defaults */ }
  return Object.fromEntries(PERMISSIONS.map((p) => [p.key, PERMISSION_ROLES.includes(stored[p.key]) ? stored[p.key] : p.default]));
}
/** Named people and groups given a permission on top of the roles: { permission: ["user:7", "group:3"] }. */
export function permissionGrants(project) {
  let g = {};
  try { g = JSON.parse(project?.permission_grants || '{}'); } catch { /* none */ }
  return Object.fromEntries(Object.entries(g).filter(([k, v]) => PERM_KEYS.has(k) && Array.isArray(v)));
}
function grantedTo(user, project, key) {
  const list = permissionGrants(project)[key];
  if (!list?.length) return false;
  if (list.includes(`user:${user.id}`)) return true;
  const groups = list.filter((x) => x.startsWith('group:'));
  if (!groups.length) return false;
  const cache = requestCache('userGroups');
  if (!cache.has(user.id)) cache.set(user.id, new Set(db.prepare(USER_GROUPS).all(user.id).map((g) => `group:${g.id}`)));
  return groups.some((g) => cache.get(user.id).has(g));
}
export function hasPermission(user, project, key) {
  if (isSuper(user)) return true;
  const role = projectRole(user, project);
  if (!role) return false; // a grant never lets in someone who can't see the project
  if (role === 'admin') return true;
  // guests never get more than viewers of a scheme's admin-only permissions, like everyone else (unless named)
  return RANK[role] >= RANK[permissionScheme(project)[key] ?? 'admin'] || grantedTo(user, project, key);
}
const PERM_TEXT = Object.fromEntries(PERMISSIONS.map((p) => [p.key, p.name.toLowerCase()]));
/** Throws 403 (or 404 when they can't see the project) unless someone has a permission in it. */
export function assertPermission(user, project, key, message) {
  if (!project) return;
  if (!can(user, project, 'browse')) throw new HttpError(404, `No project could be found with key '${project.key}'.`);
  if (!hasPermission(user, project, key)) throw new HttpError(403, message ?? `You don't have permission to ${PERM_TEXT[key]} in ${project.key}. A project admin can change who may in Project settings → Permissions.`);
}

/** The permissions an edit of these fields needs: assignee, status, security level and sprint have their own. */
export function editNeeds(keys) {
  const needs = new Set(keys.map((k) => (k === 'assignee' ? 'assignIssues' : k === 'status' ? 'transitionIssues' : k === 'security' ? 'setIssueSecurity' : k === 'sprint' || k === 'customfield_10020' ? 'scheduleIssues' : 'editIssues')));
  if (!needs.size) needs.add('editIssues');
  return needs;
}

/** browse: see it · comment · work: create and change issues · admin: settings and members · or a scheme permission */
export function can(user, project, action) {
  const role = projectRole(user, project);
  if (!role) return false;
  if (PERM_KEYS.has(action)) return hasPermission(user, project, action);
  if (action === 'browse') return true;
  if (action === 'comment') return hasPermission(user, project, 'addComments');
  if (action === 'work') return RANK[role] >= RANK.member;
  if (action === 'admin') return role === 'admin';
  return false;
}
export const permissionsIn = (user, project) => {
  const role = projectRole(user, project);
  return {
    role, browse: !!role, comment: !!role && hasPermission(user, project, 'addComments'), work: (RANK[role] ?? 0) >= RANK.member, admin: role === 'admin',
    // each scheme permission, for the screens to show only what someone may do
    ...(role ? Object.fromEntries(PERMISSIONS.map((p) => [p.key, hasPermission(user, project, p.key)])) : {}),
  };
};
/** Changing or deleting a comment, work log or file: their own, or anyone's, by the scheme. */
export function assertOwnOrAll(user, project, authorId, own, all, what) {
  const key = authorId === user.id ? own : all;
  if (!hasPermission(user, project, key)) throw new HttpError(403, authorId === user.id ? `You don't have permission to ${PERM_TEXT[own]} in ${project.key}.` : `You can only change your own ${what} in ${project.key}.`);
}

/** SQL limiting a project id column to the projects someone may see: { sql, params }. */
export function browseSql(user, col = 'i.project_id') {
  if (isSuper(user)) return { sql: '1=1', params: [] };
  if (!user) return { sql: '1=0', params: [] };
  return {
    sql: `${col} IN (SELECT id FROM projects WHERE ${user.is_guest ? '0' : "access != 'private'"} OR lead_id = ? OR id IN (SELECT project_id FROM project_members WHERE user_id = ?)
      OR id IN (SELECT project_id FROM project_group_roles WHERE group_id IN (${USER_GROUPS})))`,
    params: [user.id, user.id, user.id],
  };
}
export function canBrowseIssueId(user, issueId) {
  const row = db.prepare('SELECT id, project_id, security_level_id, reporter_id, assignee_id FROM issues WHERE id = ?').get(issueId);
  return !!row && canSeeIssue(user, row);
}

// ---------------- issue security levels (securityLevels.js) ----------------
// An issue can carry one of its project's security levels; then only the level's members see it, on top of being
// able to see the project. Members are people, groups, everyone with at least a project role (viewer, member or
// admin), the issue's reporter, or its assignee. Project admins, Trackr admins and app accounts always see them, so
// nothing can be locked away from the people who run the project.
db.exec(`
CREATE TABLE IF NOT EXISTS security_levels (
  id          INTEGER PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position    INTEGER NOT NULL DEFAULT 0,
  is_default  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, name)
);
CREATE TABLE IF NOT EXISTS security_level_members (
  level_id INTEGER NOT NULL REFERENCES security_levels(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL CHECK (kind IN ('user','group','role','reporter','assignee')),
  ref      TEXT NOT NULL DEFAULT '',   -- user id, group id, or the least role (viewer, member, admin)
  PRIMARY KEY (level_id, kind, ref)
);
`);
try { db.exec('ALTER TABLE issues ADD COLUMN security_level_id INTEGER REFERENCES security_levels(id) ON DELETE SET NULL'); } catch { /* there already */ }

/**
 * The levels someone sees outright, and those they see only on issues they reported or are assigned:
 * { all: Set, asReporter: Set, asAssignee: Set }. Worked out once per request.
 */
export function visibleLevels(user) {
  const cache = requestCache('securityLevels');
  const key = user?.id ?? 0;
  if (cache.has(key)) return cache.get(key);
  const out = { all: new Set(), asReporter: new Set(), asAssignee: new Set() };
  if (user) {
    const groups = new Set(db.prepare(USER_GROUPS).all(user.id).map((g) => String(g.id)));
    const roles = new Map();
    const roleIn = (pid) => { if (!roles.has(pid)) roles.set(pid, projectRole(user, projectById(pid))); return roles.get(pid); };
    for (const l of db.prepare('SELECT id, project_id FROM security_levels').all()) {
      const role = roleIn(l.project_id);
      if (!role) continue;
      if (role === 'admin') { out.all.add(l.id); continue; }
      for (const m of db.prepare('SELECT kind, ref FROM security_level_members WHERE level_id = ?').all(l.id)) {
        if ((m.kind === 'user' && m.ref === String(user.id)) || (m.kind === 'group' && groups.has(m.ref))
          || (m.kind === 'role' && (RANK[role] ?? 0) >= (RANK[m.ref] ?? 9))) out.all.add(l.id);
        if (m.kind === 'reporter') out.asReporter.add(l.id);
        if (m.kind === 'assignee') out.asAssignee.add(l.id);
      }
    }
  }
  cache.set(key, out);
  return out;
}
export const clearLevelCache = () => requestCache('securityLevels').clear();

/** Whether someone sees this issue: its project, and its security level if it has one. */
export function canSeeIssue(user, issue) {
  if (!issue || !can(user, projectById(issue.project_id), 'browse')) return false;
  return canPassLevel(user, issue);
}
/** The security level part alone (the project is checked elsewhere). */
export function canPassLevel(user, issue) {
  if (issue.security_level_id == null || isSuper(user)) return true;
  const v = visibleLevels(user);
  return v.all.has(issue.security_level_id)
    || (v.asReporter.has(issue.security_level_id) && issue.reporter_id === user?.id)
    || (v.asAssignee.has(issue.security_level_id) && issue.assignee_id === user?.id);
}
/** SQL keeping issues (alias `a`) whose security level someone may see: { sql, params }. */
export function issueLevelSql(user, a = 'i') {
  if (isSuper(user)) return { sql: '1=1', params: [] };
  const v = visibleLevels(user);
  const list = (set) => [...set].join(',') || 'NULL';
  return {
    sql: `(${a}.security_level_id IS NULL OR ${a}.security_level_id IN (${list(v.all)})
      OR (${a}.security_level_id IN (${list(v.asReporter)}) AND ${a}.reporter_id = ?)
      OR (${a}.security_level_id IN (${list(v.asAssignee)}) AND ${a}.assignee_id = ?))`,
    params: [user?.id ?? -1, user?.id ?? -1],
  };
}
/** Both: the projects someone sees and the levels, for issues under alias `a`. */
export function issueSeenSql(user, a = 'i') {
  const b = browseSql(user, `${a}.project_id`);
  const l = issueLevelSql(user, a);
  return { sql: `(${b.sql}) AND ${l.sql}`, params: [...b.params, ...l.params] };
}

const projectById = (id) => db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
const projectByKeyOrId = (v) => (v == null ? null : db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(String(v), /^\d+$/.test(String(v)) ? Number(v) : -1));
const issueByKeyOrId = (v) => (v == null ? null : /^\d+$/.test(String(v))
  ? db.prepare('SELECT * FROM issues WHERE id = ?').get(Number(v))
  : db.prepare('SELECT * FROM issues WHERE key = ? COLLATE NOCASE').get(String(v))
    ?? db.prepare('SELECT i.* FROM issue_key_aliases a JOIN issues i ON i.id = a.issue_id WHERE a.old_key = ?').get(String(v)));

const describeLeast = (project, key) => ({ viewer: 'access to the project', member: 'being a member', admin: 'being an admin' }[permissionScheme(project)[key]]);
const ACTION_TEXT = { work: 'change issues in', admin: 'change the settings of', comment: 'comment in' };
/** Throws unless someone may do this in the project: 404 when they may not even see it. */
export function assertProject(user, project, action, notFound) {
  if (!project) return;
  if (!can(user, project, 'browse')) throw new HttpError(404, notFound ?? `No project could be found with key '${project.key}'.`);
  if (!can(user, project, action)) throw new HttpError(403, `You don't have permission to ${ACTION_TEXT[action] ?? 'do this in'} ${project.key}. A project admin can give you a role in it.`);
}
export function assertIssue(user, issue, action) {
  if (!issue) return;
  const project = projectById(issue.project_id);
  if (action === 'delete') {
    assertProject(user, project, 'browse', `Issue does not exist: ${issue.key}`);
    if (!canPassLevel(user, issue)) throw new HttpError(404, `Issue does not exist: ${issue.key}`);
    if (!hasPermission(user, project, 'deleteIssues') && !(issue.reporter_id === user.id && hasPermission(user, project, 'deleteOwnIssues'))) {
      throw new HttpError(403, `You don't have permission to delete ${issue.key}. In ${project.key} that takes ${describeLeast(project, 'deleteIssues')}${permissionScheme(project).deleteOwnIssues !== 'admin' ? ', or having reported it' : ''}.`);
    }
  }
  if (PERM_KEYS.has(action)) {
    assertProject(user, project, 'browse', `Issue does not exist: ${issue.key}`);
    if (!canPassLevel(user, issue)) throw new HttpError(404, `Issue does not exist: ${issue.key}`);
    return assertPermission(user, project, action);
  }
  assertProject(user, project, action === 'delete' ? 'browse' : action, `Issue does not exist: ${issue.key}`);
  // an issue behind a security level someone isn't in doesn't exist for them
  if (!canPassLevel(user, issue)) throw new HttpError(404, `Issue does not exist: ${issue.key}`);
}

// ---------------- the one place requests are checked ----------------
const API = '(?:api/(?:2|3|latest))';
const ISSUE_KEY = /^(?:[A-Za-z][A-Za-z0-9_]*-\d+|\d+)$/;
const ROUTES = [
  // /rest/api/2/issue/WEB-1[/...] (and v3, latest, agile)
  [new RegExp(`^/(?:${API}|agile/1\\.0)/issue/([^/]+)(?:/(.*))?$`), (req, [key, sub = '']) => {
    if (!ISSUE_KEY.test(key)) return;
    const issue = issueByKeyOrId(key);
    if (req.method === 'GET') return assertIssue(req.user, issue, 'browse');
    if (!sub && req.method === 'DELETE') return assertIssue(req.user, issue, 'delete');
    // comments, work logs and files: adding needs its permission; changing one is checked against its author later
    if (/^comment/.test(sub)) return assertIssue(req.user, issue, req.method === 'POST' && !/\/\d+/.test(sub) ? 'addComments' : 'browse');
    if (/^worklog/.test(sub)) return assertIssue(req.user, issue, req.method === 'POST' && !/\/\d+/.test(sub) ? 'workOnIssues' : 'browse');
    if (/^attachments?/.test(sub)) return assertIssue(req.user, issue, 'createAttachments');
    if (/^watchers/.test(sub)) {
      // watching yourself is for anyone who sees the issue; adding or removing someone else isn't
      const who = req.method === 'DELETE' ? (req.query.accountId ?? req.query.username) : req.body;
      return assertIssue(req.user, issue, who != null && who !== '' && String(who) !== String(req.user.id) ? 'manageWatchers' : 'browse');
    }
    if (/^transitions/.test(sub)) return assertIssue(req.user, issue, 'transitionIssues');
    if (/^assignee/.test(sub)) return assertIssue(req.user, issue, 'assignIssues');
    if (/^remotelink/.test(sub)) return assertIssue(req.user, issue, 'linkIssues');
    if (!sub && req.method === 'PUT') {
      // an edit needs the permission for each kind of change it makes
      const keys = [...Object.keys(req.body?.fields ?? {}), ...Object.keys(req.body?.update ?? {})];
      assertIssue(req.user, issue, 'browse');
      for (const k of editNeeds(keys)) assertIssue(req.user, issue, k);
      return;
    }
    assertIssue(req.user, issue, 'editIssues');
  }],
  [new RegExp(`^/(?:${API}|trackr/1\\.0)/project/([^/]+)(?:/(.*))?$`), (req, [key]) => {
    assertProject(req.user, projectByKeyOrId(key), req.method === 'GET' ? 'browse' : 'admin');
  }],
  [/^\/agile\/1\.0\/board\/([^/]+)/, (req, [key]) => assertProject(req.user, projectByKeyOrId(key), 'browse', `Board not found: ${key}`)],
  [/^\/agile\/1\.0\/sprint\/(\d+)/, (req, [id]) => {
    const s = db.prepare('SELECT project_id FROM sprints WHERE id = ?').get(Number(id));
    if (!s) return;
    if (req.method === 'GET') return assertProject(req.user, projectById(s.project_id), 'browse', 'Sprint not found.');
    // putting issues into a sprint is planning; changing the sprint itself (start, complete, rename) is managing
    assertPermission(req.user, projectById(s.project_id), /\/issue$/.test(req.path) ? 'scheduleIssues' : 'manageSprints');
  }],
  [/^\/greenhopper\/1\.0\/rapid\/charts\/sprintreport$/, (req) => {
    const s = db.prepare('SELECT project_id FROM sprints WHERE id = ?').get(Number(req.query.sprintId));
    if (s) assertProject(req.user, projectById(s.project_id), 'browse', 'Sprint not found.');
  }],
  [/^\/insights\/1\.0\/projects\/([^/]+)/, (req, [key]) => assertProject(req.user, projectByKeyOrId(key), 'browse')],
  [new RegExp(`^/${API}/attachment/(?:content/)?(\\d+)`), (req, [id]) => {
    const a = db.prepare('SELECT issue_id FROM attachments WHERE id = ?').get(Number(id));
    if (a) assertIssue(req.user, issueByKeyOrId(a.issue_id), 'browse'); // deleting is checked against the uploader in attachments.js
  }],
  [new RegExp(`^/${API}/(component|version)/(\\d+)`), (req, [kind, id]) => {
    const row = db.prepare(`SELECT project_id FROM ${kind}s WHERE id = ?`).get(Number(id));
    if (row) assertProject(req.user, projectById(row.project_id), req.method === 'GET' ? 'browse' : 'admin', `No ${kind} with id ${id}.`);
  }],
  [new RegExp(`^/${API}/(component|version)$`), (req) => {
    if (req.method === 'POST') assertProject(req.user, projectByKeyOrId(req.body?.project ?? req.body?.projectId), 'admin');
  }],
  [new RegExp(`^/${API}/issueLink(?:/(\\d+))?$`), (req, [id]) => {
    let ends;
    if (id) {
      const l = db.prepare('SELECT * FROM issue_links WHERE id = ?').get(Number(id));
      if (!l) return;
      ends = [issueByKeyOrId(l.inward_id ?? l.source_id), issueByKeyOrId(l.outward_id ?? l.target_id)];
    } else if (req.method === 'POST') {
      const b = req.body ?? {};
      ends = [issueByKeyOrId(b.inwardIssue?.key ?? b.inwardIssue?.id), issueByKeyOrId(b.outwardIssue?.key ?? b.outwardIssue?.id)];
    } else return;
    for (const i of ends) assertIssue(req.user, i, 'browse');
    if (req.method !== 'GET' && !ends.some((i) => i && hasPermission(req.user, projectById(i.project_id), 'linkIssues'))) {
      throw new HttpError(403, "You don't have permission to link issues in these projects.");
    }
  }],
  // creating issues is checked in createIssue (issues.js), one issue at a time so bulk creates report each
  // the backlog, ranking and new sprints name their issues and boards in the body
  [/^\/agile\/1\.0\/(sprint|backlog\/issue|issue\/rank)$/, (req, [what]) => {
    if (req.method === 'GET') return;
    const b = req.body ?? {};
    if (what === 'sprint') return assertPermission(req.user, projectByKeyOrId(b.originBoardId), 'manageSprints');
    for (const k of [...(b.issues ?? []), b.rankBeforeIssue, b.rankAfterIssue].filter(Boolean)) assertIssue(req.user, issueByKeyOrId(k), 'scheduleIssues');
  }],
  [/^\/agile\/1\.0\/sprint\/\d+\/issue$/, (req) => {
    if (req.method === 'POST') for (const k of req.body?.issues ?? []) assertIssue(req.user, issueByKeyOrId(k), 'scheduleIssues');
  }],
];

/** Mounted on /rest before the API routers: checks project permissions for every issue, project and board path. */
export function enforceProjectAccess(req, res, next) {
  const path = req.path;
  const hits = ROUTES.map(([re, check]) => [re.exec(path), check]).filter(([m]) => m);
  if (!hits.length) return next();
  authenticate(req, res, () => {});
  for (const [m, check] of hits) check(req, m.slice(1).map((x) => (x == null ? x : decodeURIComponent(x))));
  next();
}

// ---------------- project access and members (Project settings → Access) ----------------
export const accessApi = Router();
accessApi.use('/project', authenticate);

const getProjectOr404 = (req) => {
  const p = projectByKeyOrId(req.params.key);
  if (!p) throw new HttpError(404, `No project could be found with key '${req.params.key}'.`);
  return p;
};
function serializeAccess(project, viewer) {
  const members = db.prepare(`SELECT u.*, m.role AS project_role FROM project_members m JOIN users u ON u.id = m.user_id
    WHERE m.project_id = ? AND u.kind = 'person' ORDER BY u.display_name COLLATE NOCASE`).all(project.id);
  return {
    access: project.access ?? 'open',
    lead: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(project.lead_id)),
    members: members.map((m) => ({ ...serializeUser(m), projectRole: m.project_role })),
    groups: db.prepare(`SELECT g.*, r.role AS project_role FROM project_group_roles r JOIN groups g ON g.id = r.group_id
      WHERE r.project_id = ? ORDER BY CASE g.kind WHEN 'org' THEN 0 WHEN 'team' THEN 1 ELSE 2 END, g.name COLLATE NOCASE`).all(project.id)
      .map((g) => ({ id: String(g.id), name: g.name, kind: g.kind, projectRole: g.project_role, memberCount: groupMemberCount(g.id) })),
    myPermissions: permissionsIn(viewer, project),
  };
}
// anyone who sees the project may see who's in it
accessApi.get('/project/:key/access', (req, res) => res.json(serializeAccess(getProjectOr404(req), req.user)));

accessApi.put('/project/:key/access', (req, res) => {
  const p = getProjectOr404(req);
  const access = req.body?.access;
  if (!ACCESS_LEVELS.includes(access)) throw new HttpError(400, 'access must be open, limited or private.');
  db.prepare('UPDATE projects SET access = ? WHERE id = ?').run(access, p.id);
  res.json(serializeAccess(projectById(p.id), req.user));
});

const memberRole = (r) => {
  if (!RANK[r]) throw new HttpError(400, 'role must be viewer, member or admin.');
  return r;
};
accessApi.put('/project/:key/access/members/:accountId', (req, res) => {
  const p = getProjectOr404(req);
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND kind = 'person'").get(Number(req.params.accountId));
  if (!u) throw new HttpError(404, 'User not found.');
  db.prepare('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role')
    .run(p.id, u.id, memberRole(req.body?.role));
  res.json(serializeAccess(p, req.user));
});
accessApi.delete('/project/:key/access/members/:accountId', (req, res) => {
  const p = getProjectOr404(req);
  db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(p.id, Number(req.params.accountId));
  res.json(serializeAccess(p, req.user));
});

accessApi.put('/project/:key/access/groups/:groupId', (req, res) => {
  const p = getProjectOr404(req);
  const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(Number(req.params.groupId));
  if (!g) throw new HttpError(404, 'Group not found.');
  db.prepare('INSERT INTO project_group_roles (project_id, group_id, role) VALUES (?, ?, ?) ON CONFLICT (project_id, group_id) DO UPDATE SET role = excluded.role')
    .run(p.id, g.id, memberRole(req.body?.role));
  res.json(serializeAccess(p, req.user));
});
accessApi.delete('/project/:key/access/groups/:groupId', (req, res) => {
  const p = getProjectOr404(req);
  db.prepare('DELETE FROM project_group_roles WHERE project_id = ? AND group_id = ?').run(p.id, Number(req.params.groupId));
  res.json(serializeAccess(p, req.user));
});

/** People in a group, counting the teams and groups inside it. */
export function groupMemberCount(groupId) {
  return db.prepare(`WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT g.id FROM groups g JOIN sub ON g.parent_id = sub.id)
    SELECT COUNT(DISTINCT m.user_id) AS n FROM group_members m JOIN users u ON u.id = m.user_id AND u.active = 1 WHERE m.group_id IN sub`).get(groupId).n;
}

/**
 * Who a person may find in people pickers and searches: everyone, except for a guest, who finds only the people of
 * the projects they're in (and themselves), so a guest can't list the whole organization.
 */
export function peopleVisibleTo(viewer) {
  if (!viewer?.is_guest) return () => true;
  const projects = db.prepare('SELECT * FROM projects').all().filter((p) => can(viewer, p, 'browse'));
  return (u) => u.id === viewer.id || projects.some((p) => can(u, p, 'browse'));
}

// ---------------- Project settings → Permissions ----------------
const describeGrant = (r) => (r.startsWith('group:')
  ? { id: r, kind: 'group', name: db.prepare('SELECT name FROM groups WHERE id = ?').get(Number(r.slice(6)))?.name ?? 'Deleted group' }
  : { id: r, kind: 'user', name: db.prepare('SELECT display_name FROM users WHERE id = ?').get(Number(r.slice(5)))?.display_name ?? 'Deleted person' });
const schemeOut = (p, user) => {
  const grants = permissionGrants(p);
  return {
    permissions: PERMISSIONS.map((x) => ({ ...x, least: permissionScheme(p)[x.key], grants: (grants[x.key] ?? []).map(describeGrant) })),
    roles: PERMISSION_ROLES, canEdit: can(user, p, 'admin'),
  };
};
accessApi.get('/project/:key/permissions', (req, res) => {
  const p = getProjectOr404(req);
  res.json(schemeOut(p, req.user));
});
accessApi.put('/project/:key/permissions', (req, res) => {
  const p = getProjectOr404(req);
  assertProject(req.user, p, 'admin');
  const next = permissionScheme(p);
  const grants = permissionGrants(p);
  for (const [k, list] of Object.entries(req.body?.grants ?? {})) {
    if (!PERM_KEYS.has(k)) throw new HttpError(400, `Unknown permission: ${k}`);
    if (!Array.isArray(list)) throw new HttpError(400, `${k}: grants must be a list.`);
    const clean = [];
    for (const r of list.map(String)) {
      if (/^user:\d+$/.test(r) && db.prepare('SELECT 1 FROM users WHERE id = ?').get(Number(r.slice(5)))) clean.push(r);
      else if (/^group:\d+$/.test(r) && db.prepare('SELECT 1 FROM groups WHERE id = ?').get(Number(r.slice(6)))) clean.push(r);
      else throw new HttpError(400, `${k}: no such person or group: ${r}`);
    }
    if (clean.length) grants[k] = [...new Set(clean)]; else delete grants[k];
  }
  db.prepare('UPDATE projects SET permission_grants = ? WHERE id = ?').run(JSON.stringify(grants), p.id);
  for (const [k, v] of Object.entries(req.body?.permissions ?? {})) {
    if (!PERM_KEYS.has(k)) throw new HttpError(400, `Unknown permission: ${k}`);
    if (!PERMISSION_ROLES.includes(v)) throw new HttpError(400, `${k}: choose viewer, member or admin.`);
    next[k] = v;
  }
  // only what differs from the defaults is kept, so later defaults reach projects that never changed them
  const stored = Object.fromEntries(Object.entries(next).filter(([k, v]) => PERMISSIONS.find((x) => x.key === k).default !== v));
  db.prepare('UPDATE projects SET permission_scheme = ? WHERE id = ?').run(JSON.stringify(stored), p.id);
  res.json(schemeOut(db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id), req.user));
});
