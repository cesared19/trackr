// Insights: ProDash built into Trackr. Same endpoints and calculations as ProDash's server (summary with
// cycle times, forecast and stuck tickets, epics, daily bug report, saved views), under /rest/insights/1.0,
// signed in with Trackr's session and reading Trackr's issues instead of calling Jira Cloud.
import { Router } from 'express';
import { getSetting } from '../settings.js';
import { authenticate } from '../auth.js';
import { requireFeature } from '../userTypes.js';
import { DATA_DIR } from '../db.js';
import { createTrackrJiraClient, JiraError } from './jira.js';
import { buildBugReport } from './bugreport.js';
import { applyDueDates, buildSummary, isBugType, normalizeIssue, summarizeBugs } from './metrics.js';
import { messages } from './messages.js';
import { createViewStore, selectionMatcher, ViewError, viewJql } from './views.js';

export const insights = Router();
insights.use(authenticate, requireFeature('insights'));
insights.use((req, _res, next) => { req.jira = createTrackrJiraClient(req.user.id); next(); });

const views = createViewStore(DATA_DIR);
const MAX_ISSUES = 5000;
const CACHE_MS = 2 * 60 * 1000;
const BUG_HISTORY_DAYS = 30;
const summaryCache = new Map();
const PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

function validTimeZone(name) {
  if (!name) return null;
  try { new Intl.DateTimeFormat('en', { timeZone: name }); return name; } catch { return null; }
}
const timeZone = () => validTimeZone(getSetting('timezone')) ?? 'America/Mexico_City';

function projectKey(req, res) {
  if (!PROJECT_KEY.test(req.params.key)) {
    res.status(400).json({ error: messages(req).invalidKey });
    return null;
  }
  return req.params.key.toUpperCase();
}

// Express 5 forwards rejected promises to the error handler; this keeps the routes short
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const jqlError = (req, res, e) => {
  if (e instanceof JiraError && e.status === 400) {
    res.status(400).json({ error: messages(req).jqlInvalid(e.detail) });
    return true;
  }
  return false;
};

insights.get('/projects', route(async (req, res) => res.json(await req.jira.projects())));

insights.get('/projects/:key/issue-types', route(async (req, res) => {
  const key = projectKey(req, res);
  if (key) res.json(await req.jira.issueTypes(key));
}));

// Days typed in Customize per status: {"Waiting for build": 2}
function parseStatusDays(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).slice(0, 100)
      .filter(([name, days]) => name.length <= 200 && Number.isFinite(days) && days >= 0 && days <= 3650));
  } catch {
    return {};
  }
}

async function epicDueDates(jira, epics) {
  const keys = epics.map((e) => e.key).filter((k) => k && ISSUE_KEY.test(k));
  const dueByKey = new Map();
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    const { issues } = await jira.search(`key in (${chunk.join(',')})`, ['duedate'], chunk.length);
    for (const issue of issues) if (issue.fields?.duedate) dueByKey.set(issue.key, issue.fields.duedate);
  }
  return dueByKey;
}

insights.get('/projects/:key/summary', route(async (req, res) => {
  const key = projectKey(req, res);
  if (!key) return;
  const { jira } = req;
  const days = req.query.days === 'all' ? null : Math.min(Math.max(Number(req.query.days) || 90, 1), 3650);
  const exclude = String(req.query.exclude ?? '').split(',').filter((id) => /^\d+$/.test(id));
  const statusDays = parseStatusDays(req.query.statusDays);
  const view = req.query.view ? views.get(String(req.query.view)) : null;
  if (req.query.view && (!view || view.projectKey !== key)) return res.status(404).json({ error: messages(req).viewNotFound });
  const estimateScope = req.query.scope === 'selection' || req.query.scope === 'project' ? req.query.scope : view?.estimateScope;
  const withBugs = view ? Boolean(view.bugBreakdown) : req.query.bugs === '1';
  const cacheKey = JSON.stringify([key, days, exclude, statusDays, view?.id, view?.updatedAt, estimateScope, withBugs]);
  const cached = summaryCache.get(cacheKey);
  if (cached && cached.until > Date.now() && req.query.fresh !== '1') return res.json(cached.body);

  await jira.issueTypes(key); // 404 for an unknown project
  let base = `project = "${key}"`;
  if (exclude.length) base += ` AND issuetype not in (${exclude.join(',')})`;
  const fields = ['summary', 'status', 'created', 'resolutiondate', 'statuscategorychangedate', 'parent', 'labels', 'components'];
  const closedJql = `${base} AND statusCategory = Done${days ? ` AND updated >= -${days}d` : ''} ORDER BY updated DESC`;
  const [open, closed] = await Promise.all([
    jira.search(`${base} AND statusCategory != Done ORDER BY created ASC`, fields, MAX_ISSUES, 'changelog'),
    jira.search(closedJql, fields, MAX_ISSUES, 'changelog'),
  ]);
  const openIssues = open.issues.map(normalizeIssue);
  const closedIssues = closed.issues.map(normalizeIssue);
  let bugIssues = null;
  if (withBugs) {
    const bugTypes = (await jira.issueTypes(key)).filter(isBugType).map((t) => t.id);
    bugIssues = bugTypes.length
      ? (await jira.search(`project = "${key}" AND issuetype in (${bugTypes.join(',')}) AND statusCategory != Done`,
        ['summary', 'status', 'priority', 'parent', 'labels', 'components'], MAX_ISSUES)).issues.map(normalizeIssue)
      : [];
  }
  let selection = null;
  if (view) {
    let jqlKeys;
    if (view.jql) {
      try {
        jqlKeys = new Set((await jira.search(viewJql(key, view.jql), ['summary'], MAX_ISSUES)).issues.map((i) => i.key));
      } catch (e) {
        if (jqlError(req, res, e)) return;
        throw e;
      }
    }
    selection = selectionMatcher(view, [...openIssues, ...closedIssues, ...(bugIssues ?? [])], jqlKeys);
  }
  const summary = buildSummary({ open: openIssues, closed: closedIssues, days, statusDays, selection, estimateScope });
  summary.epics = applyDueDates(summary.epics, await epicDueDates(jira, summary.epics), Date.now());
  const body = {
    ...summary,
    projectKey: key,
    view: view ? { id: view.id, name: view.name } : null,
    bugs: bugIssues ? summarizeBugs(selection ? bugIssues.filter(selection) : bugIssues) : null,
    jiraBaseUrl: '', // issue links stay inside Trackr (/browse/KEY)
    truncated: open.truncated || closed.truncated,
  };
  summaryCache.set(cacheKey, { until: Date.now() + CACHE_MS, body });
  for (const [k, v] of summaryCache) if (v.until < Date.now()) summaryCache.delete(k);
  res.json(body);
}));

insights.get('/projects/:key/bug-report', route(async (req, res) => {
  const key = projectKey(req, res);
  if (!key) return;
  const { jira } = req;
  const view = req.query.view ? views.get(String(req.query.view)) : null;
  if (req.query.view && (!view || view.projectKey !== key)) return res.status(404).json({ error: messages(req).viewNotFound });
  const cacheKey = JSON.stringify(['bugs', key, view?.id, view?.updatedAt]);
  const cached = summaryCache.get(cacheKey);
  if (cached && cached.until > Date.now() && req.query.fresh !== '1') return res.json(cached.body);
  const bugTypes = (await jira.issueTypes(key)).filter(isBugType).map((t) => t.id);
  if (!bugTypes.length) return res.status(400).json({ error: messages(req).noBugTypes });
  const base = `project = "${key}" AND issuetype in (${bugTypes.join(',')})`;
  const fields = ['summary', 'status', 'priority', 'created', 'resolutiondate', 'statuscategorychangedate', 'parent', 'labels', 'components'];
  const [open, closed] = await Promise.all([
    jira.search(`${base} AND statusCategory != Done`, fields, MAX_ISSUES),
    jira.search(`${base} AND statusCategory = Done AND updated >= -${BUG_HISTORY_DAYS}d`, fields, MAX_ISSUES),
  ]);
  let openBugs = open.issues.map(normalizeIssue);
  let closedBugs = closed.issues.map(normalizeIssue);
  if (view && (view.epics.length || view.issues.length || view.labels.length || view.components.length || view.jql)) {
    let jqlKeys;
    if (view.jql) {
      try {
        jqlKeys = new Set((await jira.search(viewJql(key, view.jql), ['summary'], MAX_ISSUES)).issues.map((i) => i.key));
      } catch (e) {
        if (jqlError(req, res, e)) return;
        throw e;
      }
    }
    const inView = selectionMatcher(view, [...openBugs, ...closedBugs], jqlKeys);
    openBugs = openBugs.filter(inView);
    closedBugs = closedBugs.filter(inView);
  }
  const body = {
    ...buildBugReport({ open: openBugs, closed: closedBugs, timeZone: timeZone() }),
    generatedAt: new Date().toISOString(),
    projectKey: key,
    view: view ? { id: view.id, name: view.name } : null,
    jiraBaseUrl: '',
    truncated: open.truncated || closed.truncated,
  };
  summaryCache.set(cacheKey, { until: Date.now() + CACHE_MS, body });
  res.json(body);
}));

// ---------- Saved views (shared by everyone) ----------
function viewError(req, res, e) {
  if (!(e instanceof ViewError)) throw e;
  const m = messages(req);
  res.status(400).json({ error: m.view[e.message] ?? m.view.invalid });
}
insights.get('/projects/:key/views', (req, res) => {
  const key = projectKey(req, res);
  if (key) res.json(views.list(key));
});
insights.post('/projects/:key/views', (req, res) => {
  const key = projectKey(req, res);
  if (!key) return;
  try { res.status(201).json(views.create(key, req.body)); } catch (e) { viewError(req, res, e); }
});
insights.put('/views/:id', (req, res) => {
  try {
    const view = views.update(req.params.id, req.body);
    if (!view) return res.status(404).json({ error: messages(req).viewNotFound });
    res.json(view);
  } catch (e) { viewError(req, res, e); }
});
insights.delete('/views/:id', (req, res) => {
  if (!views.remove(req.params.id)) return res.status(404).json({ error: messages(req).viewNotFound });
  res.json({ ok: true });
});

// ---------- Pickers for the view editor ----------
const pick = (issue) => ({ key: issue.key, summary: issue.fields?.summary ?? '', status: issue.fields?.status?.name ?? '', type: issue.fields?.issuetype?.name ?? '' });

insights.get('/projects/:key/epics', route(async (req, res) => {
  const key = projectKey(req, res);
  if (!key) return;
  const types = (await req.jira.issueTypes(key)).filter((t) => t.hierarchyLevel >= 1).map((t) => t.id);
  if (!types.length) return res.json([]);
  const { issues } = await req.jira.search(`project = "${key}" AND issuetype in (${types.join(',')}) ORDER BY created DESC`, ['summary', 'status', 'issuetype'], 500);
  res.json(issues.map(pick));
}));

insights.get('/projects/:key/issues', route(async (req, res) => {
  const key = projectKey(req, res);
  if (!key) return;
  const q = String(req.query.q ?? '').trim().slice(0, 100);
  if (!q) return res.json([]);
  const jql = ISSUE_KEY.test(q.toUpperCase())
    ? `project = "${key}" AND key = "${q.toUpperCase()}"`
    : `project = "${key}" AND text ~ "${q.replace(/["\\]/g, ' ')}*" ORDER BY updated DESC`;
  try {
    res.json((await req.jira.search(jql, ['summary', 'status', 'issuetype'], 20)).issues.map(pick));
  } catch (e) {
    if (e instanceof JiraError && (e.status === 400 || e.status === 404)) return res.json([]);
    throw e;
  }
}));

insights.get('/projects/:key/labels', route(async (req, res) => res.json(await req.jira.labels())));
insights.get('/projects/:key/components', route(async (req, res) => {
  const key = projectKey(req, res);
  if (key) res.json(await req.jira.components(key));
}));

insights.get('/projects/:key/jql-count', route(async (req, res) => {
  const key = projectKey(req, res);
  if (!key) return;
  const jql = String(req.query.jql ?? '').trim();
  if (!jql || jql.length > 2000) return res.status(400).json({ error: messages(req).view.jql });
  try {
    const { issues, truncated } = await req.jira.search(viewJql(key, jql), ['summary'], 1000);
    res.json({ count: issues.length, truncated });
  } catch (e) {
    if (!jqlError(req, res, e)) throw e;
  }
}));

insights.use((req, res) => res.status(404).json({ error: messages(req).notFound }));

// ProDash's client reads { error }; Trackr's own errors carry errorMessages
// eslint-disable-next-line no-unused-vars
insights.use((err, req, res, _next) => {
  if (err instanceof JiraError) return res.status(err.status === 404 ? 404 : 400).json({ error: err.status === 404 ? messages(req).projectNotFound : err.detail });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, errorMessages: [err.message] });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});
