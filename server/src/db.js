import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const DB_PATH = process.env.TRACKR_DB || path.resolve(import.meta.dirname, '../../data/trackr.db');
if (DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

export const ATTACHMENTS_DIR = process.env.TRACKR_ATTACHMENTS_DIR
  || (DB_PATH === ':memory:' ? path.join(os.tmpdir(), `trackr-attachments-${process.pid}`) : path.join(path.dirname(DB_PATH), 'attachments'));
fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
// Other files Trackr keeps next to the database (e.g. saved Insights views)
export const DATA_DIR = process.env.TRACKR_DATA_DIR
  || (DB_PATH === ':memory:' ? path.join(os.tmpdir(), `trackr-data-${process.pid}`) : path.dirname(DB_PATH));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name  TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  avatar_color  TEXT NOT NULL DEFAULT '#6554c0',
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS projects (
  id            INTEGER PRIMARY KEY,
  key           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  type          TEXT NOT NULL DEFAULT 'scrum' CHECK (type IN ('scrum','kanban')),
  lead_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  issue_counter INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS statuses (
  id       INTEGER PRIMARY KEY,
  name     TEXT NOT NULL UNIQUE COLLATE NOCASE,
  category TEXT NOT NULL CHECK (category IN ('todo','inprogress','done')),
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sprints (
  id           INTEGER PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  goal         TEXT NOT NULL DEFAULT '',
  state        TEXT NOT NULL DEFAULT 'future' CHECK (state IN ('future','active','closed')),
  start_date   TEXT,
  end_date     TEXT,
  completed_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS issues (
  id           INTEGER PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number       INTEGER NOT NULL,
  key          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  type         TEXT NOT NULL CHECK (type IN ('Epic','Story','Task','Bug','Subtask')),
  summary      TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  status_id    INTEGER NOT NULL REFERENCES statuses(id),
  priority     TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Highest','High','Medium','Low','Lowest')),
  assignee_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reporter_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  parent_id    INTEGER REFERENCES issues(id) ON DELETE SET NULL,
  sprint_id    INTEGER REFERENCES sprints(id) ON DELETE SET NULL,
  story_points REAL,
  labels       TEXT NOT NULL DEFAULT '[]',
  due_date     TEXT,
  resolution   TEXT,
  rank         REAL NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at  TEXT,
  UNIQUE (project_id, number)
);
CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id);
CREATE INDEX IF NOT EXISTS idx_issues_sprint ON issues(sprint_id);
CREATE INDEX IF NOT EXISTS idx_issues_assignee ON issues(assignee_id);
CREATE INDEX IF NOT EXISTS idx_issues_parent ON issues(parent_id);
CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY,
  issue_id   INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_issue ON comments(issue_id);
CREATE TABLE IF NOT EXISTS changelog (
  id         INTEGER PRIMARY KEY,
  issue_id   INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  field      TEXT NOT NULL,
  from_value TEXT,
  to_value   TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_changelog_issue ON changelog(issue_id);
CREATE TABLE IF NOT EXISTS watchers (
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (issue_id, user_id)
);
CREATE TABLE IF NOT EXISTS filters (
  id          INTEGER PRIMARY KEY,
  owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  jql         TEXT NOT NULL,
  shared      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS attachments (
  id         INTEGER PRIMARY KEY,
  issue_id   INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  filename   TEXT NOT NULL,
  mime_type  TEXT NOT NULL,
  size       INTEGER NOT NULL,
  storage    TEXT NOT NULL,           -- file name on disk under ATTACHMENTS_DIR
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_attachments_issue ON attachments(issue_id);

-- Outbound work (emails, webhooks) is queued here and delivered by a background worker with retries
CREATE TABLE IF NOT EXISTS outbox (
  id          INTEGER PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('email','webhook')),
  target      TEXT NOT NULL,          -- email address or webhook id
  payload     TEXT NOT NULL,          -- JSON
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  next_try_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox(status, next_try_at);

CREATE TABLE IF NOT EXISTS webhooks (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  url        TEXT NOT NULL,
  events     TEXT NOT NULL DEFAULT '[]', -- JSON array, e.g. ["issue_created","comment_created"]
  jql        TEXT NOT NULL DEFAULT '',   -- optional filter: only issues matching this JQL
  secret     TEXT NOT NULL,              -- HMAC-SHA256 signing secret
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS dashboards (
  id          INTEGER PRIMARY KEY,
  owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  layout      TEXT NOT NULL DEFAULT 'AA' CHECK (layout IN ('A','AA','AB','BA','AAA')),
  gadgets     TEXT NOT NULL DEFAULT '[]', -- JSON [{id, type, column, title, config}]
  shared      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`);

// Additive column migrations for databases created by earlier versions
function addColumn(table, column, ddl) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
addColumn('changelog', 'from_id', 'TEXT');           // machine ids for sprint/status changes (reports)
addColumn('changelog', 'to_id', 'TEXT');
addColumn('users', 'email_notifications', 'INTEGER NOT NULL DEFAULT 1');
addColumn('sprints', 'completion_snapshot', 'TEXT'); // JSON of the sprint's issues at close
addColumn('sprints', 'activated_at', 'TEXT');        // when Start sprint was clicked (scope baseline)

// Jira-style fields a project can turn on or off (see fields.js)
addColumn('projects', 'field_config', "TEXT NOT NULL DEFAULT '{}'");
addColumn('issues', 'severity', 'TEXT');
addColumn('issues', 'environment', "TEXT NOT NULL DEFAULT ''");
addColumn('issues', 'start_date', 'TEXT');
addColumn('issues', 'original_estimate', 'INTEGER');  // seconds
addColumn('issues', 'remaining_estimate', 'INTEGER'); // seconds
addColumn('issues', 'time_spent', 'INTEGER');         // seconds, the sum of the work log
addColumn('issues', 'flagged', 'INTEGER NOT NULL DEFAULT 0');
addColumn('issues', 'custom', "TEXT NOT NULL DEFAULT '{}'"); // { "<custom field id>": value }
addColumn('attachments', 'comment_id', 'INTEGER REFERENCES comments(id) ON DELETE SET NULL');
db.exec(`
CREATE TABLE IF NOT EXISTS components (
  id          INTEGER PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  lead_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (project_id, name COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS versions (
  id           INTEGER PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  start_date   TEXT,
  release_date TEXT,
  released     INTEGER NOT NULL DEFAULT 0,
  archived     INTEGER NOT NULL DEFAULT 0,
  position     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, name COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS issue_components (
  issue_id     INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  PRIMARY KEY (issue_id, component_id)
);
CREATE TABLE IF NOT EXISTS issue_versions (
  issue_id   INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  version_id INTEGER NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('fix','affects')),
  PRIMARY KEY (issue_id, version_id, kind)
);
-- "A blocks B" is stored as source A, target B, type Blocks
CREATE TABLE IF NOT EXISTS issue_links (
  id         INTEGER PRIMARY KEY,
  type       TEXT NOT NULL,
  source_id  INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  target_id  INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (type, source_id, target_id)
);
CREATE INDEX IF NOT EXISTS idx_links_target ON issue_links(target_id);
CREATE TABLE IF NOT EXISTS worklogs (
  id         INTEGER PRIMARY KEY,
  issue_id   INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  time_spent INTEGER NOT NULL,
  started    TEXT NOT NULL,
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_worklogs_issue ON worklogs(issue_id);
-- fields a project adds itself (Jira's custom fields)
CREATE TABLE IF NOT EXISTS custom_fields (
  id         INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('text','paragraph','number','date','select','multiselect','user','url')),
  options    TEXT NOT NULL DEFAULT '[]',
  types      TEXT,                      -- JSON list of issue types, NULL = all
  required   INTEGER NOT NULL DEFAULT 0,
  enabled    INTEGER NOT NULL DEFAULT 1,
  position   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, name COLLATE NOCASE)
);
`);

// Web links other tools add to an issue (Jira's "remote issue links", e.g. a SparkyTC test case)
db.exec(`CREATE TABLE IF NOT EXISTS remote_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  global_id TEXT,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  application TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS remote_links_global ON remote_links(issue_id, global_id) WHERE global_id IS NOT NULL;`);

// Default workflow: To Do -> In Progress -> In Review -> Done
if (db.prepare('SELECT COUNT(*) AS n FROM statuses').get().n === 0) {
  const ins = db.prepare('INSERT INTO statuses (name, category, position) VALUES (?, ?, ?)');
  [['To Do', 'todo'], ['In Progress', 'inprogress'], ['In Review', 'inprogress'], ['Done', 'done']]
    .forEach(([n, c], i) => ins.run(n, c, i));
}

export const now = () => new Date().toISOString();

import { EventEmitter } from 'node:events';

/** Domain events (issue_created, issue_updated, comment_created, ...). Emitted only after commit. */
export const bus = new EventEmitter();
bus.setMaxListeners(50);
let pending = [];
export function afterCommit(fn) {
  if (txDepth === 0) fn(); else pending.push(fn);
}
const flush = () => {
  const fns = pending; pending = [];
  for (const fn of fns) { try { fn(); } catch (e) { console.error('afterCommit handler failed', e); } }
};

let txDepth = 0;
/** Run fn atomically. Nested calls become savepoints so services can compose. */
export function tx(fn) {
  const sp = `sp${txDepth}`;
  db.exec(txDepth === 0 ? 'BEGIN' : `SAVEPOINT ${sp}`);
  txDepth++;
  try {
    const r = fn();
    txDepth--;
    db.exec(txDepth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    if (txDepth === 0) flush();
    return r;
  } catch (e) {
    txDepth--;
    db.exec(txDepth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    if (txDepth === 0) pending = [];
    throw e;
  }
}

export class HttpError extends Error {
  /** `errors` holds field-level messages, like Jira's `{ "errors": { "reporter": "..." } }`. */
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

// Server settings chosen in the setup screen or System settings → Server. Environment variables win over them.
db.exec(`CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);
