/**
 * Sprint report + burndown, reconstructed from the changelog (Jira's "Sprint Report" and "Burndown Chart").
 *
 * For every issue that was ever in the sprint we replay its Sprint, status and Story Points history,
 * so we can answer "was it in the sprint / done / how big at time t?" for any t.
 */
import { db, HttpError } from './db.js';
import { currentViewer } from './viewer.js';
import { canPassLevel } from './permissions.js';
import { serializeIssues } from './issues.js';

const ms = (iso) => Date.parse(iso);

function timeline(changes, initial) {
  // changes: [{at, from, to}] sorted asc. Value at t = last `to` with at <= t, else initial.
  return (t) => {
    let v = initial;
    for (const c of changes) { if (c.at <= t) v = c.to; else break; }
    return v;
  };
}

function issueHistory(issue, sprint, statusById, statusByName) {
  const rows = db.prepare("SELECT * FROM changelog WHERE issue_id = ? AND field IN ('Sprint','status','Story Points') ORDER BY created_at, id").all(issue.id);
  const sid = String(sprint.id);
  const sprintId = (id, name) => (id != null ? String(id) : name == null ? '' : name === sprint.name ? sid : `name:${name}`);
  const statusId = (id, name) => (id != null ? Number(id) : statusByName.get(String(name).toLowerCase())?.id ?? null);
  const num = (v) => (v == null || v === '' ? null : Number(v));

  const sc = rows.filter((r) => r.field === 'Sprint').map((r) => ({ at: ms(r.created_at), from: sprintId(r.from_id, r.from_value), to: sprintId(r.to_id, r.to_value) }));
  const st = rows.filter((r) => r.field === 'status').map((r) => ({ at: ms(r.created_at), from: statusId(r.from_id, r.from_value), to: statusId(r.to_id, r.to_value) }));
  const pc = rows.filter((r) => r.field === 'Story Points').map((r) => ({ at: ms(r.created_at), from: num(r.from_id ?? r.from_value), to: num(r.to_id ?? r.to_value) }));

  const created = ms(issue.created_at);
  const sprintAt = timeline(sc, sc[0]?.from ?? (issue.sprint_id == null ? '' : String(issue.sprint_id)));
  const statusAt = timeline(st, st[0]?.from ?? issue.status_id);
  const pointsAt = timeline(pc, pc.length ? pc[0].from : issue.story_points);
  return {
    issue, sprintChanges: sc, statusChanges: st, pointChanges: pc,
    member: (t) => t >= created && sprintAt(t) === sid,
    done: (t) => statusById.get(statusAt(t))?.category === 'done',
    points: (t) => pointsAt(t),
  };
}

export function sprintReport(sprintId) {
  const sprint = db.prepare('SELECT * FROM sprints WHERE id = ?').get(Number(sprintId));
  if (!sprint) throw new HttpError(404, 'Sprint not found.');
  if (sprint.state === 'future' || !sprint.start_date) throw new HttpError(400, 'This sprint has not started yet, so there is no report.');

  const statuses = db.prepare('SELECT * FROM statuses').all();
  const statusById = new Map(statuses.map((s) => [s.id, s]));
  const statusByName = new Map(statuses.map((s) => [s.name.toLowerCase(), s]));
  const closed = sprint.state === 'closed';
  // Scope baseline = when the sprint was actually started (a start date picked in the past
  // must not turn the issues planned into it into "added during sprint").
  const T0 = Math.max(ms(sprint.start_date), sprint.activated_at ? ms(sprint.activated_at) : -Infinity);
  const T1 = closed ? ms(sprint.completed_at) - 1 : Date.now(); // closing moves happen at completed_at; exclude them
  const sid = String(sprint.id);

  const candidates = db.prepare(`
    SELECT * FROM issues i WHERE i.type NOT IN ('Epic','Subtask') AND (
      i.sprint_id = ? OR EXISTS (SELECT 1 FROM changelog c WHERE c.issue_id = i.id AND c.field = 'Sprint'
        AND (c.from_id = ? OR c.to_id = ? OR c.from_value = ? OR c.to_value = ?)))`).all(sprint.id, sid, sid, sprint.name, sprint.name);
  const viewer = currentViewer();
  const hist = candidates.filter((i) => !viewer || canPassLevel(viewer, i)).map((i) => issueHistory(i, sprint, statusById, statusByName));

  // Membership at close: the stored snapshot for closed sprints, live state for the active one
  const snapshot = closed && sprint.completion_snapshot ? JSON.parse(sprint.completion_snapshot) : null;
  const endMember = (h) => (snapshot ? snapshot.some((s) => s.id === h.issue.id) : h.issue.sprint_id === sprint.id);
  const endDone = (h) => (snapshot ? !!snapshot.find((s) => s.id === h.issue.id)?.done : h.done(T1));
  const joinedDuring = (h) => h.sprintChanges.some((c) => c.to === sid && c.at > T0 && c.at <= T1);
  const everDuring = (h) => h.member(T0) || joinedDuring(h);
  const addedAfterStart = (h) => !h.member(T0) && joinedDuring(h);

  // When did it last become done? If that happened outside this sprint, Jira lists it separately.
  const completedOutside = (h) => {
    const into = h.statusChanges.filter((c) => statusById.get(c.to)?.category === 'done' && statusById.get(c.from)?.category !== 'done').at(-1);
    if (into) return !h.member(into.at) || into.at < T0;
    return true; // created already done: never completed as part of this sprint
  };

  const groups = { completed: [], notCompleted: [], removed: [], completedOutside: [] };
  for (const h of hist) {
    if (endMember(h)) {
      if (endDone(h)) (completedOutside(h) ? groups.completedOutside : groups.completed).push(h);
      else groups.notCompleted.push(h);
    } else if (everDuring(h)) groups.removed.push(h);
  }

  const startEstimate = (h) => {
    const join = h.member(T0) ? T0 : h.sprintChanges.find((c) => c.to === sid && c.at > T0)?.at ?? T0;
    return h.points(join);
  };
  const toEntries = (list) => {
    const ser = serializeIssues(list.map((h) => h.issue));
    return ser.map((s, i) => {
      const h = list[i];
      const initial = startEstimate(h);
      const final = h.points(T1);
      return { ...s, addedDuringSprint: addedAfterStart(h), estimate: { initial, final, changed: initial !== final } };
    }).sort((a, b) => a.fields.rank - b.fields.rank);
  };
  const sum = (list, f) => list.reduce((a, h) => a + (f(h) ?? 0), 0);

  const committedAtStart = sum(hist.filter((h) => h.member(T0)), (h) => h.points(T0));
  const added = hist.filter(addedAfterStart);

  return {
    sprint: {
      id: sprint.id, name: sprint.name, goal: sprint.goal, state: sprint.state,
      startDate: sprint.start_date, endDate: sprint.end_date, completeDate: sprint.completed_at,
      projectKey: db.prepare('SELECT key FROM projects WHERE id = ?').get(sprint.project_id).key,
    },
    contents: {
      completedIssues: toEntries(groups.completed),
      issuesNotCompletedInCurrentSprint: toEntries(groups.notCompleted),
      puntedIssues: toEntries(groups.removed),
      issuesCompletedInAnotherSprint: toEntries(groups.completedOutside),
      completedIssuesEstimateSum: sum(groups.completed, (h) => h.points(T1)),
      completedIssuesInitialEstimateSum: sum(groups.completed, startEstimate),
      issuesNotCompletedEstimateSum: sum(groups.notCompleted, (h) => h.points(T1)),
      puntedIssuesEstimateSum: sum(groups.removed, (h) => h.points(T1)),
      issuesCompletedInAnotherSprintEstimateSum: sum(groups.completedOutside, (h) => h.points(T1)),
      committedAtStartEstimateSum: committedAtStart,
      addedDuringSprintEstimateSum: sum(added, startEstimate),
      issueKeysAddedDuringSprint: Object.fromEntries(added.map((h) => [h.issue.key, true])),
    },
    burndown: burndown(sprint, hist, T0, T1, statusById),
  };
}

function burndown(sprint, hist, T0, T1, statusById) {
  const sid = String(sprint.id);
  const remainingAt = (t) => hist.reduce((acc, h) => {
    if (h.member(t) && !h.done(t)) { acc.points += h.points(t) ?? 0; acc.issues += 1; }
    return acc;
  }, { points: 0, issues: 0 });

  // One event per individual change that happened during the sprint
  const raw = [];
  for (const h of hist) {
    for (const c of h.sprintChanges) {
      if (c.at <= T0 || c.at > T1) continue;
      if (c.to === sid) raw.push({ at: c.at, h, type: 'Scope change', detail: 'Issue added to sprint' });
      else if (c.from === sid) raw.push({ at: c.at, h, type: 'Scope change', detail: 'Issue removed from sprint' });
    }
    for (const c of h.statusChanges) {
      if (c.at <= T0 || c.at > T1 || !h.member(c.at)) continue;
      const fromDone = statusById.get(c.from)?.category === 'done';
      const toDone = statusById.get(c.to)?.category === 'done';
      if (toDone && !fromDone) raw.push({ at: c.at, h, type: 'Burndown', detail: `Issue completed (${statusById.get(c.to).name})` });
      else if (fromDone && !toDone) raw.push({ at: c.at, h, type: 'Scope change', detail: 'Issue reopened' });
    }
    for (const c of h.pointChanges) {
      if (c.at <= T0 || c.at > T1 || !h.member(c.at)) continue;
      raw.push({ at: c.at, h, type: 'Estimate change', detail: `Estimate changed from ${c.from ?? 'none'} to ${c.to ?? 'none'}` });
    }
  }
  raw.sort((a, b) => a.at - b.at);

  const start = remainingAt(T0);
  let prev = start;
  const events = raw.map((e) => {
    const r = remainingAt(e.at);
    const ev = {
      time: new Date(e.at).toISOString(), key: e.h.issue.key, summary: e.h.issue.summary, eventType: e.type, detail: e.detail,
      change: r.points - prev.points, remaining: r.points, remainingIssues: r.issues,
    };
    prev = r;
    return ev;
  });
  const end = remainingAt(T1);
  const plannedEnd = sprint.end_date ? ms(sprint.end_date) : T1;
  return {
    startTime: new Date(T0).toISOString(),
    endTime: new Date(plannedEnd).toISOString(),
    nowTime: new Date(Math.min(T1, Date.now())).toISOString(),
    completeTime: sprint.completed_at,
    startValue: start.points, startIssues: start.issues,
    endValue: end.points, endIssues: end.issues,
    guideline: [{ time: new Date(T0).toISOString(), value: start.points }, { time: new Date(plannedEnd).toISOString(), value: 0 }],
    events,
  };
}
