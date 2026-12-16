// The timeline (roadmap): a project's epics and the issues in them, on a time bar.
//
// GET /rest/trackr/1.0/project/:key/timeline answers with what the page draws:
// - epics and their child issues (sub-tasks stay with their parent), each with its own start and due dates;
// - an epic with no dates of its own gets the span of its children, marked `derived`, so it still shows;
// - progress per epic (issues done, in progress, to do);
// - dependencies: "A blocks B" links between issues on the timeline, flagged `late` when A ends after B starts;
// - the project's sprints, for the band at the top.
// Only issues the viewer may see are included. Dates are changed with the issue API (startDate and duedate), so
// the usual permissions, workflow rules, history and notifications apply.
import { Router } from 'express';
import { db, HttpError } from './db.js';
import { authenticate } from './auth.js';
import { assertProject, can, issueSeenSql } from './permissions.js';
import { serializeUser } from './issues.js';

const day = (v) => (v ? String(v).slice(0, 10) : null);

export function timelineOf(user, project, { done = true } = {}) {
  const seen = issueSeenSql(user, 'i');
  const rows = db.prepare(`
    SELECT i.id, i.key, i.type, i.summary, i.parent_id, i.start_date, i.due_date, i.rank, i.resolved_at, i.created_at,
           s.name AS status, s.category, u.id AS uid
    FROM issues i JOIN statuses s ON s.id = i.status_id LEFT JOIN users u ON u.id = i.assignee_id
    WHERE i.project_id = ? AND i.type != 'Subtask' AND ${seen.sql}
    ORDER BY i.rank, i.id`).all(project.id, ...seen.params);
  const users = new Map();
  const userOf = (id) => {
    if (!id) return null;
    if (!users.has(id)) users.set(id, serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
    return users.get(id);
  };
  const item = (r) => ({
    key: r.key, type: r.type, summary: r.summary, status: r.status, statusCategory: r.category,
    assignee: userOf(r.uid), start: day(r.start_date), due: day(r.due_date),
  });
  const epics = rows.filter((r) => r.type === 'Epic');
  const epicIds = new Set(epics.map((e) => e.id));
  const children = new Map(epics.map((e) => [e.id, []]));
  const loose = [];
  for (const r of rows) {
    if (r.type === 'Epic') continue;
    if (r.parent_id && epicIds.has(r.parent_id)) children.get(r.parent_id).push(r);
    else if (r.start_date || r.due_date) loose.push(r); // scheduled work outside any epic still shows
  }
  const keep = (r) => done || r.category !== 'done';
  const out = epics.filter(keep).map((e) => {
    const kids = children.get(e.id);
    const progress = { todo: 0, inprogress: 0, done: 0 };
    for (const k of kids) progress[k.category] += 1;
    const it = { ...item(e), progress, children: kids.filter(keep).map(item) };
    if (!it.start && !it.due) {
      const starts = kids.map((k) => day(k.start_date) ?? day(k.due_date)).filter(Boolean).sort();
      const ends = kids.map((k) => day(k.due_date) ?? day(k.start_date)).filter(Boolean).sort();
      if (starts.length) Object.assign(it, { start: starts[0], due: ends.at(-1), derived: true });
    }
    return it;
  });
  const shown = new Map();
  for (const e of out) { shown.set(e.key, e); for (const c of e.children) shown.set(c.key, c); }
  const others = loose.filter(keep).map(item);
  for (const o of others) shown.set(o.key, o);
  const ids = [...shown.keys()];
  const dependencies = [];
  if (ids.length) {
    const q = ids.map(() => '?').join(',');
    for (const l of db.prepare(`SELECT a.key AS source, b.key AS target FROM issue_links l JOIN issues a ON a.id = l.source_id JOIN issues b ON b.id = l.target_id
      WHERE l.type = 'Blocks' AND a.key IN (${q}) AND b.key IN (${q})`).all(...ids, ...ids)) {
      const a = shown.get(l.source), b = shown.get(l.target);
      const aEnd = a.due ?? a.start, bStart = b.start ?? b.due;
      dependencies.push({ from: l.source, to: l.target, late: !!(aEnd && bStart && aEnd > bStart) });
    }
  }
  const sprints = db.prepare("SELECT id, name, state, start_date, end_date, completed_at FROM sprints WHERE project_id = ? AND start_date IS NOT NULL ORDER BY start_date")
    .all(project.id).map((s) => ({ id: String(s.id), name: s.name, state: s.state, start: day(s.start_date), end: day(s.completed_at ?? s.end_date) }));
  return {
    project: { key: project.key, name: project.name },
    epics: out, other: others, dependencies, sprints,
    canSchedule: can(user, project, 'editIssues'), canCreate: can(user, project, 'createIssues'),
  };
}

export const timelineApi = Router();
timelineApi.get('/project/:key/timeline', authenticate, (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(req.params.key));
  if (!p) throw new HttpError(404, `No project could be found with key '${req.params.key}'.`);
  assertProject(req.user, p, 'browse');
  res.json(timelineOf(req.user, p, { done: req.query.done !== 'false' }));
});
