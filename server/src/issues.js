import { db, tx, now, HttpError, bus, afterCommit } from './db.js';
import { getSetting } from './settings.js';
import { photoPath, initialsPath } from './avatarPhotos.js';
import { currentViewer } from './viewer.js';
import { assertProject, canBrowseIssueId, canPassLevel, can } from './permissions.js';
import { assertStartStatus, assertTransition, assertValidators, assignmentAfter, initialStatus } from './workflows.js';
import { assertLevelChange, defaultLevel, issueSecurity, resolveLevel } from './securityLevels.js';
import {
  RESOLUTIONS, severityOptions, timetracking, parseDuration, formatDuration, issueComponents, issueVersions,
  serializeComponent, serializeVersion, resolveComponents, resolveVersions, setComponents, setVersions,
  issueLinksOf, projectCustomFields, customKey, customValue,
  assertRequiredOnCreate, assertRequiredOnUpdate, assertEditable,
} from './fields.js';

export const ISSUE_TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
export const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
// Trackr stores categories as todo/inprogress/done; the API speaks Jira's status categories.
export const STATUS_CATEGORIES = {
  todo: { id: 2, key: 'new', colorName: 'blue-gray', name: 'To Do' },
  inprogress: { id: 4, key: 'indeterminate', colorName: 'yellow', name: 'In Progress' },
  done: { id: 3, key: 'done', colorName: 'green', name: 'Done' },
};
export const publicUrl = () => (getSetting('appUrl') || `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, '');

export function serializeUser(u) {
  if (!u || u.id == null) return null;
  return {
    accountId: String(u.id),
    emailAddress: u.email,
    displayName: u.display_name,
    avatarColor: u.avatar_color,
    avatarImage: photoPath(u.id), // their profile photo, or null for initials (avatarPhotos.js)
    active: !!u.active,
    role: u.role,
    accountType: 'atlassian',
    avatarUrls: Object.fromEntries(['16x16', '24x24', '32x32', '48x48'].map((k) => [k, `${publicUrl()}${photoPath(u.id) ?? initialsPath(u.id)}`])),
    timeZone: 'UTC',
    // a guest sees only what they've been given (permissions.js)
    ...(u.is_guest ? { guest: true } : {}),
  };
}

export function serializeStatus(s) {
  return {
    id: String(s.id),
    name: s.name,
    position: s.position,
    statusCategory: STATUS_CATEGORIES[s.category],
  };
}

const userCache = () => {
  const m = new Map();
  return (id) => {
    if (id == null) return null;
    if (!m.has(id)) m.set(id, serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
    return m.get(id);
  };
};

/** Turn issue rows into the `{ id, key, fields: {...} }` shape Jira's REST API uses. */
export function serializeIssues(rows) {
  // a last guard: issues behind a security level the person asking isn't in are left out of every list
  const viewer = currentViewer();
  if (viewer) rows = rows.filter((r) => r.security_level_id == null || canPassLevel(viewer, r));
  const user = userCache();
  const defs = new Map();
  const customDefs = (pid) => { if (!defs.has(pid)) defs.set(pid, projectCustomFields(pid)); return defs.get(pid); };
  const statuses = new Map(db.prepare('SELECT * FROM statuses').all().map((s) => [s.id, serializeStatus(s)]));
  const projects = new Map();
  const sprints = new Map();
  const parents = new Map();
  return rows.map((r) => {
    if (!projects.has(r.project_id)) {
      const p = db.prepare('SELECT id, key, name, type FROM projects WHERE id = ?').get(r.project_id);
      projects.set(r.project_id, { id: String(p.id), key: p.key, name: p.name, projectTypeKey: p.type });
    }
    if (r.sprint_id != null && !sprints.has(r.sprint_id)) {
      const s = db.prepare('SELECT id, name, state FROM sprints WHERE id = ?').get(r.sprint_id);
      sprints.set(r.sprint_id, s ? { id: s.id, name: s.name, state: s.state } : null);
    }
    if (r.parent_id != null && !parents.has(r.parent_id)) {
      const p = (!viewer || canBrowseIssueId(viewer, r.parent_id)) ? db.prepare('SELECT id, key, summary, type, status_id FROM issues WHERE id = ?').get(r.parent_id) : null;
      parents.set(r.parent_id, p ? {
        id: String(p.id), key: p.key,
        fields: { summary: p.summary, issuetype: { name: p.type }, status: statuses.get(p.status_id) },
      } : null);
    }
    const custom = JSON.parse(r.custom || '{}');
    const customOut = {};
    for (const c of customDefs(r.project_id)) {
      const v = custom[c.id];
      if (v == null) continue;
      customOut[customKey(c.id)] = c.type === 'user' ? user(v) : v;
    }
    return {
      id: String(r.id),
      key: r.key,
      fields: {
        summary: r.summary,
        description: r.description,
        issuetype: { name: r.type, subtask: r.type === 'Subtask' },
        status: statuses.get(r.status_id),
        priority: { name: r.priority },
        assignee: user(r.assignee_id),
        reporter: user(r.reporter_id),
        project: projects.get(r.project_id),
        parent: r.parent_id != null ? parents.get(r.parent_id) : null,
        sprint: r.sprint_id != null ? sprints.get(r.sprint_id) : null,
        storyPoints: r.story_points,
        labels: JSON.parse(r.labels || '[]'),
        duedate: r.due_date,
        resolution: r.resolution ? { name: r.resolution } : null,
        rank: r.rank,
        created: r.created_at,
        updated: r.updated_at,
        resolutiondate: r.resolved_at,
        severity: r.severity ?? null,
        components: issueComponents(r.id).map(serializeComponent),
        fixVersions: issueVersions(r.id, 'fix').map(serializeVersion),
        versions: issueVersions(r.id, 'affects').map(serializeVersion),
        environment: r.environment ?? '',
        startDate: r.start_date ?? null,
        timetracking: timetracking(r),
        flagged: !!r.flagged,
        security: issueSecurity(r.security_level_id),
        issuelinks: issueLinksOf(r.id, brief),
        custom: customOut,
      },
    };
  });
}

/** The few fields Jira puts on the other end of a link. */
function brief(id) {
  // a link to an issue in a project the person may not see isn't shown at all
  const viewer = currentViewer();
  if (viewer && !canBrowseIssueId(viewer, id)) return null;
  const p = db.prepare('SELECT id, key, summary, type, status_id, priority FROM issues WHERE id = ?').get(id);
  if (!p) return null;
  return { id: String(p.id), key: p.key, fields: { summary: p.summary, issuetype: { name: p.type }, priority: { name: p.priority }, status: serializeStatus(db.prepare('SELECT * FROM statuses WHERE id = ?').get(p.status_id)) } };
}

export const serializeIssue = (row) => serializeIssues([row])[0];

export function getIssueRow(keyOrId) {
  const row = /^\d+$/.test(String(keyOrId))
    ? db.prepare('SELECT * FROM issues WHERE id = ?').get(Number(keyOrId))
    : db.prepare('SELECT * FROM issues WHERE key = ?').get(String(keyOrId))
      ?? db.prepare('SELECT i.* FROM issue_key_aliases a JOIN issues i ON i.id = a.issue_id WHERE a.old_key = ?').get(String(keyOrId)); // moved since
  if (!row) throw new HttpError(404, `Issue does not exist: ${keyOrId}`);
  return row;
}

function resolveUser(v) {
  if (v == null || v === '') return null;
  const id = typeof v === 'object' ? (v.accountId ?? v.id) : v;
  const u = db.prepare('SELECT id FROM users WHERE id = ? OR email = ?').get(Number(id) || -1, String(id));
  if (!u) throw new HttpError(400, `User not found: ${id}`);
  return u.id;
}

/** An assignee has to be able to work on the project's issues, as in Jira's "assignable user". */
function resolveAssignee(v, project) {
  const id = resolveUser(v);
  if (id != null && !can(db.prepare('SELECT * FROM users WHERE id = ?').get(id), project, 'work')) {
    throw new HttpError(400, '', { assignee: `That person can't work on ${project.key}'s issues, so they can't be assigned this one.` });
  }
  return id;
}

function resolveStatus(v) {
  const name = typeof v === 'object' ? (v.id ?? v.name) : v;
  const s = db.prepare('SELECT * FROM statuses WHERE id = ? OR name = ?').get(Number(name) || -1, String(name));
  if (!s) throw new HttpError(400, `Status not found: ${name}`);
  return s;
}

function resolveParent(v, projectId) {
  if (v == null || v === '') return null;
  const key = typeof v === 'object' ? (v.key ?? v.id) : v;
  const p = getIssueRow(key);
  const viewer = currentViewer();
  if (viewer && !canBrowseIssueId(viewer, p.id)) throw new HttpError(400, `Issue does not exist: ${key}`, { parent: 'Not found.' });
  if (p.project_id !== projectId) throw new HttpError(400, 'Parent must be in the same project.');
  return p;
}

const enumField = (v, allowed, label) => {
  const name = typeof v === 'object' && v ? v.name : v;
  const hit = allowed.find((a) => a.toLowerCase() === String(name).toLowerCase());
  if (!hit) throw new HttpError(400, `Invalid ${label}: ${name}. Allowed: ${allowed.join(', ')}`);
  return hit;
};

function normalizeLabels(v) {
  if (!Array.isArray(v)) throw new HttpError(400, 'labels must be an array');
  return [...new Set(v.map((l) => String(l).trim().replace(/\s+/g, '-')).filter(Boolean))];
}

export function createIssue(fields, reporterId) {
  return tx(() => {
    const pRef = typeof fields.project === 'object' ? (fields.project.key ?? fields.project.id) : fields.project;
    const project = db.prepare('SELECT * FROM projects WHERE key = ? OR id = ?').get(String(pRef ?? ''), Number(pRef) || -1);
    if (!project) throw new HttpError(400, 'A valid project is required.');
    const viewer = currentViewer(); // the person asking, when there is one (not seeding or imports)
    if (viewer) assertProject(viewer, project, 'createIssues');
    if (!fields.summary || !String(fields.summary).trim()) throw new HttpError(400, 'Summary is required.');
    const type = enumField(fields.issuetype ?? 'Task', ISSUE_TYPES, 'issue type');
    const parent = resolveParent(fields.parent, project.id);
    if (type === 'Subtask' && !parent) throw new HttpError(400, 'Sub-tasks require a parent issue.');
    if (type === 'Epic' && parent) throw new HttpError(400, 'Epics cannot have a parent.');
    if (parent && type !== 'Subtask' && parent.type !== 'Epic') throw new HttpError(400, 'Only epics can be the parent of standard issues.');
    if (parent && type === 'Subtask' && ['Epic', 'Subtask'].includes(parent.type)) throw new HttpError(400, 'Sub-tasks must belong to a standard issue.');
    if (viewer) assertRequiredOnCreate(project, type, fields); // the project's Create screen (Fields → Screens)

    const status = fields.status ? resolveStatus(fields.status) : initialStatus(project.id, type);
    if (fields.status) assertStartStatus(project.id, status, type);
    const number = project.issue_counter + 1;
    db.prepare('UPDATE projects SET issue_counter = ? WHERE id = ?').run(number, project.id);
    const maxRank = db.prepare('SELECT COALESCE(MAX(rank), 0) AS r FROM issues WHERE project_id = ?').get(project.id).r;
    const ts = now();
    let sprintId = fields.sprint?.id ?? fields.sprint ?? null;
    if (type === 'Subtask') sprintId = parent.sprint_id; // sub-tasks follow their parent
    const info = db.prepare(`
      INSERT INTO issues (project_id, number, key, type, summary, description, status_id, priority,
        assignee_id, reporter_id, parent_id, sprint_id, story_points, labels, due_date, rank,
        resolution, resolved_at, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      project.id, number, `${project.key}-${number}`, type, String(fields.summary).trim(),
      fields.description ?? '', status.id,
      fields.priority ? enumField(fields.priority, PRIORITIES, 'priority') : 'Medium',
      resolveAssignee(fields.assignee, project), reporterId, parent?.id ?? null, sprintId ? Number(sprintId) : null,
      fields.storyPoints ?? null, JSON.stringify(normalizeLabels(fields.labels ?? [])),
      fields.duedate || null, maxRank + 1,
      status.category === 'done' ? 'Done' : null, status.category === 'done' ? ts : null, ts, ts,
    );
    const id = Number(info.lastInsertRowid);
    // sub-tasks share their parent's security level; other issues get the project's default unless the request chose
    if (!('security' in fields)) {
      const lvl = type === 'Subtask' ? parent.security_level_id : defaultLevel(project.id)?.id;
      if (lvl != null) db.prepare('UPDATE issues SET security_level_id = ? WHERE id = ?').run(lvl, id);
    }
    const extras = Object.fromEntries(Object.entries(fields).filter(([k]) => EXTRA_FIELDS.has(k) || k.startsWith('customfield_')));
    if (Object.keys(extras).length) updateIssue(id, extras, reporterId, { quiet: true, creating: true });
    if (reporterId) db.prepare('INSERT OR IGNORE INTO watchers (issue_id, user_id) VALUES (?, ?)').run(id, reporterId);
    afterCommit(() => bus.emit('issue_created', { issueId: id, actorId: reporterId }));
    return db.prepare('SELECT * FROM issues WHERE id = ?').get(id);
  });
}

/** Apply a partial update, recording each changed field in the changelog (Jira's "History" tab). */
const EXTRA_FIELDS = new Set(['security', 'severity', 'components', 'fixVersions', 'versions', 'environment', 'startDate', 'timetracking', 'flagged', 'custom', 'resolution']);

/** Flagged as Jira sends it: true/false, or the Flagged field's [{ value: 'Impediment' }]. */
const flagValue = (v) => (Array.isArray(v) ? v.length > 0 : !!v && v !== 'false');

export function updateIssue(keyOrId, fields, actorId, { quiet = false, creating = false } = {}) {
  return tx(() => {
    const row = getIssueRow(keyOrId);
    // a status change follows the workflow of the issue's type: the move must exist and its conditions hold; it may
    // assign the issue, and its required fields (and comment) are checked once everything has been applied
    const comment = typeof fields.__comment === 'string' ? fields.__comment.trim() : '';
    let transition = null;
    if ('status' in fields) {
      transition = assertTransition(row, resolveStatus(fields.status), currentViewer());
      const a = assignmentAfter(transition, row, currentViewer());
      if (a !== undefined && !('assignee' in fields)) fields = { ...fields, assignee: a };
    }
    if (currentViewer()) {
      const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(row.project_id);
      assertRequiredOnUpdate(project, row.type, fields);
      // read-only and hidden fields of the issue screen: only a transition's form, a project admin, or Create sets them
      if (!creating) {
        const form = transition ? [...transition.rules.screen, ...transition.rules.validators.fields, ...(transition.rules.assign ? ['assignee'] : [])] : [];
        assertEditable(project, row, fields, { allowed: form, isAdmin: can(currentViewer(), project, 'admin') });
      }
    }
    const set = {};
    const log = [];
    const nameOf = (id) => (id == null ? null : db.prepare('SELECT display_name FROM users WHERE id = ?').get(id)?.display_name);
    const str = (v) => (v == null ? null : String(v));
    const change = (col, field, from, to, fromDisplay = from, toDisplay = to, withIds = false) => {
      if (from === to) return;
      set[col] = to;
      log.push([field, str(fromDisplay), str(toDisplay), withIds ? str(from) : null, withIds ? str(to) : null]);
    };

    if ('summary' in fields) {
      if (!String(fields.summary).trim()) throw new HttpError(400, 'Summary is required.');
      change('summary', 'summary', row.summary, String(fields.summary).trim());
    }
    if ('description' in fields) change('description', 'description', row.description, fields.description ?? '', '…', '…');
    if ('issuetype' in fields) {
      const t = enumField(fields.issuetype, ISSUE_TYPES, 'issue type');
      if ((t === 'Subtask') !== (row.type === 'Subtask')) throw new HttpError(400, 'Cannot convert between sub-task and standard issue types.');
      if (t === 'Epic' && row.parent_id) throw new HttpError(400, 'Remove the parent before converting to an epic.');
      change('type', 'issuetype', row.type, t);
    }
    if ('priority' in fields) change('priority', 'priority', row.priority, enumField(fields.priority, PRIORITIES, 'priority'));
    if ('assignee' in fields) {
      const id = resolveAssignee(fields.assignee, db.prepare('SELECT * FROM projects WHERE id = ?').get(row.project_id));
      change('assignee_id', 'assignee', row.assignee_id, id, nameOf(row.assignee_id), nameOf(id));
    }
    if ('reporter' in fields) {
      const id = resolveUser(fields.reporter);
      change('reporter_id', 'reporter', row.reporter_id, id, nameOf(row.reporter_id), nameOf(id));
    }
    if ('storyPoints' in fields) {
      const sp = fields.storyPoints === '' || fields.storyPoints == null ? null : Number(fields.storyPoints);
      if (sp != null && Number.isNaN(sp)) throw new HttpError(400, 'Story points must be a number.');
      change('story_points', 'Story Points', row.story_points, sp, row.story_points, sp, true);
    }
    if ('labels' in fields) {
      const l = JSON.stringify(normalizeLabels(fields.labels));
      change('labels', 'labels', row.labels, l, JSON.parse(row.labels).join(' '), JSON.parse(l).join(' '));
    }
    if ('duedate' in fields) change('due_date', 'duedate', row.due_date, fields.duedate || null);
    if ('parent' in fields) {
      const p = resolveParent(fields.parent, row.project_id);
      if (p) {
        if (p.id === row.id) throw new HttpError(400, 'An issue cannot be its own parent.');
        if (row.type === 'Epic') throw new HttpError(400, 'Epics cannot have a parent.');
        if (row.type === 'Subtask' ? ['Epic', 'Subtask'].includes(p.type) : p.type !== 'Epic')
          throw new HttpError(400, row.type === 'Subtask' ? 'Sub-tasks must belong to a standard issue.' : 'Only epics can be the parent of standard issues.');
      } else if (row.type === 'Subtask') throw new HttpError(400, 'Sub-tasks require a parent.');
      const oldKey = row.parent_id ? db.prepare('SELECT key FROM issues WHERE id = ?').get(row.parent_id)?.key : null;
      change('parent_id', 'Parent', row.parent_id, p?.id ?? null, oldKey, p?.key ?? null);
    }
    if ('sprint' in fields) {
      const sid = fields.sprint == null || fields.sprint === '' ? null : Number(fields.sprint?.id ?? fields.sprint);
      if (sid != null) {
        const s = db.prepare('SELECT * FROM sprints WHERE id = ?').get(sid);
        if (!s || s.project_id !== row.project_id) throw new HttpError(400, 'Sprint not found in this project.');
        if (s.state === 'closed') throw new HttpError(400, 'Cannot add issues to a closed sprint.');
      }
      const sn = (id) => (id == null ? null : db.prepare('SELECT name FROM sprints WHERE id = ?').get(id)?.name);
      change('sprint_id', 'Sprint', row.sprint_id, sid, sn(row.sprint_id), sn(sid), true);
      if (row.type !== 'Subtask' && row.sprint_id !== sid)
        db.prepare('UPDATE issues SET sprint_id = ? WHERE parent_id = ? AND type = ?').run(sid, row.id, 'Subtask');
    }
    if ('status' in fields) {
      const s = resolveStatus(fields.status);
      const old = db.prepare('SELECT name FROM statuses WHERE id = ?').get(row.status_id).name;
      change('status_id', 'status', row.status_id, s.id, old, s.name, true);
      if (s.id !== row.status_id) {
        const done = s.category === 'done';
        set.resolution = done ? 'Done' : null;
        set.resolved_at = done ? (row.resolved_at ?? now()) : null;
        if ((row.resolution ?? null) !== set.resolution) log.push(['resolution', row.resolution, set.resolution]);
      }
    }
    if ('rank' in fields) set.rank = Number(fields.rank);

    if ('severity' in fields) {
      const v = fields.severity;
      const name = typeof v === 'object' && v ? (v.value ?? v.name) : v;
      const sev = name == null || name === '' ? null : enumField(name, severityOptions(row.project_id), 'severity');
      change('severity', 'Severity', row.severity, sev);
    }
    if ('environment' in fields) change('environment', 'environment', row.environment ?? '', String(fields.environment ?? ''), '…', '…');
    if ('startDate' in fields) {
      const d = fields.startDate ? String(fields.startDate).slice(0, 10) : null;
      if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new HttpError(400, 'Start date must be yyyy-mm-dd.', { startDate: 'Use a date like 2026-12-31.' });
      change('start_date', 'Start date', row.start_date, d);
    }
    if ('security' in fields) {
      const level = resolveLevel(row.project_id, fields.security);
      if ((level?.id ?? null) !== (row.security_level_id ?? null)) {
        assertLevelChange(row, db.prepare('SELECT * FROM projects WHERE id = ?').get(row.project_id), level);
        change('security_level_id', 'Security Level', row.security_level_id ?? null, level?.id ?? null, issueSecurity(row.security_level_id)?.name ?? null, level?.name ?? null);
        // its sub-tasks follow
        if (row.type !== 'Subtask') db.prepare("UPDATE issues SET security_level_id = ? WHERE parent_id = ? AND type = 'Subtask'").run(level?.id ?? null, row.id);
      }
    }
    if ('flagged' in fields) {
      const f = flagValue(fields.flagged) ? 1 : 0;
      change('flagged', 'Flagged', row.flagged ?? 0, f, row.flagged ? 'Impediment' : null, f ? 'Impediment' : null);
    }
    if ('timetracking' in fields) {
      const t = fields.timetracking ?? {};
      const read = (k) => (`${k}Seconds` in t ? parseDuration(t[`${k}Seconds`]) : k in t ? parseDuration(t[k]) : undefined);
      const o = read('originalEstimate'), rem = read('remainingEstimate');
      if (o !== undefined) {
        change('original_estimate', 'timeoriginalestimate', row.original_estimate, o, formatDuration(row.original_estimate), formatDuration(o));
        // a new estimate with nothing logged yet also resets what's left, as in Jira
        if (rem === undefined && !row.time_spent) change('remaining_estimate', 'timeestimate', row.remaining_estimate, o, formatDuration(row.remaining_estimate), formatDuration(o));
      }
      if (rem !== undefined) change('remaining_estimate', 'timeestimate', row.remaining_estimate, rem, formatDuration(row.remaining_estimate), formatDuration(rem));
    }
    if ('resolution' in fields) {
      const v = fields.resolution;
      const name = typeof v === 'object' && v ? v.name : v;
      const statusId = set.status_id ?? row.status_id;
      const done = db.prepare('SELECT category FROM statuses WHERE id = ?').get(statusId).category === 'done';
      if (name != null && name !== '') {
        if (!done) throw new HttpError(400, 'Only issues in a Done status can have a resolution.', { resolution: 'Move the issue to Done first.' });
        const res = enumField(name, RESOLUTIONS, 'resolution');
        const cur = 'resolution' in set ? set.resolution : row.resolution;
        if (cur !== res) {
          set.resolution = res;
          set.resolved_at = row.resolved_at ?? now();
          const i = log.findIndex((l) => l[0] === 'resolution');
          if (i >= 0) log.splice(i, 1);
          log.push(['resolution', row.resolution, res]);
        }
      }
    }
    const listChange = (field, from, to) => {
      const a = from.map((x) => x.name).join(', '), b = to.map((x) => x.name).join(', ');
      if (a !== b) { log.push([field, a || null, b || null]); touched = true; }
    };
    let touched = false;
    if ('components' in fields) {
      const before = issueComponents(row.id);
      setComponents(row.id, resolveComponents(row.project_id, fields.components));
      listChange('Component', before, issueComponents(row.id));
    }
    for (const [key, kind, label] of [['fixVersions', 'fix', 'Fix Version'], ['versions', 'affects', 'Version']]) {
      if (!(key in fields)) continue;
      const before = issueVersions(row.id, kind);
      setVersions(row.id, kind, resolveVersions(row.project_id, fields[key]));
      listChange(label, before, issueVersions(row.id, kind));
    }
    const customIn = { ...(fields.custom ?? {}) };
    for (const [k, v] of Object.entries(fields)) if (k.startsWith('customfield_')) customIn[k] = v;
    if (Object.keys(customIn).length) {
      const defs = projectCustomFields(row.project_id);
      const cur = JSON.parse(row.custom || '{}');
      const next = { ...cur };
      for (const [k, v] of Object.entries(customIn)) {
        const def = defs.find((d) => customKey(d.id) === k || String(d.id) === k || d.name.toLowerCase() === k.toLowerCase());
        if (!def) {
          if (k.startsWith('customfield_')) continue; // Jira fields Trackr doesn't have are ignored, as before
          throw new HttpError(400, `Field "${k}" doesn't exist in this project.`);
        }
        const val = customValue(def, v);
        if (val == null) delete next[def.id]; else next[def.id] = val;
        const show = (x) => (x == null ? null : def.type === 'user' ? db.prepare('SELECT display_name FROM users WHERE id = ?').get(x)?.display_name : Array.isArray(x) ? x.join(', ') : String(x));
        if (JSON.stringify(cur[def.id] ?? null) !== JSON.stringify(val)) log.push([def.name, show(cur[def.id]), show(val)]);
      }
      if (JSON.stringify(cur) !== JSON.stringify(next)) set.custom = JSON.stringify(next);
    }

    const cols = Object.keys(set);
    if (cols.length || touched) {
      const ts = now();
      db.prepare(`UPDATE issues SET ${cols.map((c) => `${c} = ?, `).join('')}updated_at = ? WHERE id = ?`)
        .run(...cols.map((c) => set[c]), ts, row.id);
      if (quiet) return db.prepare('SELECT * FROM issues WHERE id = ?').get(row.id);
      const ins = db.prepare('INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, from_id, to_id, created_at) VALUES (?,?,?,?,?,?,?,?)');
      for (const [f, a, b, fi, ti] of log) ins.run(row.id, actorId, f, a, b, fi ?? null, ti ?? null, ts);
      if (log.length) {
        const changes = log.map(([field, fromString, toString]) => ({ field, fromString, toString }));
        afterCommit(() => bus.emit('issue_updated', { issueId: row.id, actorId, changes }));
      }
    }
    const after = db.prepare('SELECT * FROM issues WHERE id = ?').get(row.id);
    assertValidators(transition, after, { comment }); // throws, undoing everything, if the move's rules aren't met
    if (comment) addComment(after, actorId, comment);
    return after;
  });
}

export const serializeComment = (c) => ({
  id: String(c.id), body: c.body, created: c.created_at, updated: c.updated_at,
  author: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(c.author_id)),
  attachments: db.prepare('SELECT * FROM attachments WHERE comment_id = ? ORDER BY id').all(c.id).map((a) => ({
    id: String(a.id), filename: a.filename, mimeType: a.mime_type, size: a.size, created: a.created_at,
    content: `/rest/api/2/attachment/content/${a.id}`,
    thumbnail: a.mime_type.startsWith('image/') && a.mime_type !== 'image/svg+xml' ? `/rest/api/2/attachment/content/${a.id}` : null,
  })),
});

/** Files already uploaded to the issue that a new comment carries. */
function claimAttachments(row, authorId, ids) {
  const out = [];
  for (const id of ids ?? []) {
    const a = db.prepare('SELECT * FROM attachments WHERE id = ? AND issue_id = ?').get(Number(id), row.id);
    if (!a) throw new HttpError(400, `Attachment ${id} is not on this issue.`);
    if (a.comment_id) throw new HttpError(400, `${a.filename} already belongs to another comment.`);
    if (a.author_id !== authorId) throw new HttpError(403, `${a.filename} was uploaded by someone else.`);
    out.push(a.id);
  }
  return out;
}

/** Adds a comment (the author starts watching the issue) and returns the stored row. */
export function addComment(row, authorId, text, { attachmentIds } = {}) {
  const body = String(text ?? '').trim();
  const files = claimAttachments(row, authorId, attachmentIds);
  if (!body && !files.length) throw new HttpError(400, 'Comment body is required.', { comment: 'Comment body can not be empty!' });
  const ts = now();
  const info = db.prepare('INSERT INTO comments (issue_id, author_id, body, created_at, updated_at) VALUES (?,?,?,?,?)').run(row.id, authorId, body, ts, ts);
  for (const id of files) db.prepare('UPDATE attachments SET comment_id = ? WHERE id = ?').run(info.lastInsertRowid, id);
  db.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').run(ts, row.id);
  db.prepare('INSERT OR IGNORE INTO watchers (issue_id, user_id) VALUES (?, ?)').run(row.id, authorId);
  const stored = db.prepare('SELECT * FROM comments WHERE id = ?').get(info.lastInsertRowid);
  bus.emit('comment_created', { issueId: row.id, actorId: authorId, comment: serializeComment(stored) });
  return stored;
}
