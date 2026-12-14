// Import issues from a Jira CSV export (Filters → Export → "Export CSV (all fields)").
// Keeps Jira's issue keys, so links and habits ("PROJ-123") still work after the move.
// Two steps, like Jira's own CSV importer: analyze() shows what will happen; importJira() does it in one transaction.
import { db, tx, now, HttpError } from './db.js';
import { severityOptions, linkType } from './fields.js';
import { adoptIssueStatuses } from './workflows.js';
import { pickColor } from './auth.js';

// ---------- CSV ----------
/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes, CRLF, BOM. Also reads ; and tab separated files. */
export function parseCsv(text) {
  text = String(text).replace(/^﻿/, '');
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const sep = [',', ';', '\t'].map((c) => [c, firstLine.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = '', i = 0, quoted = false;
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; i++; continue; }
    if (c === sep) { row.push(field); field = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
  return rows;
}

// Jira repeats a column once per value (Labels, Sprint, Comment, Watchers, Attachment…), so every column reads as a list
const norm = (h) => h.trim().toLowerCase().replace(/\s+/g, ' ');
const COLUMNS = {
  key: ['issue key', 'key'],
  id: ['issue id'],
  summary: ['summary'],
  type: ['issue type', 'issuetype'],
  status: ['status'],
  statusCategory: ['status category'],
  priority: ['priority'],
  resolution: ['resolution'],
  assignee: ['assignee'],
  assigneeId: ['assignee id'],
  reporter: ['reporter'],
  reporterId: ['reporter id'],
  creator: ['creator'],
  creatorId: ['creator id'],
  created: ['created'],
  updated: ['updated'],
  resolved: ['resolved', 'resolution date'],
  due: ['due date', 'due'],
  description: ['description'],
  labels: ['labels', 'label'],
  sprint: ['sprint', 'custom field (sprint)'],
  comment: ['comment', 'comments'],
  watchers: ['watchers'],
  watchersId: ['watchers id'],
  attachment: ['attachment', 'attachments'],
  projectKey: ['project key'],
  projectName: ['project name'],
  projectType: ['project type'],
  parent: ['parent', 'parent id', 'parent key', 'parent issue key'],
  epicLink: ['custom field (epic link)', 'epic link'],
  epicName: ['custom field (epic name)', 'epic name'],
  points: ['custom field (story points)', 'custom field (story point estimate)', 'story points', 'story point estimate'],
  components: ['component/s', 'components', 'component'],
  fixVersions: ['fix version/s', 'fix versions', 'fix version'],
  affectsVersions: ['affects version/s', 'affects versions', 'affects version', 'affected version/s'],
  environment: ['environment'],
  severity: ['custom field (severity)', 'severity'],
  flagged: ['custom field (flagged)', 'flagged'],
  startDate: ['custom field (start date)', 'start date'],
  originalEstimate: ['original estimate'],
  remainingEstimate: ['remaining estimate'],
  timeSpent: ['time spent'],
  logWork: ['log work'],
};
// "Outward issue link (Blocks)" = this issue blocks the one named; "Inward issue link (Blocks)" = it is blocked by it
const LINK_COLUMN = /^(outward|inward) issue link \((.+)\)$/;

function readRecords(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new HttpError(400, 'This file has no issues in it. Export from Jira with "Export CSV (all fields)" and try again.');
  const headers = rows[0].map(norm);
  const where = {};
  for (const [name, aliases] of Object.entries(COLUMNS)) {
    // the first alias that exists wins, so "Parent" (Jira Cloud) beats "Parent id" when both are present
    for (const a of aliases) {
      const idx = headers.flatMap((h, i) => (h === a ? [i] : []));
      if (idx.length) { where[name] = idx; break; }
    }
  }
  if (!where.summary) throw new HttpError(400, "This doesn't look like a Jira export: there's no Summary column.");
  if (!where.key && !where.projectKey) throw new HttpError(400, "This doesn't look like a Jira export: it needs an Issue key or Project key column.");
  const linkCols = headers.flatMap((h, i) => { const m = LINK_COLUMN.exec(h); return m ? [{ i, dir: m[1], type: m[2] }] : []; });
  const records = rows.slice(1).map((r, n) => {
    const rec = { line: n + 2 };
    for (const name of Object.keys(COLUMNS)) rec[name] = []; // columns the export doesn't have read as empty
    for (const [name, idx] of Object.entries(where)) rec[name] = idx.map((i) => (r[i] ?? '').trim()).filter(Boolean);
    rec.links = linkCols.flatMap((c) => String(r[c.i] ?? '').split(/[\s,]+/).filter(Boolean).map((key) => ({ dir: c.dir, type: c.type, key: key.toUpperCase() })));
    return rec;
  });
  if (linkCols.length) where.links = linkCols.map((c) => c.i);
  return { records, columns: Object.keys(where), headerCount: rows[0].length };
}
const one = (rec, k) => rec[k]?.[0] ?? '';

// ---------- values ----------
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
/** Jira's export dates: "10/Dec/26 3:04 PM", "10/Dec/2026 15:04", "2026-12-10 15:04", ISO. Returns ISO or null. */
export function parseJiraDate(s) {
  if (!s) return null;
  let m = /^(\d{1,2})[/\- ]([A-Za-z]{3})[A-Za-z]*[/\- ](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/.exec(s.trim());
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    let [, d, mon, y, h = '0', min = '0', sec = '0', ampm] = m;
    let year = Number(y); if (year < 100) year += 2000;
    let hour = Number(h);
    if (ampm) { hour %= 12; if (/p/i.test(ampm)) hour += 12; }
    return new Date(year, MONTHS[mon.toLowerCase()], Number(d), hour, Number(min), Number(sec)).toISOString();
  }
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s.trim());
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)).toISOString();
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
const dateOnly = (s) => { const iso = parseJiraDate(s); if (!iso) return null; const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const TYPE_MAP = { epic: 'Epic', story: 'Story', 'user story': 'Story', task: 'Task', bug: 'Bug', defect: 'Bug', 'sub-task': 'Subtask', subtask: 'Subtask', 'sub task': 'Subtask' };
export const mapType = (t) => TYPE_MAP[t.trim().toLowerCase()] ?? 'Task';
const PRIORITY_MAP = { highest: 'Highest', blocker: 'Highest', critical: 'High', high: 'High', major: 'Medium', medium: 'Medium', minor: 'Low', low: 'Low', trivial: 'Lowest', lowest: 'Lowest' };
export const mapPriority = (p) => PRIORITY_MAP[p.trim().toLowerCase()] ?? 'Medium';
function categoryOf(name, jiraCategory) {
  const c = (jiraCategory || '').toLowerCase();
  if (c === 'done' || c === 'complete') return 'done';
  if (c.includes('progress')) return 'inprogress';
  if (c === 'to do' || c === 'new' || c === 'todo') return 'todo';
  const n = name.toLowerCase();
  if (/done|closed|resolved|complete|released|cancel|won't|wont/.test(n)) return 'done';
  if (/progress|review|testing|\bqa\b|develop|doing|blocked|verif|deploy/.test(n)) return 'inprogress';
  return 'todo';
}

/** Jira wiki markup → the plain text Trackr shows. Keeps the words, drops the markup. */
export function wikiToText(s) {
  if (!s) return '';
  return s
    .replace(/\r\n/g, '\n')
    .replace(/\{(?:code|noformat)(?::[^}]*)?\}([\s\S]*?)\{(?:code|noformat)\}/g, (_, body) => body.replace(/^\n|\n$/g, '').split('\n').map((l) => `    ${l}`).join('\n'))
    .replace(/\{quote\}([\s\S]*?)\{quote\}/g, (_, body) => body.trim().split('\n').map((l) => `> ${l}`).join('\n'))
    .replace(/\{color(?::[^}]*)?\}|\{panel(?::[^}]*)?\}/g, '')
    .replace(/^bq\.\s*/gm, '> ')
    .replace(/^(\s*)([*#]+)\s/gm, (_, sp, marks) => `${'  '.repeat(marks.length - 1)}${marks.endsWith('#') ? '1.' : '-'} `)
    .replace(/^h([1-6])\.\s*/gm, (_, n) => `${'#'.repeat(Number(n))} `)
    .replace(/\[([^|\]\n]+)\|([^\]\n]+)\]/g, '$1 ($2)')
    .replace(/\[(https?:[^\]\n]+)\]/g, '$1')
    .replace(/\[~(?:accountid:)?([^\]\n]+)\]/g, '@$1')
    .replace(/!([^!\s|]+)(?:\|[^!]*)?!/g, '[image: $1]')
    .replace(/\{\{([^}]+)\}\}/g, '`$1`')
    .replace(/(^|[\s(])\*(\S(?:[^*\n]*\S)?)\*(?=[\s).,:;!?]|$)/gm, '$1**$2**')
    .replace(/(^|[\s(])\+(\S(?:[^+\n]*\S)?)\+(?=[\s).,:;!?]|$)/gm, '$1$2')
    .replace(/(^|[\s(])-(\S(?:[^-\n]*\S)?)-(?=[\s).,:;!?]|$)/gm, '$1~~$2~~')
    .replace(/^\|\|(.*)\|\|\s*$/gm, (_, cells) => `| ${cells.split('||').join(' | ')} |`)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** "10/Dec/26 3:04 PM;557058:f00;Looks good" → { at, author, body }. The body may contain ';'. */
export function splitComment(v) {
  const m = /^([^;]{6,25});([^;]*);([\s\S]*)$/.exec(v);
  if (m && parseJiraDate(m[1])) return { at: parseJiraDate(m[1]), author: m[2].trim(), body: m[3] };
  return { at: null, author: '', body: v };
}
/** "10/Dec/26 3:04 PM;557058:f00;screenshot.png;https://…/attachment/10001" */
function splitAttachment(v) {
  const parts = v.split(';');
  if (parts.length >= 4) return { name: parts[2], url: parts.slice(3).join(';') };
  return { name: v.split('/').pop(), url: v };
}

/** Jira exports estimates in seconds. */
const seconds = (v) => (v && /^\d+$/.test(v) ? Number(v) : null);
/** "Fixed the build;10/Dec/26 3:04 PM;557058:f00;3600" (comment;started;author;seconds) */
function splitWorklog(v) {
  const parts = v.split(';');
  if (parts.length < 4 || !/^\d+$/.test(parts.at(-1).trim())) return null;
  const sec = Number(parts.at(-1).trim());
  const author = parts.at(-2).trim();
  const at = parseJiraDate(parts.at(-3).trim());
  return sec > 0 ? { comment: parts.slice(0, -3).join(';'), at, author, seconds: sec } : null;
}

const JIRA_APP = JSON.stringify({ type: 'com.atlassian.jira', name: 'Jira' });
const KEY_RE = /^([A-Z][A-Z0-9_]{0,9})-(\d+)$/i;

// ---------- analysis ----------
function plan(text) {
  const { records, columns } = readRecords(text);
  const problems = [];
  const accountNames = new Map(); // Jira Cloud account id → display name (from Assignee/Reporter/Creator Id columns)
  for (const r of records) {
    for (const [n, i] of [['assignee', 'assigneeId'], ['reporter', 'reporterId'], ['creator', 'creatorId']])
      if (one(r, n) && one(r, i)) accountNames.set(one(r, i), one(r, n));
    r.watchers.forEach((w, k) => { if (r.watchersId?.[k]) accountNames.set(r.watchersId[k], w); });
  }
  const person = (v) => accountNames.get(v) ?? v;

  const issues = [];
  const seenKeys = new Set();
  for (const r of records) {
    const summary = one(r, 'summary');
    let key = one(r, 'key').toUpperCase();
    let projectKey = one(r, 'projectKey').toUpperCase();
    const km = KEY_RE.exec(key);
    if (km && !projectKey) projectKey = km[1].toUpperCase();
    if (!summary) { problems.push({ line: r.line, key, reason: 'No summary' }); continue; }
    if (!projectKey || !/^[A-Z][A-Z0-9_]{1,9}$/.test(projectKey)) { problems.push({ line: r.line, key, reason: 'No valid project key' }); continue; }
    if (key && (!km || km[1].toUpperCase() !== projectKey)) { problems.push({ line: r.line, key, reason: "Issue key doesn't match its project" }); continue; }
    if (key && seenKeys.has(key)) { problems.push({ line: r.line, key, reason: 'Appears twice in the file' }); continue; }
    if (key) seenKeys.add(key);
    const jiraType = one(r, 'type') || 'Task';
    const comments = r.comment.map(splitComment).map((c) => ({ ...c, author: person(c.author) }));
    issues.push({
      line: r.line, key, number: km ? Number(km[2]) : null, jiraId: one(r, 'id'), projectKey,
      projectName: one(r, 'projectName') || projectKey, projectType: one(r, 'projectType'),
      summary, jiraType, type: mapType(jiraType),
      status: one(r, 'status') || 'To Do', statusCategory: one(r, 'statusCategory'),
      priority: mapPriority(one(r, 'priority')), resolution: one(r, 'resolution'),
      assignee: one(r, 'assignee'), reporter: one(r, 'reporter') || one(r, 'creator'),
      created: parseJiraDate(one(r, 'created')), updated: parseJiraDate(one(r, 'updated')), resolved: parseJiraDate(one(r, 'resolved')),
      due: dateOnly(one(r, 'due')), description: wikiToText(one(r, 'description')),
      labels: r.labels.flatMap((l) => l.split(/\s+/)).filter(Boolean),
      sprints: r.sprint, comments, watchers: r.watchers.map(person),
      attachments: (r.attachment ?? []).map(splitAttachment),
      parent: one(r, 'parent'), epicLink: one(r, 'epicLink'),
      points: one(r, 'points') && !Number.isNaN(Number(one(r, 'points'))) ? Number(one(r, 'points')) : null,
      components: [...new Set(r.components ?? [])], fixVersions: [...new Set(r.fixVersions ?? [])], affectsVersions: [...new Set(r.affectsVersions ?? [])],
      environment: wikiToText(one(r, 'environment')), severity: one(r, 'severity'),
      flagged: (r.flagged ?? []).some((f) => f && !/^(no|false)$/i.test(f)),
      startDate: dateOnly(one(r, 'startDate')),
      originalEstimate: seconds(one(r, 'originalEstimate')), remainingEstimate: seconds(one(r, 'remainingEstimate')), timeSpent: seconds(one(r, 'timeSpent')),
      worklogs: (r.logWork ?? []).map(splitWorklog).filter(Boolean).map((w) => ({ ...w, author: person(w.author) })),
      links: r.links ?? [],
    });
  }
  return { issues, problems, columns, rows: records.length };
}

const findUser = (name) => (name.includes('@')
  ? db.prepare('SELECT * FROM users WHERE email = ?').get(name)
  : db.prepare('SELECT * FROM users WHERE display_name = ? COLLATE NOCASE ORDER BY active DESC, id LIMIT 1').get(name));

/** What an import of this file would do. Nothing is written. */
export function analyze(text) {
  const { issues, problems, columns, rows } = plan(text);
  const projects = new Map();
  for (const i of issues) {
    const p = projects.get(i.projectKey) ?? { key: i.projectKey, name: i.projectName, jiraType: i.projectType, issues: 0, conflicts: 0 };
    p.issues++;
    projects.set(i.projectKey, p);
  }
  const existingKeys = new Set();
  for (const p of projects.values()) {
    const row = db.prepare('SELECT * FROM projects WHERE key = ?').get(p.key);
    p.exists = !!row;
    if (row) {
      p.name = row.name;
      p.type = row.type;
      for (const { key } of db.prepare('SELECT key FROM issues WHERE project_id = ?').all(row.id)) existingKeys.add(key);
    } else p.type = /business|kanban|service/i.test(p.jiraType || '') ? 'kanban' : 'scrum';
  }
  for (const i of issues) if (i.key && existingKeys.has(i.key)) { projects.get(i.projectKey).conflicts++; }

  const count = (list) => [...list.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map())].map(([name, n]) => ({ name, issues: n }));
  const statuses = count(issues.map((i) => i.status)).map((s) => {
    const row = db.prepare('SELECT * FROM statuses WHERE name = ?').get(s.name);
    const sample = issues.find((i) => i.status === s.name);
    return { ...s, exists: !!row, category: row?.category ?? categoryOf(s.name, sample.statusCategory) };
  });
  const types = count(issues.map((i) => i.jiraType)).map((t) => ({ ...t, becomes: mapType(t.name) }));
  const peopleCount = new Map();
  const bump = (n) => { if (n) peopleCount.set(n, (peopleCount.get(n) ?? 0) + 1); };
  for (const i of issues) { bump(i.assignee); bump(i.reporter); i.watchers.forEach(bump); i.comments.forEach((c) => bump(c.author)); i.worklogs.forEach((w) => bump(w.author)); }
  const people = [...peopleCount].map(([name, mentions]) => {
    const u = findUser(name);
    return { name, mentions, match: u ? { id: String(u.id), displayName: u.display_name, email: u.email, active: !!u.active } : null };
  }).sort((a, b) => b.mentions - a.mentions);
  const sprints = new Set(issues.flatMap((i) => i.sprints.map((s) => `${i.projectKey}\u0000${s}`)));
  return {
    rows, columns,
    issues: issues.length,
    projects: [...projects.values()],
    statuses, types, people,
    sprints: sprints.size,
    comments: issues.reduce((n, i) => n + i.comments.length, 0),
    attachments: issues.reduce((n, i) => n + i.attachments.length, 0),
    fields: {
      components: new Set(issues.flatMap((i) => i.components.map((c) => `${i.projectKey}:${c.toLowerCase()}`))).size,
      versions: new Set(issues.flatMap((i) => [...i.fixVersions, ...i.affectsVersions].map((v) => `${i.projectKey}:${v.toLowerCase()}`))).size,
      links: issues.reduce((n, i) => n + i.links.length, 0),
      severity: issues.filter((i) => i.severity).length,
      environment: issues.filter((i) => i.environment).length,
      estimates: issues.filter((i) => i.originalEstimate != null || i.timeSpent != null).length,
      worklogs: issues.reduce((n, i) => n + i.worklogs.length, 0),
      flagged: issues.filter((i) => i.flagged).length,
    },
    problems: problems.slice(0, 200), problemCount: problems.length,
    sample: issues.slice(0, 5).map((i) => ({ key: i.key, type: i.type, summary: i.summary, status: i.status, assignee: i.assignee })),
  };
}

// ---------- import ----------
/**
 * Import the file. `people` maps a Jira name to a Trackr user id, 'create' (an inactive placeholder an admin can
 * activate later) or 'none'. Names left out are matched automatically, or created when there's no match.
 * `projects` may override the name/type of projects that will be created: { KEY: { name, type } }.
 */
export function importJira(text, { people = {}, projects: projectOptions = {}, actorId, updateExisting = false }) {
  const { issues, problems } = plan(text);
  const skipped = problems.map((p) => ({ ...p }));
  const warnings = [];
  const stats = { issues: 0, comments: 0, projectsCreated: [], usersCreated: [], statusesCreated: [], sprints: 0, links: 0, updated: 0, issueLinks: 0, worklogs: 0 };

  /** Components, versions, severity, environment, start date, estimates and flag. Returns true if anything changed. */
  const severityAdded = new Map();
  function fillFields(issueId, project, i, { onlyEmpty }) {
    const row = db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId);
    const set = {};
    const put = (col, v) => { if (v == null || v === '' || v === false) return; if (onlyEmpty && row[col] != null && row[col] !== '' && row[col] !== 0) return; if (row[col] !== v) set[col] = v; };
    if (i.severity) {
      // a severity Jira had that this project doesn't list yet is added to its options
      const cfg = JSON.parse(project.field_config || '{}');
      const opts = cfg.severity?.options ?? severityOptions(project.id);
      let hit = opts.find((o) => o.toLowerCase() === i.severity.toLowerCase());
      if (!hit) {
        hit = i.severity;
        cfg.severity = { ...(cfg.severity ?? {}), options: [...opts, hit] };
        project.field_config = JSON.stringify(cfg);
        db.prepare('UPDATE projects SET field_config = ? WHERE id = ?').run(project.field_config, project.id);
        severityAdded.set(project.key, [...(severityAdded.get(project.key) ?? []), hit]);
      }
      put('severity', hit);
    }
    put('environment', i.environment);
    put('start_date', i.startDate);
    put('original_estimate', i.originalEstimate);
    put('remaining_estimate', i.remainingEstimate);
    put('time_spent', i.timeSpent);
    if (i.flagged) put('flagged', 1);
    const cols = Object.keys(set);
    if (cols.length) db.prepare(`UPDATE issues SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), issueId);
    let changed = cols.length > 0;
    const named = (table, name) => {
      const hit = db.prepare(`SELECT id FROM ${table} WHERE project_id = ? AND name = ? COLLATE NOCASE`).get(project.id, name);
      if (hit) return hit.id;
      const pos = table === 'versions' ? db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM versions WHERE project_id = ?').get(project.id).n : null;
      return Number((table === 'versions'
        ? db.prepare('INSERT INTO versions (project_id, name, position) VALUES (?,?,?)').run(project.id, name, pos)
        : db.prepare('INSERT INTO components (project_id, name) VALUES (?,?)').run(project.id, name)).lastInsertRowid);
    };
    for (const c of i.components) changed = db.prepare('INSERT OR IGNORE INTO issue_components (issue_id, component_id) VALUES (?,?)').run(issueId, named('components', c)).changes > 0 || changed;
    for (const [list, kind] of [[i.fixVersions, 'fix'], [i.affectsVersions, 'affects']])
      for (const v of list) changed = db.prepare('INSERT OR IGNORE INTO issue_versions (issue_id, version_id, kind) VALUES (?,?,?)').run(issueId, named('versions', v), kind).changes > 0 || changed;
    return changed;
  }

  tx(() => {
    // people
    const userIds = new Map();
    const userFor = (name) => {
      if (!name) return null;
      if (userIds.has(name)) return userIds.get(name);
      const choice = people[name];
      let id = null;
      if (choice && choice !== 'create' && choice !== 'none') {
        const u = db.prepare('SELECT id FROM users WHERE id = ?').get(Number(choice));
        if (!u) throw new HttpError(400, `The person chosen for "${name}" doesn't exist any more.`);
        id = u.id;
      } else if (choice !== 'none') {
        const u = choice === 'create' ? null : findUser(name);
        if (u) id = u.id;
        else {
          const email = name.includes('@') ? name : uniqueEmail(name);
          const display = name.includes('@') ? name.split('@')[0] : name;
          id = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, avatar_color, active) VALUES (?,?,?,?,0)')
            .run(email, display, '!imported', pickColor(email)).lastInsertRowid);
          stats.usersCreated.push(display);
        }
      }
      userIds.set(name, id);
      return id;
    };

    // statuses
    const statusIds = new Map();
    const statusFor = (i) => {
      if (statusIds.has(i.status)) return statusIds.get(i.status);
      let s = db.prepare('SELECT * FROM statuses WHERE name = ?').get(i.status);
      if (!s) {
        const category = categoryOf(i.status, i.statusCategory);
        const order = { todo: 0, inprogress: 1, done: 2 };
        // place it at the end of its category, so boards keep To Do → In Progress → Done order
        const all = db.prepare('SELECT * FROM statuses ORDER BY position').all();
        const after = all.filter((x) => order[x.category] <= order[category]).pop();
        const pos = after ? after.position + 1 : 0;
        db.prepare('UPDATE statuses SET position = position + 1 WHERE position >= ?').run(pos);
        s = db.prepare('SELECT * FROM statuses WHERE id = ?').get(Number(db.prepare('INSERT INTO statuses (name, category, position) VALUES (?,?,?)').run(i.status, category, pos).lastInsertRowid));
        stats.statusesCreated.push(`${i.status} (${{ todo: 'To Do', inprogress: 'In Progress', done: 'Done' }[category]})`);
      }
      statusIds.set(i.status, s);
      return s;
    };

    // projects
    const projectRows = new Map();
    const projectFor = (i) => {
      if (projectRows.has(i.projectKey)) return projectRows.get(i.projectKey);
      let p = db.prepare('SELECT * FROM projects WHERE key = ?').get(i.projectKey);
      if (!p) {
        const opt = projectOptions[i.projectKey] ?? {};
        const type = opt.type === 'kanban' || opt.type === 'scrum' ? opt.type : (/business|kanban|service/i.test(i.projectType || '') ? 'kanban' : 'scrum');
        const id = Number(db.prepare('INSERT INTO projects (key, name, type, lead_id) VALUES (?,?,?,?)')
          .run(i.projectKey, String(opt.name || i.projectName).trim() || i.projectKey, type, actorId).lastInsertRowid);
        p = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
        stats.projectsCreated.push(p.key);
      }
      p.rank = db.prepare('SELECT COALESCE(MAX(rank), 0) AS r FROM issues WHERE project_id = ?').get(p.id).r;
      projectRows.set(i.projectKey, p);
      return p;
    };

    // sprints: Jira's CSV doesn't say which are open, so: a sprint an issue moved on from, or whose issues are all
    // done, is closed; of the rest, the earliest is active and later ones are future
    const sprintIssues = new Map();
    for (const i of issues) i.sprints.forEach((s, k) => {
      const id = `${i.projectKey}\u0000${s}`;
      const e = sprintIssues.get(id) ?? { name: s, projectKey: i.projectKey, carried: false, open: false, first: Infinity, last: null };
      const category = db.prepare('SELECT category FROM statuses WHERE name = ?').get(i.status)?.category ?? categoryOf(i.status, i.statusCategory);
      if (k < i.sprints.length - 1) e.carried = true;
      else if (category !== 'done') e.open = true;
      e.first = Math.min(e.first, Date.parse(i.created ?? '') || Infinity);
      if (i.resolved && (!e.last || i.resolved > e.last)) e.last = i.resolved;
      sprintIssues.set(id, e);
    });
    const sprintIds = new Map();
    const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
    for (const key of new Set([...sprintIssues.values()].map((e) => e.projectKey))) {
      const list = [...sprintIssues.entries()].filter(([, e]) => e.projectKey === key).sort(([, a], [, b]) => natural(a, b));
      const project = projectFor(issues.find((i) => i.projectKey === key));
      let hasActive = !!db.prepare("SELECT 1 FROM sprints WHERE project_id = ? AND state = 'active'").get(project.id);
      for (const [id, e] of list) {
        const existing = db.prepare('SELECT id FROM sprints WHERE project_id = ? AND name = ?').get(project.id, e.name);
        if (existing) { sprintIds.set(id, existing.id); continue; }
        let state = e.carried || !e.open ? 'closed' : 'future';
        if (state === 'future' && !hasActive) { state = 'active'; hasActive = true; }
        const ts = now();
        const sid = Number(db.prepare('INSERT INTO sprints (project_id, name, state, start_date, end_date, completed_at, activated_at) VALUES (?,?,?,?,?,?,?)')
          .run(project.id, e.name, state, state === 'future' ? null : (Number.isFinite(e.first) ? new Date(e.first).toISOString() : ts),
            state === 'closed' ? (e.last ?? ts) : null, state === 'closed' ? (e.last ?? ts) : null, state === 'active' ? ts : null).lastInsertRowid);
        sprintIds.set(id, sid);
        stats.sprints++;
      }
    }

    // issues: keyed ones keep their Jira number; unkeyed ones get the next free number afterwards
    const insert = db.prepare(`
      INSERT INTO issues (project_id, number, key, type, summary, description, status_id, priority, assignee_id, reporter_id,
        sprint_id, story_points, labels, due_date, rank, resolution, resolved_at, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insertComment = db.prepare('INSERT INTO comments (issue_id, author_id, body, created_at, updated_at) VALUES (?,?,?,?,?)');
    const insertWatcher = db.prepare('INSERT OR IGNORE INTO watchers (issue_id, user_id) VALUES (?,?)');
    const insertLink = db.prepare('INSERT INTO remote_links (issue_id, url, title, application, created_by, created_at) VALUES (?,?,?,?,?,?)');
    const imported = [];
    const refreshed = [];
    const ordered = [...issues.filter((i) => i.key), ...issues.filter((i) => !i.key)];
    for (const i of ordered) {
      const p = projectFor(i);
      const existing = i.key && db.prepare('SELECT * FROM issues WHERE key = ?').get(i.key);
      if (existing) {
        if (updateExisting && existing.project_id === p.id) {
          if (fillFields(existing.id, p, i, { onlyEmpty: true })) { stats.updated++; }
          refreshed.push({ ...i, id: existing.id, newKey: existing.key, projectId: p.id });
        } else skipped.push({ line: i.line, key: i.key, reason: 'Already in Trackr' });
        continue;
      }
      let number = i.number;
      if (!number) {
        number = Math.max(p.issue_counter, db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM issues WHERE project_id = ?').get(p.id).n) + 1;
      }
      p.issue_counter = Math.max(p.issue_counter, number);
      const key = `${p.key}-${number}`;
      const status = statusFor(i);
      const done = status.category === 'done';
      const created = i.created ?? now();
      const lastSprint = i.sprints.at(-1);
      // sub-tasks follow their parent's sprint; set after parents are linked
      const sprintId = lastSprint && i.type !== 'Subtask' && i.type !== 'Epic' ? sprintIds.get(`${i.projectKey}\u0000${lastSprint}`) ?? null : null;
      p.rank += 1;
      const id = Number(insert.run(
        p.id, number, key, i.type, i.summary, i.description, status.id, i.priority, userFor(i.assignee), userFor(i.reporter) ?? actorId,
        sprintId, i.points, JSON.stringify([...new Set(i.labels)]), i.due, p.rank,
        done ? (i.resolution && !/^unresolved$/i.test(i.resolution) ? i.resolution : 'Done') : null,
        done ? (i.resolved ?? i.updated ?? created) : null, created, i.updated ?? created,
      ).lastInsertRowid);
      for (const c of i.comments) {
        if (!c.body.trim()) continue;
        const author = userFor(c.author) ?? actorId;
        insertComment.run(id, author, wikiToText(c.body), c.at ?? created, c.at ?? created);
        stats.comments++;
      }
      for (const w of i.watchers) { const u = userFor(w); if (u) insertWatcher.run(id, u); }
      const reporter = userFor(i.reporter);
      if (reporter) insertWatcher.run(id, reporter);
      for (const a of i.attachments) {
        if (!/^https?:\/\//.test(a.url)) continue;
        insertLink.run(id, a.url, `Jira attachment: ${a.name}`, JIRA_APP, actorId, now());
        stats.links++;
      }
      fillFields(id, p, i, { onlyEmpty: false });
      for (const w of i.worklogs) {
        db.prepare('INSERT INTO worklogs (issue_id, author_id, time_spent, started, comment, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
          .run(id, userFor(w.author) ?? actorId, w.seconds, w.at ?? created, wikiToText(w.comment), w.at ?? created, w.at ?? created);
        stats.worklogs++;
      }
      if (i.worklogs.length && i.timeSpent == null) {
        db.prepare('UPDATE issues SET time_spent = (SELECT SUM(time_spent) FROM worklogs WHERE issue_id = ?) WHERE id = ?').run(id, id);
      }
      db.prepare("INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at) VALUES (?,?,'import',NULL,?,?)")
        .run(id, actorId, i.key ? `Imported from Jira (${i.key})` : 'Imported from Jira', now());
      imported.push({ ...i, id, newKey: key, projectId: p.id });
      stats.issues++;
    }
    for (const p of projectRows.values()) db.prepare('UPDATE projects SET issue_counter = MAX(issue_counter, ?) WHERE id = ?').run(p.issue_counter, p.id);

    // parents: "Parent" (sub-tasks, and epics in newer Jira Cloud exports) or "Epic Link", by key or by Jira issue id
    const byJiraId = new Map(issues.filter((i) => i.jiraId && i.key).map((i) => [i.jiraId, i.key]));
    for (const i of imported) {
      const ref = i.parent || i.epicLink;
      if (!ref) continue;
      const parentKey = KEY_RE.test(ref) ? ref.toUpperCase() : byJiraId.get(ref);
      const parent = parentKey && db.prepare('SELECT * FROM issues WHERE key = ?').get(parentKey);
      if (!parent) { warnings.push({ key: i.newKey, reason: `Parent ${ref} isn't in the file or in Trackr, so it was left without one` }); continue; }
      let why = null;
      if (parent.project_id !== i.projectId) why = 'is in another project';
      else if (i.type === 'Epic') why = "can't be the parent of an epic";
      else if (i.type === 'Subtask' && ['Epic', 'Subtask'].includes(parent.type)) why = 'is not a standard issue, so it cannot hold sub-tasks';
      else if (i.type !== 'Subtask' && parent.type !== 'Epic') why = 'is not an epic';
      if (why) { warnings.push({ key: i.newKey, reason: `Parent ${parent.key} ${why}, so the link was left out` }); continue; }
      db.prepare('UPDATE issues SET parent_id = ? WHERE id = ?').run(parent.id, i.id);
      if (i.type === 'Subtask') db.prepare('UPDATE issues SET sprint_id = ? WHERE id = ?').run(parent.sprint_id, i.id);
    }
    // issue links, now that every issue in the file exists
    for (const i of [...imported, ...refreshed]) {
      for (const l of i.links) {
        const other = db.prepare('SELECT id FROM issues WHERE key = ?').get(l.key);
        if (!other) { warnings.push({ key: i.newKey, reason: `Link "${l.type}" to ${l.key} was left out: ${l.key} isn't in the file or in Trackr` }); continue; }
        let type;
        try { type = linkType(l.type); } catch { type = linkType('Relates'); warnings.push({ key: i.newKey, reason: `Link type "${l.type}" isn't in Trackr, so the link to ${l.key} became "relates to"` }); }
        const [a, b] = l.dir === 'outward' ? [i.id, other.id] : [other.id, i.id];
        const dupe = db.prepare('SELECT 1 FROM issue_links WHERE type = ? AND ((source_id = ? AND target_id = ?) OR (? = \'Relates\' AND source_id = ? AND target_id = ?))').get(type.name, a, b, type.name, b, a);
        if (dupe || a === b) continue;
        db.prepare('INSERT INTO issue_links (type, source_id, target_id, created_by, created_at) VALUES (?,?,?,?,?)').run(type.name, a, b, actorId, now());
        stats.issueLinks++;
      }
    }
    const orphans = imported.filter((i) => i.type === 'Subtask' && !db.prepare('SELECT parent_id FROM issues WHERE id = ?').get(i.id).parent_id);
    for (const i of orphans) {
      db.prepare("UPDATE issues SET type = 'Task' WHERE id = ?").run(i.id);
      warnings.push({ key: i.newKey, reason: 'Sub-task without a parent, imported as a Task' });
    }
    // a closed sprint's report is built from the issues it held when it closed
    for (const sid of new Set(sprintIds.values())) {
      const s = db.prepare('SELECT * FROM sprints WHERE id = ?').get(sid);
      if (s.state !== 'closed' || s.completion_snapshot) continue;
      const rows = db.prepare('SELECT i.id, i.key, i.story_points AS points, st.category FROM issues i JOIN statuses st ON st.id = i.status_id WHERE i.sprint_id = ?').all(sid);
      db.prepare('UPDATE sprints SET completion_snapshot = ? WHERE id = ?').run(JSON.stringify(rows.map((r) => ({ id: r.id, key: r.key, points: r.points, done: r.category === 'done' }))), sid);
    }
    if (!stats.issues && !stats.updated && !stats.issueLinks) throw new HttpError(400, 'Nothing to import: every issue in this file was skipped (they may already be in Trackr).');
  });
  // projects with their own workflow take in the statuses the imported issues use
  for (const p of db.prepare('SELECT id FROM projects').all()) adoptIssueStatuses(p.id);
  for (const [key, list] of severityAdded) warnings.push({ key, reason: `Severities added to the project's options: ${[...new Set(list)].join(', ')}` });
  return { ...stats, skipped, warnings };
}

function uniqueEmail(name) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '') || 'user';
  let email = `${base}@imported.invalid`, n = 1;
  while (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) email = `${base}.${++n}@imported.invalid`;
  return email;
}
