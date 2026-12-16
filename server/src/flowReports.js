// Flow reports for a project, rebuilt from each issue's status history (the changelog):
// - cumulative flow: how many issues were in To Do, In Progress and Done at the end of each day;
// - control chart: for each issue resolved in the period, its cycle time (first start of work → resolved) and lead
//   time (created → resolved), with the average, median and 85th percentile.
// Epics are left out (they hold work rather than being worked). Only issues the viewer may see count.
import { Router } from 'express';
import { db, HttpError } from './db.js';
import { authenticate } from './auth.js';
import { assertProject, issueSeenSql } from './permissions.js';

const DAY = 864e5;
const ms = (iso) => Date.parse(iso);

function projectIssues(user, project) {
  const seen = issueSeenSql(user, 'i');
  return db.prepare(`SELECT i.id, i.key, i.summary, i.type, i.status_id, i.created_at, i.resolved_at FROM issues i
    WHERE i.project_id = ? AND i.type != 'Epic' AND ${seen.sql}`).all(project.id, ...seen.params);
}

/** For each issue: its status changes in order, and the status it started in. */
function histories(issues) {
  const statuses = db.prepare('SELECT * FROM statuses').all();
  const byId = new Map(statuses.map((s) => [s.id, s]));
  const byName = new Map(statuses.map((s) => [s.name.toLowerCase(), s]));
  const statusOf = (id, name) => (id != null && byId.get(Number(id))) || byName.get(String(name ?? '').toLowerCase()) || null;
  const q = db.prepare("SELECT from_id, to_id, from_value, to_value, created_at FROM changelog WHERE issue_id = ? AND field = 'status' ORDER BY created_at, id");
  return issues.map((i) => {
    const changes = q.all(i.id).map((c) => ({ at: ms(c.created_at), from: statusOf(c.from_id, c.from_value), to: statusOf(c.to_id, c.to_value) }));
    const first = changes[0]?.from ?? byId.get(i.status_id);
    return { issue: i, created: ms(i.created_at), first, changes, now: byId.get(i.status_id) };
  });
}
const statusAt = (h, t) => {
  if (t < h.created) return null;
  let s = h.first;
  for (const c of h.changes) { if (c.at <= t) s = c.to ?? s; else break; }
  return s;
};

const clampDays = (v, d) => Math.min(Math.max(Number(v) || d, 7), 365);
const endOfDay = (t) => Math.floor(t / DAY) * DAY + DAY - 1; // days in UTC

export function cumulativeFlow(user, project, { days = 30, now = Date.now() } = {}) {
  days = clampDays(days, 30);
  const hs = histories(projectIssues(user, project));
  const ends = Array.from({ length: days }, (_, k) => Math.min(now, endOfDay(now - (days - 1 - k) * DAY)));
  const series = { todo: [], inprogress: [], done: [] };
  for (const t of ends) {
    const n = { todo: 0, inprogress: 0, done: 0 };
    for (const h of hs) { const s = statusAt(h, t); if (s) n[s.category] += 1; }
    for (const k of Object.keys(series)) series[k].push(n[k]);
  }
  // days before the first issue existed are left off (keeping at least a week), so a young project fills the chart
  let skip = 0;
  while (skip < days - 7 && !series.todo[skip] && !series.inprogress[skip] && !series.done[skip]) skip += 1;
  for (const k of Object.keys(series)) series[k] = series[k].slice(skip);
  return { days: ends.slice(skip).map((t) => new Date(t).toISOString().slice(0, 10)), series };
}

const percentile = (sorted, p) => {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};
const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
function stats(values) {
  const s = [...values].sort((a, b) => a - b);
  return { count: s.length, average: round1(s.length ? s.reduce((a, b) => a + b, 0) / s.length : null), median: round1(percentile(s, 0.5)), p85: round1(percentile(s, 0.85)) };
}

export function controlChart(user, project, { days = 90, now = Date.now() } = {}) {
  days = clampDays(days, 90);
  const from = endOfDay(now - days * DAY) + 1;
  const hs = histories(projectIssues(user, project).filter((i) => i.resolved_at && ms(i.resolved_at) >= from));
  const points = [];
  for (const h of hs) {
    if (h.now?.category !== 'done') continue;
    const resolved = ms(h.issue.resolved_at);
    // work started the first time it went into an "in progress" status; straight to done counts from creation
    const started = h.first?.category === 'inprogress' ? h.created : (h.changes.find((c) => c.to?.category === 'inprogress')?.at ?? h.created);
    points.push({
      key: h.issue.key, summary: h.issue.summary, type: h.issue.type, resolved: h.issue.resolved_at,
      cycleDays: round1(Math.max(0, resolved - Math.min(started, resolved)) / DAY), leadDays: round1(Math.max(0, resolved - h.created) / DAY),
    });
  }
  points.sort((a, b) => ms(a.resolved) - ms(b.resolved));
  return { from: new Date(from).toISOString().slice(0, 10), to: new Date(now).toISOString().slice(0, 10), points,
    cycle: stats(points.map((p) => p.cycleDays)), lead: stats(points.map((p) => p.leadDays)) };
}

export const flowApi = Router();
const projectOf = (req) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(req.params.key));
  if (!p) throw new HttpError(404, `No project could be found with key '${req.params.key}'.`);
  assertProject(req.user, p, 'browse');
  return p;
};
flowApi.get('/project/:key/reports/cumulative-flow', authenticate, (req, res) => res.json(cumulativeFlow(req.user, projectOf(req), { days: req.query.days })));
flowApi.get('/project/:key/reports/control-chart', authenticate, (req, res) => res.json(controlChart(req.user, projectOf(req), { days: req.query.days })));
