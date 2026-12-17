import crypto from 'node:crypto';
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
export function addColumn(table, column, ddl) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column))
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
addColumn('changelog', 'from_id', 'TEXT');           // machine ids for sprint/status changes (reports)
addColumn('changelog', 'to_id', 'TEXT');
addColumn('users', 'email_notifications', 'INTEGER NOT NULL DEFAULT 1');
addColumn('users', 'email_digest', 'INTEGER NOT NULL DEFAULT 0'); // issue emails gathered into one a day
// each person's language, for every part of Trackr that has more than one (Stock and Insights speak English and Spanish)
addColumn('users', 'language', "TEXT NOT NULL DEFAULT 'en'");
export const LANGUAGES = ['en', 'es'];
addColumn('users', 'kind', "TEXT NOT NULL DEFAULT 'person'");
// user types (admin-configured): which parts of Trackr each person sees; NULL means the default type
db.exec(`CREATE TABLE IF NOT EXISTS user_types (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description  TEXT NOT NULL DEFAULT '',
  all_features INTEGER NOT NULL DEFAULT 0,  -- everything, including parts added in later versions
  features     TEXT NOT NULL DEFAULT '[]',  -- JSON array of feature keys (userTypes.js)
  is_default   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);
addColumn('users', 'user_type_id', 'INTEGER REFERENCES user_types(id) ON DELETE SET NULL');
// saved filters: a description, stars (favourites) and sharing with projects or people; filters.shared = everyone
addColumn('filters', 'description', "TEXT NOT NULL DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS filter_favourites (
  filter_id INTEGER NOT NULL REFERENCES filters(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (filter_id, user_id)
);
CREATE TABLE IF NOT EXISTS filter_shares (
  id         INTEGER PRIMARY KEY,
  filter_id  INTEGER NOT NULL REFERENCES filters(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('project','user','group')),
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  group_id   INTEGER REFERENCES groups(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_filter_shares ON filter_shares(filter_id);`);
// groups of people, nested org > team > group, used to give project access and share filters (groups.js)
db.exec(`CREATE TABLE IF NOT EXISTS groups (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('org','team','group')),
  parent_id   INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members(user_id);`);
// single sign-on (sso.js): providers' settings, who signs in with which account, and short-lived flow state
db.exec(`CREATE TABLE IF NOT EXISTS sso_providers (
  id                TEXT PRIMARY KEY,           -- google, oidc
  config            TEXT NOT NULL DEFAULT '{}', -- JSON: enabled, clientId, allowedDomains, autoCreate, userTypeId, label, issuer
  client_secret_enc TEXT,                       -- secretBox.seal()
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS identities (
  id            INTEGER PRIMARY KEY,
  provider      TEXT NOT NULL,
  subject       TEXT NOT NULL,                  -- the provider's stable id for the account (OIDC "sub")
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email         TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT,
  UNIQUE (provider, subject)
);
CREATE INDEX IF NOT EXISTS idx_identities_user ON identities(user_id);
CREATE TABLE IF NOT EXISTS sso_states (
  state       TEXT PRIMARY KEY,
  provider    TEXT NOT NULL,
  verifier    TEXT NOT NULL,                    -- PKCE
  nonce       TEXT NOT NULL,
  browser     TEXT NOT NULL,                    -- sha256 of the cookie that ties the flow to the browser that started it
  return_to   TEXT NOT NULL DEFAULT '/',
  test_by     INTEGER,                          -- an admin's "Test sign-in": report what came back, sign nobody in
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sso_handoffs (
  code       TEXT PRIMARY KEY,                  -- sha256 of a one-time code handed to the web app in the redirect
  kind       TEXT NOT NULL CHECK (kind IN ('session','test')),
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sign_in_log (
  id       INTEGER PRIMARY KEY,
  at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  provider TEXT NOT NULL,
  email    TEXT,
  user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  outcome  TEXT NOT NULL CHECK (outcome IN ('signed-in','linked','created','refused','failed','tested')),
  detail   TEXT NOT NULL DEFAULT '',
  ip       TEXT
);`);
addColumn('sso_states', 'app_challenge', 'TEXT'); // an app's sign-in: SHA-256 of the verifier only that app holds
// groups kept in step with a directory (directory.js): Google Workspace groups for now
addColumn('groups', 'source', 'TEXT');        // 'google' when Google manages its name and members
addColumn('groups', 'source_id', 'TEXT');     // the directory's id for the group
addColumn('groups', 'source_email', 'TEXT');  // e.g. platform@acme.com
db.exec(`CREATE TABLE IF NOT EXISTS directory_sync (
  id           TEXT PRIMARY KEY,              -- google
  config       TEXT NOT NULL DEFAULT '{}',    -- JSON: enabled, adminEmail, customer
  key_enc      TEXT,                          -- the service account's JSON key, secretBox.seal()
  last_sync_at TEXT,
  last_result  TEXT                           -- JSON summary of the last run
)`);
// SCIM provisioning (scim.js): an identity provider (Okta, Microsoft Entra…) creates, updates and deactivates people
// and groups. People it manages keep its id here; tokens are stored as SHA-256 hashes.
addColumn('users', 'scim_external_id', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS scim_tokens (
  id           INTEGER PRIMARY KEY,
  label        TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT
)`);
// sessions keep only the SHA-256 of their token (auth.js); hash the ones made before, once, so nobody is signed out
addColumn('sessions', 'hashed', 'INTEGER NOT NULL DEFAULT 0');
{
  const old = db.prepare('SELECT rowid AS rid, token FROM sessions WHERE hashed = 0').all();
  if (old.length) {
    const up = db.prepare('UPDATE sessions SET token = ?, hashed = 1 WHERE rowid = ?');
    db.exec('BEGIN');
    for (const r of old) up.run(crypto.createHash('sha256').update(r.token).digest('hex'), r.rid);
    db.exec('COMMIT');
  }
}
// guests and invitations (invitations.js): a guest sees only the projects, groups and parts they've been given
addColumn('users', 'is_guest', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'invited_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
db.exec(`CREATE TABLE IF NOT EXISTS invitations (
  id           INTEGER PRIMARY KEY,
  email        TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,          -- SHA-256 of the link's token; the token itself is only in the email
  kind         TEXT NOT NULL CHECK (kind IN ('member','guest')),
  user_type_id INTEGER REFERENCES user_types(id) ON DELETE SET NULL,
  projects     TEXT NOT NULL DEFAULT '[]',    -- JSON [{ projectId, role }]
  group_ids    TEXT NOT NULL DEFAULT '[]',    -- JSON [groupId]
  message      TEXT NOT NULL DEFAULT '',
  invited_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   TEXT NOT NULL,
  accepted_at  TEXT,
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON invitations(email);`);
addColumn('sso_states', 'invite_hash', 'TEXT'); // signing up from an invitation with Google
// (invitations.spaces is added with the Docs tables, below)
// per-project permissions: who may see and change a project's issues (permissions.js)
addColumn('projects', 'access', "TEXT NOT NULL DEFAULT 'open'"); // open | limited | private
db.exec(`CREATE TABLE IF NOT EXISTS project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('viewer','member','admin')),
  PRIMARY KEY (project_id, user_id)
)`);
db.exec(`CREATE TABLE IF NOT EXISTS project_group_roles (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_id   INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('viewer','member','admin')),
  PRIMARY KEY (project_id, group_id)
)`);
// filters can also be shared with a group: widen the type check of tables made before groups existed
{
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'filter_shares'").get()?.sql ?? '';
  if (!sql.includes("'group'")) {
    db.exec(`BEGIN;
      ALTER TABLE filter_shares RENAME TO filter_shares_old;
      CREATE TABLE filter_shares (
        id         INTEGER PRIMARY KEY,
        filter_id  INTEGER NOT NULL REFERENCES filters(id) ON DELETE CASCADE,
        type       TEXT NOT NULL CHECK (type IN ('project','user','group')),
        project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
        user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
        group_id   INTEGER REFERENCES groups(id) ON DELETE CASCADE
      );
      INSERT INTO filter_shares (id, filter_id, type, project_id, user_id) SELECT id, filter_id, type, project_id, user_id FROM filter_shares_old;
      DROP TABLE filter_shares_old;
      CREATE INDEX IF NOT EXISTS idx_filter_shares ON filter_shares(filter_id);
      COMMIT;`);
  }
} // 'app': the account a built-in app (SparkyTC) calls the API with
addColumn('sprints', 'completion_snapshot', 'TEXT'); // JSON of the sprint's issues at close
addColumn('sprints', 'activated_at', 'TEXT');        // when Start sprint was clicked (scope baseline)

// Jira-style fields a project can turn on or off (see fields.js)
addColumn('projects', 'field_config', "TEXT NOT NULL DEFAULT '{}'");
addColumn('projects', 'screens', "TEXT NOT NULL DEFAULT '{}'");
addColumn('projects', 'edit_screens', "TEXT NOT NULL DEFAULT '{}'");
addColumn('users', 'feed_token', 'TEXT'); // sha256 of a personal token for feed readers (docs.js blogFeed)
addColumn('projects', 'permission_scheme', "TEXT NOT NULL DEFAULT '{}'"); // permission → least role (permissions.js) // the issue screen: read-only and hidden fields (fields.js) // fields per issue type on Create and on the issue (fields.js)
addColumn('projects', 'permission_grants', "TEXT NOT NULL DEFAULT '{}'"); // permission → ["user:7", "group:3"]: named people and groups who have it too (permissions.js)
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
CREATE TABLE IF NOT EXISTS issue_key_aliases (  -- keys an issue had before it moved to another project, so old links still work
  old_key  TEXT PRIMARY KEY COLLATE NOCASE,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE
);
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

// Docs (Trackr's Confluence): spaces of pages, with versions, comments, attachments and full-text search (docs.js)
db.exec(`
CREATE TABLE IF NOT EXISTS doc_spaces (
  id           INTEGER PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  icon         TEXT NOT NULL DEFAULT '',
  color        TEXT NOT NULL DEFAULT '#4c3fd1',
  project_id   INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  home_page_id INTEGER,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS doc_pages (
  id         INTEGER PRIMARY KEY,
  space_id   INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES doc_pages(id) ON DELETE SET NULL,
  position   REAL NOT NULL DEFAULT 0,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current','draft','trashed')),
  version    INTEGER NOT NULL DEFAULT 1,
  emoji      TEXT NOT NULL DEFAULT '',
  full_width INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  trashed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_doc_pages_space ON doc_pages(space_id, parent_id, position);
CREATE TABLE IF NOT EXISTS doc_page_versions (
  id         INTEGER PRIMARY KEY,
  page_id    INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  message    TEXT NOT NULL DEFAULT '',
  minor      INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (page_id, version)
);
-- unpublished edits of a page, one per person (saved as they type)
CREATE TABLE IF NOT EXISTS doc_drafts (
  page_id      INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  base_version INTEGER NOT NULL,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (page_id, user_id)
);
-- the shared editing session of a page (a Yjs document): everyone editing the page types into it at once
CREATE TABLE IF NOT EXISTS doc_collab (
  page_id      INTEGER PRIMARY KEY REFERENCES doc_pages(id) ON DELETE CASCADE,
  state        BLOB NOT NULL,
  base_version INTEGER NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS doc_comments (
  id           INTEGER PRIMARY KEY,
  page_id      INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  parent_id    INTEGER REFERENCES doc_comments(id) ON DELETE CASCADE,
  author_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body         TEXT NOT NULL,
  quote        TEXT,              -- inline comments: the text they're about
  quote_index  INTEGER NOT NULL DEFAULT 0,
  resolved     INTEGER NOT NULL DEFAULT 0,
  resolved_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_doc_comments_page ON doc_comments(page_id);
CREATE TABLE IF NOT EXISTS doc_attachments (
  id         INTEGER PRIMARY KEY,
  page_id    INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  filename   TEXT NOT NULL,
  mime_type  TEXT NOT NULL,
  size       INTEGER NOT NULL,
  storage    TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (page_id, filename)
);
CREATE TABLE IF NOT EXISTS doc_labels (
  page_id INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  label   TEXT NOT NULL,
  PRIMARY KEY (page_id, label)
);
CREATE TABLE IF NOT EXISTS doc_likes (
  page_id    INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (page_id, user_id)
);
CREATE TABLE IF NOT EXISTS doc_stars (
  page_id    INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (page_id, user_id)
);
CREATE TABLE IF NOT EXISTS doc_page_watchers (
  page_id INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (page_id, user_id)
);
CREATE TABLE IF NOT EXISTS doc_space_watchers (
  space_id INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (space_id, user_id)
);
CREATE TABLE IF NOT EXISTS doc_view_days (  -- views per page, person and day, for analytics (docs.js)
  page_id INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     TEXT NOT NULL,                    -- yyyy-mm-dd, in UTC
  count   INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (page_id, day, user_id)
);
CREATE INDEX IF NOT EXISTS idx_doc_view_days_day ON doc_view_days(day);
CREATE TABLE IF NOT EXISTS doc_views (
  page_id   INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at TEXT NOT NULL,
  count     INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (page_id, user_id)
);
-- who may see or edit a page; none = everyone. View restrictions also cover the page's children
CREATE TABLE IF NOT EXISTS doc_restrictions (
  page_id INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL CHECK (kind IN ('view','edit')),
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (page_id, kind, user_id)
);
-- issues a page talks about: chips and keys in its text (mention), issues created from it (created), linked by hand (link)
CREATE TABLE IF NOT EXISTS doc_page_issues (
  page_id  INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL CHECK (kind IN ('mention','created','link')),
  PRIMARY KEY (page_id, issue_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_doc_page_issues_issue ON doc_page_issues(issue_id);
CREATE TABLE IF NOT EXISTS doc_templates (
  id          INTEGER PRIMARY KEY,
  space_id    INTEGER REFERENCES doc_spaces(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE VIRTUAL TABLE IF NOT EXISTS doc_search USING fts5(title, text, tokenize = 'unicode61 remove_diacritics 2');
`);
addColumn('invitations', 'spaces', "TEXT NOT NULL DEFAULT '[]'"); // JSON [{ spaceId, role }] (invitations.js)
// Docs space permissions (docs.js): an access level, and roles for people and groups, like projects
addColumn('doc_spaces', 'access', "TEXT NOT NULL DEFAULT 'open'");
addColumn('doc_pages', 'kind', "TEXT NOT NULL DEFAULT 'page'"); // page, or blogpost (dated, outside the page tree) // open | limited | private
db.exec(`CREATE TABLE IF NOT EXISTS doc_space_members (
  space_id INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role     TEXT NOT NULL CHECK (role IN ('viewer','editor','admin')),
  PRIMARY KEY (space_id, user_id)
);
CREATE TABLE IF NOT EXISTS doc_space_group_roles (
  space_id INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  role     TEXT NOT NULL CHECK (role IN ('viewer','editor','admin')),
  PRIMARY KEY (space_id, group_id)
);`);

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
