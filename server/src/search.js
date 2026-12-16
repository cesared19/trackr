// One search box for everything: issues, Docs pages, projects, Docs spaces, people and filters in Trackr, and test
// cases (Tests) and devices (Stock), each only as far as the person searching may see it. GET
// /rest/trackr/1.0/search?q=...; the web app's search box (Ctrl+K) shows the results as you type.
//
// Issues have a full-text index (SQLite FTS5 over key, summary, description and labels, kept in step by triggers), so
// a word anywhere in them is found at once, by prefix ("deplo" finds "deployment"), accents ignored. An issue key
// ("WEB-12") goes straight to that issue. Tests and Stock are asked as the person (through SparkyTC, signed in with
// Trackr's shared secret), so their own project rules apply; when they're slow or off, the rest still answers.
import { Router } from 'express';
import { db } from './db.js';
import { authenticate } from './auth.js';
import { issueSeenSql, can, peopleVisibleTo, USER_GROUPS } from './permissions.js';
import { hasFeature } from './userTypes.js';
import { serializeUser } from './issues.js';
import { searchPages, listSpaces } from './docs.js';
import { builtinSparky } from './builtinSparky.js';

// ---------------- the issue index ----------------
db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS issues_fts USING fts5(key, summary, description, labels, content='issues', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS issues_fts_ai AFTER INSERT ON issues BEGIN
  INSERT INTO issues_fts(rowid, key, summary, description, labels) VALUES (new.id, new.key, new.summary, new.description, new.labels);
END;
CREATE TRIGGER IF NOT EXISTS issues_fts_ad AFTER DELETE ON issues BEGIN
  INSERT INTO issues_fts(issues_fts, rowid, key, summary, description, labels) VALUES ('delete', old.id, old.key, old.summary, old.description, old.labels);
END;
CREATE TRIGGER IF NOT EXISTS issues_fts_au AFTER UPDATE OF key, summary, description, labels ON issues BEGIN
  INSERT INTO issues_fts(issues_fts, rowid, key, summary, description, labels) VALUES ('delete', old.id, old.key, old.summary, old.description, old.labels);
  INSERT INTO issues_fts(rowid, key, summary, description, labels) VALUES (new.id, new.key, new.summary, new.description, new.labels);
END;
`);
// issues from before the index existed (or a database restored without it) are indexed once. Counting issues_fts
// itself would read the issues table (it's an external-content index), so count what the index holds: one
// docsize row per indexed issue.
if (db.prepare('SELECT COUNT(*) n FROM issues').get().n !== db.prepare('SELECT COUNT(*) n FROM issues_fts_docsize').get().n) {
  db.exec("INSERT INTO issues_fts(issues_fts) VALUES ('rebuild')");
}

/** The words of a query as an FTS5 match: each a prefix, all required. Null when there's nothing to search for. */
export function ftsQuery(q) {
  const words = String(q ?? '').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  if (!words.length) return null;
  return words.slice(0, 8).map((w) => `"${w.replace(/"/g, '')}"*`).join(' ');
}
const like = (q) => `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function searchIssues(user, q, limit) {
  const seen = issueSeenSql(user, 'i');
  const out = [];
  const key = String(q).trim().toUpperCase();
  if (/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) {
    const exact = db.prepare(`SELECT i.* FROM issues i WHERE i.key = ? AND ${seen.sql}`).get(key, ...seen.params);
    if (exact) out.push({ ...exact, snippet: null });
  }
  const match = ftsQuery(q);
  if (match) {
    const rows = db.prepare(`SELECT i.*, snippet(issues_fts, 2, '[[', ']]', '…', 12) AS snippet, bm25(issues_fts, 4.0, 3.0, 1.0, 2.0) AS rank
      FROM issues_fts JOIN issues i ON i.id = issues_fts.rowid
      WHERE issues_fts MATCH ? AND ${seen.sql} ORDER BY rank LIMIT ?`).all(match, ...seen.params, limit + 1);
    for (const r of rows) if (!out.some((x) => x.id === r.id)) out.push(r);
  }
  const statuses = new Map(db.prepare('SELECT id, name, category FROM statuses').all().map((s) => [s.id, s]));
  return out.slice(0, limit).map((i) => ({
    key: i.key, summary: i.summary, type: i.type, status: statuses.get(i.status_id)?.name, statusCategory: statuses.get(i.status_id)?.category,
    project: i.key.split('-')[0], snippet: i.snippet && /\[\[/.test(i.snippet) ? i.snippet : null, url: `/browse/${i.key}`,
  }));
}

function searchPeople(user, q, limit) {
  const visible = peopleVisibleTo(user);
  return db.prepare(`SELECT * FROM users WHERE kind = 'person' AND active = 1 AND (display_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\') ORDER BY display_name COLLATE NOCASE LIMIT 50`)
    .all(like(q), like(q)).filter(visible).slice(0, limit).map((u) => ({ ...serializeUser(u), url: `/issues?jql=${encodeURIComponent(`assignee = ${u.id} ORDER BY updated DESC`)}` })); // their open work
}

function searchFilters(user, q, limit) {
  // the filters someone may see: theirs, shared with everyone (not for guests), with them or their groups
  return db.prepare(`SELECT f.* FROM filters f WHERE f.name LIKE ? ESCAPE '\\' AND (f.owner_id = ? OR ${user.is_guest ? '0' : 'f.shared = 1'}
      OR EXISTS (SELECT 1 FROM filter_shares s WHERE s.filter_id = f.id AND ((s.type = 'user' AND s.user_id = ?) OR (s.type = 'group' AND s.group_id IN (${USER_GROUPS})))))
    ORDER BY f.name COLLATE NOCASE LIMIT ?`).all(like(q), user.id, user.id, user.id, limit)
    .map((f) => ({ id: String(f.id), name: f.name, jql: f.jql, url: `/issues?filter=${f.id}` }));
}

// ---------------- Tests and Stock, asked as the person ----------------
const sessions = new Map(); // user id → { token, until }
export async function sparkyToken(user) {
  const sparky = builtinSparky();
  if (!sparky?.backendUrl) return null;
  const hit = sessions.get(user.id);
  if (hit && hit.until > Date.now()) return { sparky, token: hit.token };
  const r = await fetch(`${sparky.backendUrl}/api/trackr/v1/session`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-trackr-secret': sparky.secret },
    body: JSON.stringify({ accountId: String(user.id), email: user.email, name: user.display_name, admin: user.role === 'admin' }),
    signal: AbortSignal.timeout(2000),
  });
  if (!r.ok) { console.warn(`[search] Tests sign-in: ${r.status} ${(await r.text()).slice(0, 200)}`); return null; }
  const token = (await r.json()).data?.token;
  if (!token) return null;
  sessions.set(user.id, { token, until: Date.now() + 10 * 60_000 }); // reused for ten minutes, not one per keystroke
  return { sparky, token };
}
async function fromSparky(user, path) {
  const s = await sparkyToken(user);
  if (!s) return null;
  const r = await fetch(`${s.sparky.backendUrl}${path}`, { headers: { authorization: `Bearer ${s.token}` }, signal: AbortSignal.timeout(2000) });
  if (r.status === 401) { sessions.delete(user.id); return null; }
  if (!r.ok) { if (r.status !== 502) console.warn(`[search] ${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`); return null; }
  return (await r.json()).data;
}
async function searchTests(user, q, limit) {
  const hits = await fromSparky(user, `/api/v1/workspace/search?query=${encodeURIComponent(q)}&limit=${limit}`);
  return hits?.map((t) => ({ key: `${t.projectShortCode}-${t.testCaseNumber}`, title: t.title, project: t.projectTitle, section: t.section,
    url: `/tests/test-cases/${encodeURIComponent(t.projectShortCode)}/${t.testCaseNumber}` })) ?? null;
}
async function searchDevices(user, q, limit) {
  const hits = await fromSparky(user, `/api/v1/workspace/stock/devices?q=${encodeURIComponent(q)}`);
  return hits?.slice(0, limit).map((d) => ({ ref: d.ref, name: d.name, model: d.model, version: d.version, url: `/stock/devices?q=${encodeURIComponent(d.ref)}` })) // Stock's list, searched by its asset tag ?? null;
}

/** Everything matching `q` that `user` may see, by kind. */
export async function searchAll(user, q, { limit = 6 } = {}) {
  q = String(q ?? '').trim().slice(0, 200);
  const started = Date.now();
  const out = { query: q, issues: [], pages: [], projects: [], spaces: [], people: [], filters: [] };
  if (q.length < 2 && !/^[A-Za-z]+-\d+$/.test(q)) return { ...out, took: 0 };
  const has = (f) => hasFeature(user, f);
  if (has('projects')) {
    out.issues = searchIssues(user, q, limit * 2);
    out.projects = db.prepare("SELECT * FROM projects WHERE name LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 50").all(like(q), like(q))
      .filter((p) => can(user, p, 'browse')).slice(0, limit).map((p) => ({ key: p.key, name: p.name, url: `/projects/${p.key}` }));
  }
  if (has('filters')) out.filters = searchFilters(user, q, limit);
  if (has('docs')) {
    const pages = searchPages({ q, limit }, user);
    out.pages = (pages.results ?? pages).slice(0, limit).map((p) => ({ id: p.id, title: p.title, type: p.type ?? 'page', space: p.spaceName, spaceKey: p.spaceKey,
      excerpt: String(p.excerpt ?? '').replace(/\u0002/g, '[[').replace(/\u0003/g, ']]'), url: p.url ?? `/wiki/spaces/${p.spaceKey}/pages/${p.id}` }));
    const ql = q.toLowerCase();
    out.spaces = listSpaces(user).filter((s) => s.name.toLowerCase().includes(ql) || s.key.toLowerCase().includes(ql)).slice(0, limit)
      .map((s) => ({ key: s.key, name: s.name, url: `/wiki/spaces/${s.key}/overview` }));
  }
  if (has('people') || !user.is_guest) out.people = searchPeople(user, q, limit);
  // the other apps answer in parallel, and don't hold the rest back for long
  const [tests, devices] = await Promise.all([
    has('tests') && user.kind === 'person' ? searchTests(user, q, limit).catch((e) => { console.warn(`[search] Tests: ${e.message}`); return null; }) : null,
    has('stock') && user.kind === 'person' ? searchDevices(user, q, limit).catch(() => null) : null,
  ]);
  if (tests) out.tests = tests;
  if (devices) out.devices = devices;
  return { ...out, took: Date.now() - started };
}

export const searchApi = Router();
searchApi.get('/', authenticate, async (req, res, next) => {
  try { res.json(await searchAll(req.user, req.query.q, { limit: Math.min(Math.max(Number(req.query.limit) || 6, 1), 25) })); } catch (e) { next(e); }
});
