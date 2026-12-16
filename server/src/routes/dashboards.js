// Dashboards (/rest/api/2/dashboard) and gadget data (/rest/gadget/1.0/*), modelled on Jira's dashboard gadgets.
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, now, HttpError, addColumn } from '../db.js';
import { authenticate } from '../auth.js';
import { requireFeature } from '../userTypes.js';
import { serializeUser, serializeIssues } from '../issues.js';
import { compileJql } from '../jql.js';

export const GADGET_TYPES = [
  'filter-results', 'assigned-to-me', 'watched-issues', 'activity-stream', 'pie-chart', 'issue-statistics',
  'two-dimensional', 'created-vs-resolved', 'recently-created', 'average-age', 'resolution-time',
  'sprint-burndown', 'sprint-health', 'days-remaining', 'text',
];
const LAYOUTS = ['A', 'AA', 'AB', 'BA', 'AAA'];

import { can } from '../permissions.js';

export const dashboards = Router();
dashboards.use(authenticate);
// this router sits on /rest: only its own paths need the Dashboards part
dashboards.use(['/api/2/dashboard', '/gadget/1.0'], requireFeature('dashboards'));

// ---------------- Dashboards CRUD ----------------
// a dashboard can belong to a project: it's then in the project's sidebar, for everyone who can see the project
addColumn('dashboards', 'project_id', 'INTEGER REFERENCES projects(id) ON DELETE CASCADE');
const projectById = (id) => (id ? db.prepare('SELECT * FROM projects WHERE id = ?').get(id) : null);
const projectByKey = (key) => db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(key));
const canEditDash = (d, user) => d.owner_id === user.id || user.role === 'admin' || (d.project_id && can(user, projectById(d.project_id), 'admin'));
const serializeDashboard = (d, user) => ({
  id: String(d.id), name: d.name, description: d.description, layout: d.layout, shared: !!d.shared,
  gadgets: JSON.parse(d.gadgets), owner: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(d.owner_id)),
  editable: canEditDash(d, user), updated: d.updated_at,
  isFavourite: !!db.prepare("SELECT 1 FROM stars WHERE user_id = ? AND kind = 'dashboard' AND ref = ?").get(user.id, d.id),
  project: d.project_id ? { key: projectById(d.project_id)?.key, name: projectById(d.project_id)?.name } : null,
});
const gid = () => crypto.randomBytes(6).toString('hex');

function validateGadgets(list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'gadgets must be an array');
  return list.map((g) => {
    if (!GADGET_TYPES.includes(g.type)) throw new HttpError(400, `Unknown gadget type: ${g.type}`);
    const config = g.config ?? {};
    if (config.jql) compileJql(config.jql, {});
    return { id: g.id || gid(), type: g.type, column: Math.max(0, Math.min(2, Number(g.column) || 0)), title: String(g.title ?? '').slice(0, 120), config };
  });
}

function ensureDefaultDashboard(userId) {
  if (db.prepare('SELECT 1 FROM dashboards WHERE owner_id = ?').get(userId)) return;
  const gadgets = [
    { id: gid(), type: 'text', column: 0, title: 'Welcome', config: { text: 'This is your dashboard. Click **Edit** to add gadgets such as filter results, pie charts, sprint burndowns and activity streams.' } },
    { id: gid(), type: 'assigned-to-me', column: 0, title: 'Assigned to me', config: { maxResults: 10 } },
    { id: gid(), type: 'activity-stream', column: 0, title: 'Activity stream', config: { limit: 15 } },
    { id: gid(), type: 'pie-chart', column: 1, title: 'Open issues by status', config: { jql: 'resolution = Unresolved', statType: 'status' } },
    { id: gid(), type: 'created-vs-resolved', column: 1, title: 'Created vs resolved', config: { jql: '', days: 30, period: 'daily' } },
  ];
  db.prepare('INSERT INTO dashboards (owner_id, name, layout, gadgets) VALUES (?, ?, ?, ?)').run(userId, 'My dashboard', 'AA', JSON.stringify(gadgets));
}

dashboards.get('/api/2/dashboard', (req, res) => {
  // ?projectKey=: the project's dashboards (its sidebar); otherwise yours and the shared ones, as before
  if (req.query.projectKey) {
    const p = projectByKey(req.query.projectKey);
    if (!p || !can(req.user, p, 'browse')) throw new HttpError(404, `No project could be found with key '${req.query.projectKey}'.`);
    const rows = db.prepare('SELECT * FROM dashboards WHERE project_id = ? ORDER BY name COLLATE NOCASE').all(p.id);
    return res.json({ dashboards: rows.map((d) => serializeDashboard(d, req.user)), gadgetTypes: GADGET_TYPES, canCreate: can(req.user, p, 'browse') });
  }
  ensureDefaultDashboard(req.user.id);
  const rows = db.prepare('SELECT * FROM dashboards WHERE project_id IS NULL AND (owner_id = ? OR shared = 1) ORDER BY owner_id != ?, name').all(req.user.id, req.user.id);
  res.json({ dashboards: rows.map((d) => serializeDashboard(d, req.user)), gadgetTypes: GADGET_TYPES });
});
const getDash = (req, write = false) => {
  const d = db.prepare('SELECT * FROM dashboards WHERE id = ?').get(Number(req.params.id));
  const visible = d && (d.project_id ? can(req.user, projectById(d.project_id), 'browse') : (d.owner_id === req.user.id || d.shared));
  if (!visible) throw new HttpError(404, 'Dashboard not found.');
  if (write && !canEditDash(d, req.user)) throw new HttpError(403, 'Only the owner (or the project\'s admins) can edit this dashboard. Copy it to make your own.');
  return d;
};
/** A new project dashboard starts with the project's own numbers. */
const projectGadgets = (key) => [
  { id: gid(), type: 'pie-chart', column: 0, title: 'Open issues by status', config: { jql: `project = ${key} AND resolution = Unresolved`, statType: 'status' } },
  { id: gid(), type: 'filter-results', column: 0, title: 'Recently updated', config: { jql: `project = ${key} ORDER BY updated DESC`, maxResults: 10 } },
  { id: gid(), type: 'created-vs-resolved', column: 1, title: 'Created vs resolved', config: { jql: `project = ${key}`, days: 30, period: 'daily' } },
  { id: gid(), type: 'pie-chart', column: 1, title: 'Open issues by assignee', config: { jql: `project = ${key} AND resolution = Unresolved`, statType: 'assignee' } },
];
dashboards.get('/api/2/dashboard/:id', (req, res) => res.json(serializeDashboard(getDash(req), req.user)));
dashboards.post('/api/2/dashboard', (req, res) => {
  const b = req.body ?? {};
  if (!String(b.name ?? '').trim()) throw new HttpError(400, 'Dashboard name is required.');
  const layout = LAYOUTS.includes(b.layout) ? b.layout : 'AA';
  let projectId = null;
  if (b.projectKey) {
    const p = projectByKey(b.projectKey);
    if (!p || !can(req.user, p, 'browse')) throw new HttpError(400, `No project ${b.projectKey}.`);
    projectId = p.id;
  }
  const gadgets = b.gadgets ?? (projectId ? projectGadgets(projectById(projectId).key) : []);
  const info = db.prepare('INSERT INTO dashboards (owner_id, name, description, layout, gadgets, shared, project_id) VALUES (?,?,?,?,?,?,?)')
    .run(req.user.id, b.name.trim(), b.description ?? '', layout, JSON.stringify(validateGadgets(gadgets)), b.shared || projectId ? 1 : 0, projectId);
  res.status(201).json(serializeDashboard(db.prepare('SELECT * FROM dashboards WHERE id = ?').get(info.lastInsertRowid), req.user));
});
dashboards.put('/api/2/dashboard/:id', (req, res) => {
  const d = getDash(req, true);
  const b = req.body ?? {};
  db.prepare('UPDATE dashboards SET name = ?, description = ?, layout = ?, gadgets = ?, shared = ?, updated_at = ? WHERE id = ?').run(
    String(b.name ?? d.name).trim() || d.name, b.description ?? d.description, LAYOUTS.includes(b.layout) ? b.layout : d.layout,
    b.gadgets ? JSON.stringify(validateGadgets(b.gadgets)) : d.gadgets, b.shared === undefined ? d.shared : (b.shared ? 1 : 0), now(), d.id);
  res.json(serializeDashboard(db.prepare('SELECT * FROM dashboards WHERE id = ?').get(d.id), req.user));
});
dashboards.post('/api/2/dashboard/:id/copy', (req, res) => {
  const d = getDash(req);
  const gadgets = JSON.parse(d.gadgets).map((g) => ({ ...g, id: gid() }));
  const info = db.prepare('INSERT INTO dashboards (owner_id, name, description, layout, gadgets) VALUES (?,?,?,?,?)')
    .run(req.user.id, req.body?.name || `Copy of ${d.name}`, d.description, d.layout, JSON.stringify(gadgets));
  res.status(201).json(serializeDashboard(db.prepare('SELECT * FROM dashboards WHERE id = ?').get(info.lastInsertRowid), req.user));
});
dashboards.delete('/api/2/dashboard/:id', (req, res) => {
  const d = getDash(req, true);
  db.prepare('DELETE FROM dashboards WHERE id = ?').run(d.id);
  db.prepare("DELETE FROM stars WHERE kind = 'dashboard' AND ref = ?").run(d.id);
  res.status(204).end();
});

// ---------------- Gadget data ----------------
const LIMIT = 10000;
function matching(req, jql) {
  const q = compileJql(jql || 'ORDER BY created DESC', { currentUserId: req.user.id });
  return db.prepare(`SELECT i.* FROM issues i WHERE ${q.where} ORDER BY ${q.orderBy} LIMIT ${LIMIT}`).all(...q.params);
}
const and = (base, clause) => {
  const [where, order] = (base || '').split(/\s+ORDER BY\s+/i);
  const w = where.trim();
  return `${w ? `(${w}) AND ` : ''}${clause}${order ? ` ORDER BY ${order}` : ''}`;
};
const q = (v) => `"${String(v).replace(/"/g, '\\"')}"`;

const STAT_TYPES = {
  project: { label: 'Project', of: (i, c) => [[c.project(i.project_id).key, c.project(i.project_id).name]], jql: (k) => `project = ${k}` },
  assignee: { label: 'Assignee', of: (i, c) => [[i.assignee_id ?? '', c.user(i.assignee_id)?.display_name ?? 'Unassigned']], jql: (k, c) => (k === '' ? 'assignee is EMPTY' : `assignee = ${q(c.user(Number(k)).email)}`) },
  reporter: { label: 'Reporter', of: (i, c) => [[i.reporter_id ?? '', c.user(i.reporter_id)?.display_name ?? 'None']], jql: (k, c) => (k === '' ? 'reporter is EMPTY' : `reporter = ${q(c.user(Number(k)).email)}`) },
  status: { label: 'Status', of: (i, c) => [[i.status_id, c.status(i.status_id).name]], jql: (k, c) => `status = ${q(c.status(Number(k)).name)}`, order: (k, c) => c.status(Number(k)).position },
  statusCategory: { label: 'Status category', of: (i, c) => [[c.status(i.status_id).category, { todo: 'To Do', inprogress: 'In Progress', done: 'Done' }[c.status(i.status_id).category]]], jql: (k) => `statusCategory = ${q({ todo: 'To Do', inprogress: 'In Progress', done: 'Done' }[k])}`, order: (k) => ['todo', 'inprogress', 'done'].indexOf(k) },
  priority: { label: 'Priority', of: (i) => [[i.priority, i.priority]], jql: (k) => `priority = ${k}`, order: (k) => ['Highest', 'High', 'Medium', 'Low', 'Lowest'].indexOf(k) },
  type: { label: 'Issue type', of: (i) => [[i.type, i.type]], jql: (k) => `type = ${k}` },
  labels: { label: 'Labels', of: (i) => { const l = JSON.parse(i.labels); return l.length ? l.map((x) => [x, x]) : [['', 'No labels']]; }, jql: (k) => (k === '' ? 'labels is EMPTY' : `labels = ${q(k)}`) },
  sprint: { label: 'Sprint', of: (i, c) => [[i.sprint_id ?? '', c.sprint(i.sprint_id)?.name ?? 'No sprint']], jql: (k) => (k === '' ? 'sprint is EMPTY' : `sprint = ${k}`) },
  parent: { label: 'Epic / parent', of: (i, c) => { const p = c.issue(i.parent_id); return [[p?.key ?? '', p ? `${p.key} ${p.summary}` : 'No parent']]; }, jql: (k) => (k === '' ? 'parent is EMPTY' : `parent = ${k}`) },
  resolution: { label: 'Resolution', of: (i) => [[i.resolution ?? '', i.resolution ?? 'Unresolved']], jql: (k) => `resolution = ${k === '' ? 'Unresolved' : q(k)}` },
};
function cache() {
  const memo = (sql) => { const m = new Map(); return (id) => { if (id == null) return null; if (!m.has(id)) m.set(id, db.prepare(sql).get(id)); return m.get(id); }; };
  return {
    user: memo('SELECT * FROM users WHERE id = ?'), status: memo('SELECT * FROM statuses WHERE id = ?'),
    project: memo('SELECT * FROM projects WHERE id = ?'), sprint: memo('SELECT * FROM sprints WHERE id = ?'),
    issue: memo('SELECT key, summary FROM issues WHERE id = ?'),
  };
}
const statType = (name) => {
  const s = STAT_TYPES[name];
  if (!s) throw new HttpError(400, `Unknown statistic type '${name}'. Use one of: ${Object.keys(STAT_TYPES).join(', ')}`);
  return s;
};

dashboards.get('/gadget/1.0/stattypes', (_req, res) => res.json(Object.entries(STAT_TYPES).map(([key, v]) => ({ key, label: v.label }))));

// Pie chart / Issue statistics: counts of matching issues grouped by one field
dashboards.get('/gadget/1.0/stats', (req, res) => {
  const st = statType(req.query.statType || 'status');
  const c = cache();
  const rows = matching(req, req.query.jql);
  const groups = new Map();
  for (const i of rows) for (const [k, label] of st.of(i, c)) {
    const key = String(k);
    if (!groups.has(key)) groups.set(key, { key, label, count: 0 });
    groups.get(key).count++;
  }
  const out = [...groups.values()].map((g) => ({ ...g, jql: and(req.query.jql, st.jql(g.key, c)) }));
  out.sort(st.order ? (a, b) => st.order(a.key, c) - st.order(b.key, c) : (a, b) => b.count - a.count || a.label.localeCompare(b.label));
  res.json({ statType: req.query.statType || 'status', label: st.label, total: rows.length, rows: out });
});

// Two-dimensional filter statistics
dashboards.get('/gadget/1.0/twodimensional', (req, res) => {
  const xs = statType(req.query.xstattype || 'status');
  const ys = statType(req.query.ystattype || 'assignee');
  const c = cache();
  const rows = matching(req, req.query.jql);
  const xMap = new Map(), yMap = new Map(), cells = new Map();
  for (const i of rows) for (const [xk, xl] of xs.of(i, c)) for (const [yk, yl] of ys.of(i, c)) {
    xMap.set(String(xk), xl); yMap.set(String(yk), yl);
    const k = `${xk}\u0000${yk}`;
    cells.set(k, (cells.get(k) ?? 0) + 1);
  }
  const sortKeys = (m, s) => [...m.keys()].sort(s.order ? (a, b) => s.order(a, c) - s.order(b, c) : (a, b) => String(m.get(a)).localeCompare(String(m.get(b))));
  const xKeys = sortKeys(xMap, xs), yKeys = sortKeys(yMap, ys);
  res.json({
    total: rows.length,
    xHeaders: xKeys.map((k) => ({ key: k, label: xMap.get(k), jql: and(req.query.jql, xs.jql(k, c)) })),
    rows: yKeys.map((yk) => ({
      key: yk, label: yMap.get(yk), jql: and(req.query.jql, ys.jql(yk, c)),
      cells: xKeys.map((xk) => ({ count: cells.get(`${xk}\u0000${yk}`) ?? 0, jql: and(req.query.jql, `${xs.jql(xk, c)} AND ${ys.jql(yk, c)}`) })),
      total: xKeys.reduce((a, xk) => a + (cells.get(`${xk}\u0000${yk}`) ?? 0), 0),
    })),
  });
});

// Time buckets for the time-series gadgets
function buckets(days, period) {
  const d = Math.min(Math.max(Number(days) || 30, 1), 365);
  const stepDays = period === 'weekly' ? 7 : period === 'monthly' ? 30 : 1;
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const out = [];
  for (let t = end.getTime() - d * 864e5; t < end.getTime(); t += stepDays * 864e5) {
    const s = new Date(t + 1); s.setHours(0, 0, 0, 0);
    out.push({ start: s.getTime(), end: Math.min(s.getTime() + stepDays * 864e5 - 1, end.getTime()) });
  }
  return out;
}

dashboards.get('/gadget/1.0/createdvsresolved', (req, res) => {
  const rows = matching(req, req.query.jql);
  const bs = buckets(req.query.days, req.query.period);
  const cumulative = req.query.cumulative === 'true';
  let cc = 0, cr = 0;
  const periods = bs.map((b) => {
    const created = rows.filter((i) => { const t = Date.parse(i.created_at); return t >= b.start && t <= b.end; }).length;
    const resolved = rows.filter((i) => { const t = i.resolved_at && Date.parse(i.resolved_at); return t && t >= b.start && t <= b.end; }).length;
    cc += created; cr += resolved;
    return { start: new Date(b.start).toISOString(), created: cumulative ? cc : created, resolved: cumulative ? cr : resolved };
  });
  res.json({ cumulative, periods, totals: { created: cc, resolved: cr } });
});

dashboards.get('/gadget/1.0/timeseries', (req, res) => {
  const metric = req.query.metric;
  const rows = matching(req, req.query.jql);
  const bs = buckets(req.query.days, req.query.period);
  let periods;
  if (metric === 'averageage') {
    // average age (days) of issues that were unresolved at the end of each period
    periods = bs.map((b) => {
      const open = rows.filter((i) => Date.parse(i.created_at) <= b.end && (!i.resolved_at || Date.parse(i.resolved_at) > b.end));
      const avg = open.length ? open.reduce((a, i) => a + (b.end - Date.parse(i.created_at)), 0) / open.length / 864e5 : 0;
      return { start: new Date(b.start).toISOString(), value: Math.round(avg * 10) / 10, count: open.length };
    });
  } else if (metric === 'resolutiontime') {
    // average days to resolve for issues resolved in each period
    periods = bs.map((b) => {
      const done = rows.filter((i) => i.resolved_at && Date.parse(i.resolved_at) >= b.start && Date.parse(i.resolved_at) <= b.end);
      const avg = done.length ? done.reduce((a, i) => a + (Date.parse(i.resolved_at) - Date.parse(i.created_at)), 0) / done.length / 864e5 : 0;
      return { start: new Date(b.start).toISOString(), value: Math.round(avg * 10) / 10, count: done.length };
    });
  } else if (metric === 'recentlycreated') {
    // issues created per period, split by whether they are resolved now
    periods = bs.map((b) => {
      const made = rows.filter((i) => { const t = Date.parse(i.created_at); return t >= b.start && t <= b.end; });
      const resolved = made.filter((i) => i.resolved_at).length;
      return { start: new Date(b.start).toISOString(), resolved, unresolved: made.length - resolved };
    });
  } else throw new HttpError(400, 'metric must be averageage, resolutiontime or recentlycreated');
  res.json({ metric, periods });
});

// Activity stream: issue creations, field changes and comments, newest first
dashboards.get('/gadget/1.0/activity', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  // only what happened in projects this person may see (compileJql adds that limit)
  const cq = compileJql(req.query.jql || '', { currentUserId: req.user.id });
  const scope = `issue_id IN (SELECT i.id FROM issues i WHERE ${cq.where})`;
  const params = cq.params;
  const rows = db.prepare(`
    SELECT * FROM (
      SELECT 'changed' AS kind, issue_id, author_id, created_at, field, from_value, to_value, NULL AS body FROM changelog WHERE field != 'description' AND ${scope}
      UNION ALL SELECT 'commented', issue_id, author_id, created_at, NULL, NULL, NULL, body FROM comments WHERE ${scope}
      UNION ALL SELECT 'created', id, reporter_id, created_at, NULL, NULL, NULL, NULL FROM issues WHERE ${scope.replace('issue_id', 'id')}
    ) ORDER BY created_at DESC LIMIT ?`).all(...params, ...params, ...params, limit);
  const c = cache();
  res.json({
    items: rows.map((r) => {
      const issue = db.prepare('SELECT key, summary, type FROM issues WHERE id = ?').get(r.issue_id);
      return {
        kind: r.kind, time: r.created_at, author: serializeUser(c.user(r.author_id)),
        issue: issue && { key: issue.key, summary: issue.summary, type: issue.type },
        field: r.field, fromString: r.from_value, toString: r.to_value, body: r.body?.slice(0, 280) ?? null,
      };
    }).filter((x) => x.issue),
  });
});

// Filter results-style gadgets share the search API; this convenience endpoint returns issues + total
dashboards.get('/gadget/1.0/issues', (req, res) => {
  const qq = compileJql(req.query.jql || 'ORDER BY updated DESC', { currentUserId: req.user.id });
  const max = Math.min(Number(req.query.maxResults) || 10, 50);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM issues i WHERE ${qq.where}`).get(...qq.params).n;
  const rows = db.prepare(`SELECT i.* FROM issues i WHERE ${qq.where} ORDER BY ${qq.orderBy} LIMIT ?`).all(...qq.params, max);
  res.json({ total, issues: serializeIssues(rows) });
});
