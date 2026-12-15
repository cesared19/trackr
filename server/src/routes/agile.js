// Agile API — mirrors Jira Software's /rest/agile/1.0 (boards, sprints, backlog, ranking).
// Each project has exactly one board whose id is the project key.
import { can, issueLevelSql } from '../permissions.js';
import { Router } from 'express';
import { db, tx, now, HttpError, bus, afterCommit } from '../db.js';
import { authenticate } from '../auth.js';
import { serializeIssues, getIssueRow, updateIssue, serializeStatus, publicUrl } from '../issues.js';
import { compileJql } from '../jql.js';
import { projectStatuses } from '../workflows.js';
import { currentViewer } from '../viewer.js';
import { sprintReport } from '../reports.js';

export const agile = Router();
agile.use(authenticate);

// A board is addressed by its numeric id (as in Jira) or, for Trackr's own client, by the project key
const getProject = (key) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? OR id = ?').get(String(key), /^\d+$/.test(String(key)) ? Number(key) : -1);
  if (!p) throw new HttpError(404, `Board not found: ${key}`);
  return p;
};
const getSprint = (id) => {
  const s = db.prepare('SELECT * FROM sprints WHERE id = ?').get(Number(id));
  if (!s) throw new HttpError(404, 'Sprint not found.');
  return s;
};
/** The security-level condition for the person asking (issues they can't see don't count toward sprint totals either). */
const seenLevels = (a = 'i') => { const v = currentViewer(); return v ? issueLevelSql(v, a) : { sql: '1=1', params: [] }; };
const serializeSprint = (s) => {
  const lvl = seenLevels();
  const stats = db.prepare(
    `SELECT COUNT(*) AS issues, COALESCE(SUM(i.story_points), 0) AS points,
            COALESCE(SUM(CASE WHEN st.category = 'done' THEN i.story_points END), 0) AS donePoints,
            SUM(CASE WHEN st.category = 'done' THEN 1 ELSE 0 END) AS doneIssues
     FROM issues i JOIN statuses st ON st.id = i.status_id WHERE i.sprint_id = ? AND i.type != 'Subtask' AND ${lvl.sql}`
  ).get(s.id, ...lvl.params);
  return {
    id: s.id, name: s.name, goal: s.goal, state: s.state, startDate: s.start_date, endDate: s.end_date,
    completeDate: s.completed_at, originBoardId: s.project_id, createdDate: s.created_at,
    self: `${publicUrl()}/rest/agile/1.0/sprint/${s.id}`,
    stats: { ...stats, doneIssues: stats.doneIssues ?? 0 },
  };
};

// Optional extra JQL filter applied on top of board queries (quick filters / search box)
function boardWhere(req, baseWhere, baseParams) {
  const lvl = issueLevelSql(req.user, 'i'); // issues behind a security level someone isn't in stay off their board
  baseWhere = `(${baseWhere}) AND ${lvl.sql}`;
  baseParams = [...baseParams, ...lvl.params];
  if (!req.query.jql) return { where: baseWhere, params: baseParams };
  const q = compileJql(req.query.jql, { currentUserId: req.user.id });
  return { where: `(${baseWhere}) AND (${q.where})`, params: [...baseParams, ...q.params] };
}
function boardIssues(req, baseWhere, baseParams, order = 'i.rank ASC') {
  const { where, params } = boardWhere(req, baseWhere, baseParams);
  return serializeIssues(db.prepare(`SELECT i.* FROM issues i WHERE ${where} ORDER BY ${order}`).all(...params));
}
/** Jira's paged issue list ({ startAt, maxResults, total, issues }); unpaged when maxResults isn't given. */
function pagedIssues(req, baseWhere, baseParams) {
  const { where, params } = boardWhere(req, baseWhere, baseParams);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM issues i WHERE ${where}`).get(...params).n;
  const startAt = Math.max(Number(req.query.startAt) || 0, 0);
  const maxResults = req.query.maxResults ? Math.min(Math.max(Number(req.query.maxResults) || 50, 1), 1000) : total;
  const rows = db.prepare(`SELECT i.* FROM issues i WHERE ${where} ORDER BY i.rank ASC LIMIT ? OFFSET ?`).all(...params, maxResults, startAt);
  return { expand: 'schema,names', startAt, maxResults, total, isLast: startAt + rows.length >= total, issues: serializeIssues(rows) };
}
const serializeBoard = (p) => ({
  id: p.id, self: `${publicUrl()}/rest/agile/1.0/board/${p.id}`, name: `${p.key} board`, type: p.type,
  key: p.key, // Trackr's client addresses boards by project key
  location: { projectId: p.id, projectKey: p.key, projectName: p.name, displayName: `${p.name} (${p.key})`, projectTypeKey: 'software', name: p.name },
});

agile.get('/board', (req, res) => {
  const name = String(req.query.name ?? '').toLowerCase();
  const pk = req.query.projectKeyOrId ? String(req.query.projectKeyOrId) : null;
  const all = db.prepare('SELECT * FROM projects ORDER BY name').all().filter((p) => can(req.user, p, 'browse')).map(serializeBoard)
    .filter((b) => (!name || b.name.toLowerCase().includes(name) || b.location.projectName.toLowerCase().includes(name)) && (!req.query.type || req.query.type.split(',').includes(b.type))
      && (!pk || b.location.projectKey === pk || String(b.id) === pk));
  const startAt = Math.max(Number(req.query.startAt) || 0, 0);
  const maxResults = Math.min(Math.max(Number(req.query.maxResults) || 50, 1), 50);
  const values = all.slice(startAt, startAt + maxResults);
  res.json({ maxResults, startAt, total: all.length, isLast: startAt + values.length >= all.length, values });
});
agile.get('/board/:key', (req, res, next) => (req.params.key.includes('.') ? next() : res.json(serializeBoard(getProject(req.params.key)))));

agile.get('/board/:key/configuration', (req, res) => {
  const p = getProject(req.params.key);
  const statuses = projectStatuses(p.id); // the board's columns follow the project's workflow
  res.json({
    id: p.id, name: `${p.key} board`, type: p.type, self: `${publicUrl()}/rest/agile/1.0/board/${p.id}/configuration`,
    location: { type: 'project', key: p.key, id: String(p.id) },
    filter: { id: String(p.id), self: `${publicUrl()}/rest/api/3/filter/${p.id}` },
    columnConfig: { columns: statuses.map((s) => ({ name: s.name, statuses: [{ ...serializeStatus(s), self: `${publicUrl()}/rest/api/3/status/${s.id}` }] })), constraintType: 'issueCount' },
    ranking: { rankCustomFieldId: 10019 },
    estimation: { field: { fieldId: 'storyPoints', displayName: 'Story Points' } },
  });
});

agile.get('/board/:key/sprint', (req, res) => {
  const p = getProject(req.params.key);
  const states = (req.query.state ?? 'active,future').split(',');
  const rows = db.prepare(`SELECT * FROM sprints WHERE project_id = ? AND state IN (${states.map(() => '?').join(',')})
    ORDER BY CASE state WHEN 'closed' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, id`).all(p.id, ...states);
  const startAt = Math.max(Number(req.query.startAt) || 0, 0);
  const maxResults = Math.min(Math.max(Number(req.query.maxResults) || 50, 1), 50);
  const values = rows.slice(startAt, startAt + maxResults).map(serializeSprint);
  res.json({ maxResults, startAt, total: rows.length, isLast: startAt + values.length >= rows.length, values });
});

agile.get('/board/:key/sprint/:id/issue', (req, res) => {
  const p = getProject(req.params.key);
  const s = getSprint(req.params.id);
  if (s.project_id !== p.id) throw new HttpError(404, 'Sprint not found on this board.');
  res.json(pagedIssues(req, "i.sprint_id = ? AND i.type != 'Epic'", [s.id]));
});

// Board view: issues of the active sprint (scrum) or all non-epic issues (kanban); sub-tasks excluded like Jira's default
agile.get('/board/:key/issue', (req, res) => {
  const p = getProject(req.params.key);
  const active = db.prepare("SELECT * FROM sprints WHERE project_id = ? AND state = 'active' ORDER BY id LIMIT 1").get(p.id);
  let where, params;
  if (p.type === 'kanban') {
    // Kanban hides Done issues resolved more than 14 days ago
    where = `i.project_id = ? AND i.type NOT IN ('Epic','Subtask') AND (i.resolved_at IS NULL OR i.resolved_at > ?)`;
    params = [p.id, new Date(Date.now() - 14 * 864e5).toISOString()];
  } else {
    where = active ? `i.sprint_id = ? AND i.type NOT IN ('Epic','Subtask')` : '0';
    params = active ? [active.id] : [];
  }
  res.json({ sprint: active ? serializeSprint(active) : null, ...pagedIssues(req, where, params) });
});

// Backlog view: every sprint (active+future) with its issues, then the backlog
agile.get('/board/:key/backlog', (req, res) => {
  const p = getProject(req.params.key);
  const sprints = db.prepare("SELECT * FROM sprints WHERE project_id = ? AND state != 'closed' ORDER BY CASE state WHEN 'active' THEN 0 ELSE 1 END, id").all(p.id);
  res.json({
    sprints: sprints.map((s) => ({ ...serializeSprint(s), issues: boardIssues(req, "i.sprint_id = ? AND i.type NOT IN ('Epic','Subtask')", [s.id]) })),
    backlog: boardIssues(req, "i.project_id = ? AND i.sprint_id IS NULL AND i.type NOT IN ('Epic','Subtask') AND i.resolved_at IS NULL", [p.id]),
    epics: boardIssues(req, "i.project_id = ? AND i.type = 'Epic'", [p.id]),
  });
});

agile.get('/board/:key/epic', (req, res) => {
  const p = getProject(req.params.key);
  res.json({ values: serializeIssues(db.prepare("SELECT * FROM issues WHERE project_id = ? AND type = 'Epic' ORDER BY rank").all(p.id)) });
});

// ----- Sprints -----
agile.post('/sprint', (req, res) => {
  const { originBoardId, name, goal = '', startDate = null, endDate = null } = req.body ?? {};
  const p = getProject(originBoardId);
  const n = db.prepare('SELECT COUNT(*) AS n FROM sprints WHERE project_id = ?').get(p.id).n + 1;
  const info = db.prepare('INSERT INTO sprints (project_id, name, goal, start_date, end_date) VALUES (?,?,?,?,?)')
    .run(p.id, name || `${p.key} Sprint ${n}`, goal, startDate, endDate);
  const sprint = serializeSprint(getSprint(info.lastInsertRowid));
  bus.emit('sprint_created', { sprint, actorId: req.user.id });
  res.status(201).json(sprint);
});

agile.get('/sprint/:id', (req, res) => res.json(serializeSprint(getSprint(req.params.id))));
agile.get('/sprint/:id/report', (req, res) => res.json(sprintReport(req.params.id)));

agile.get('/sprint/:id/issue', (req, res) => {
  const s = getSprint(req.params.id);
  res.json(pagedIssues(req, 'i.sprint_id = ?', [s.id]));
});

/**
 * Update a sprint. Setting state:'active' starts it; state:'closed' completes it.
 * On completion, unfinished issues move to `moveIncompleteTo` (a sprint id) or the backlog.
 */
agile.post('/sprint/:id', (req, res) => {
  const s = getSprint(req.params.id);
  const b = req.body ?? {};
  tx(() => {
    if (b.state === 'active' && s.state !== 'active') {
      if (s.state !== 'future') throw new HttpError(400, 'Only future sprints can be started.');
      if (db.prepare("SELECT 1 FROM sprints WHERE project_id = ? AND state = 'active'").get(s.project_id))
        throw new HttpError(400, 'This board already has an active sprint. Complete it first.');
      const start = b.startDate ?? now();
      const end = b.endDate ?? new Date(Date.parse(start) + 14 * 864e5).toISOString();
      db.prepare("UPDATE sprints SET state = 'active', start_date = ?, end_date = ?, activated_at = ? WHERE id = ?").run(start, end, now(), s.id);
      afterCommit(() => bus.emit('sprint_started', { sprint: serializeSprint(getSprint(s.id)), actorId: req.user.id }));
    } else if (b.state === 'closed' && s.state !== 'closed') {
      if (s.state !== 'active') throw new HttpError(400, 'Only the active sprint can be completed.');
      const target = b.moveIncompleteTo ? getSprint(b.moveIncompleteTo) : null;
      if (target && (target.project_id !== s.project_id || target.state === 'closed')) throw new HttpError(400, 'Invalid target sprint.');
      // Snapshot the sprint as it closes (used by the sprint report), and timestamp completion
      // *before* moving open issues out so the report doesn't count those moves as removals.
      const completedAt = now();
      const members = db.prepare(`SELECT i.id, i.key, i.story_points, st.category FROM issues i JOIN statuses st ON st.id = i.status_id
        WHERE i.sprint_id = ? AND i.type != 'Subtask'`).all(s.id);
      const snapshot = members.map((m) => ({ id: m.id, key: m.key, points: m.story_points, done: m.category === 'done' }));
      db.prepare("UPDATE sprints SET state = 'closed', completed_at = ?, completion_snapshot = ? WHERE id = ?").run(completedAt, JSON.stringify(snapshot), s.id);
      for (const m of members.filter((x) => x.category !== 'done')) updateIssue(m.key, { sprint: target?.id ?? null }, req.user.id);
      afterCommit(() => bus.emit('sprint_closed', { sprint: serializeSprint(getSprint(s.id)), actorId: req.user.id }));
    }
    if (b.name !== undefined || b.goal !== undefined || (b.state === undefined && (b.startDate || b.endDate))) {
      db.prepare('UPDATE sprints SET name = ?, goal = ?, start_date = ?, end_date = ? WHERE id = ?').run(
        b.name ?? s.name, b.goal ?? s.goal, b.startDate ?? s.start_date, b.endDate ?? s.end_date, s.id);
    }
  });
  res.json(serializeSprint(getSprint(s.id)));
});

agile.delete('/sprint/:id', (req, res) => {
  const s = getSprint(req.params.id);
  if (s.state === 'active') throw new HttpError(400, 'Cannot delete an active sprint.');
  db.prepare('UPDATE issues SET sprint_id = NULL WHERE sprint_id = ?').run(s.id);
  db.prepare('DELETE FROM sprints WHERE id = ?').run(s.id);
  res.status(204).end();
});

// Move issues into a sprint / back to the backlog
agile.post('/sprint/:id/issue', (req, res) => {
  const s = getSprint(req.params.id);
  tx(() => (req.body?.issues ?? []).forEach((k) => updateIssue(k, { sprint: s.id }, req.user.id)));
  res.status(204).end();
});
agile.post('/backlog/issue', (req, res) => {
  tx(() => (req.body?.issues ?? []).forEach((k) => updateIssue(k, { sprint: null }, req.user.id)));
  res.status(204).end();
});

// Rank issues before/after another issue (drag-and-drop ordering)
agile.put('/issue/rank', (req, res) => {
  const { issues = [], rankBeforeIssue, rankAfterIssue } = req.body ?? {};
  if (!rankBeforeIssue && !rankAfterIssue) throw new HttpError(400, 'rankBeforeIssue or rankAfterIssue is required.');
  tx(() => {
    const anchor = getIssueRow(rankBeforeIssue ?? rankAfterIssue);
    const ids = issues.map((k) => getIssueRow(k).id);
    const neighbour = rankBeforeIssue
      ? db.prepare(`SELECT MAX(rank) AS r FROM issues WHERE project_id = ? AND rank < ? AND id NOT IN (${ids.map(() => '?').join(',') || 'NULL'})`).get(anchor.project_id, anchor.rank, ...ids).r
      : db.prepare(`SELECT MIN(rank) AS r FROM issues WHERE project_id = ? AND rank > ? AND id NOT IN (${ids.map(() => '?').join(',') || 'NULL'})`).get(anchor.project_id, anchor.rank, ...ids).r;
    const lo = rankBeforeIssue ? (neighbour ?? anchor.rank - 1) : anchor.rank;
    const hi = rankBeforeIssue ? anchor.rank : (neighbour ?? anchor.rank + 1);
    const step = (hi - lo) / (ids.length + 1);
    ids.forEach((id, i) => db.prepare('UPDATE issues SET rank = ? WHERE id = ?').run(lo + step * (i + 1), id));
    // Re-space ranks if they get too close (float precision)
    if (step < 1e-6) {
      const all = db.prepare('SELECT id FROM issues WHERE project_id = ? ORDER BY rank').all(anchor.project_id);
      all.forEach((r, i) => db.prepare('UPDATE issues SET rank = ? WHERE id = ?').run(i + 1, r.id));
    }
  });
  res.status(204).end();
});

// Sprint report / velocity
agile.get('/board/:key/velocity', (req, res) => {
  const p = getProject(req.params.key);
  const closed = db.prepare("SELECT * FROM sprints WHERE project_id = ? AND state = 'closed' ORDER BY completed_at DESC LIMIT 7").all(p.id).reverse();
  res.json({
    sprints: closed.map((s) => {
      const lvl = seenLevels();
      const done = db.prepare(`SELECT COALESCE(SUM(i.story_points),0) AS pts FROM issues i JOIN statuses st ON st.id = i.status_id
        WHERE i.sprint_id = ? AND st.category = 'done' AND i.type != 'Subtask' AND ${lvl.sql}`).get(s.id, ...lvl.params).pts;
      // Committed = completed + whatever was carried out of the sprint when it closed
      const carried = db.prepare(`SELECT COALESCE(SUM(i.story_points),0) AS pts FROM issues i
        WHERE i.type != 'Subtask' AND ${lvl.sql} AND EXISTS (SELECT 1 FROM changelog c WHERE c.issue_id = i.id AND c.field = 'Sprint'
          AND c.from_value = ? AND c.created_at >= ?)`).get(...lvl.params, s.name, s.start_date ?? s.created_at).pts;
      return { id: s.id, name: s.name, completed: done, committed: done + carried, completeDate: s.completed_at };
    }),
  });
});
