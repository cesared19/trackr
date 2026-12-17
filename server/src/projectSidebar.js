// A project's sidebar, as in Jira: what it shows, and the tools nested in each project.
//
// - Project admins choose the project's features (hide what the team doesn't use) and add shortcuts (named links),
//   in Project settings → Sidebar or from the sidebar itself.
// - Each person orders the items and hides the ones they don't want, for themselves, in every project.
// - Whiteboards and Tests are linked per project: a Trackr project has its own co-bord project and its own Tests
//   (SparkyTC) project, chosen or created by a project admin, so the project's sidebar opens them directly.
//
// GET  /rest/trackr/1.0/project/:key/sidebar          what the sidebar shows for this person
// PUT  /rest/trackr/1.0/project/:key/sidebar          { hidden: [ids], shortcuts: [{ name, url }] } (project admins)
// PUT  /rest/trackr/1.0/myself/sidebar                { order, hidden, collapsed: [groups], expanded: ['filters'], starOrder: ['kind:id'] } (anyone, for themselves)
// GET  /rest/trackr/1.0/myself/starred                the person's starred projects, filters, dashboards and Docs pages
// PUT|DELETE /rest/trackr/1.0/myself/starred/:kind/:id  star or unstar one (kind: project, filter, dashboard, page)
// GET  /rest/trackr/1.0/project/:key/tools/options    co-bord and Tests projects to link (project admins)
// PUT  /rest/trackr/1.0/project/:key/tools            { whiteboards: { projectId } | { create: true } | null, tests: { code } | { create: true } | null }
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, HttpError, addColumn } from './db.js';
import { authenticate, createApiToken, hashPassword } from './auth.js';
import { publicUrl } from './issues.js';
import { assertProject, can } from './permissions.js';
import { cobordEnabled, cobordUrl, makeTicket, cobordSecret } from './cobord.js';
import { builtinSparky } from './builtinSparky.js';
import { sparkyToken } from './search.js';
import { visibleSql as filterVisibleSql } from './routes/filters.js';
import { canView as canViewPage, starPage } from './docs.js';
import { hasFeature } from './userTypes.js';

addColumn('projects', 'sidebar', "TEXT NOT NULL DEFAULT '{}'"); // { hidden: [feature ids], shortcuts: [{ id, name, url }] }
addColumn('projects', 'cobord_project_id', 'INTEGER');          // its Whiteboards project
addColumn('projects', 'tests_project_code', 'TEXT');            // its Tests (SparkyTC) project
addColumn('projects', 'tools_connected', 'TEXT');               // what its whiteboards were last connected to (JSON)
addColumn('users', 'sidebar_prefs', "TEXT NOT NULL DEFAULT '{}'"); // { order: [ids], hidden: [ids], collapsed: [groups] }
// stars on projects and dashboards (filters and Docs pages keep theirs in filter_favourites and doc_stars)
db.exec(`CREATE TABLE IF NOT EXISTS stars (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('project','dashboard')),
  ref        INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, kind, ref)
)`);

/** Everything a project sidebar can show, in Jira's order, then Trackr's own tools. `feature` is the user-type part it needs. */
export const SIDEBAR_ITEMS = [
  { id: 'summary', label: 'Summary', group: 'planning' },
  { id: 'timeline', label: 'Timeline', group: 'planning', feature: 'boards' },
  { id: 'backlog', label: 'Backlog', group: 'planning', feature: 'boards', scrumOnly: true },
  { id: 'board', label: 'Board', group: 'planning', feature: 'boards' },
  { id: 'calendar', label: 'Calendar', group: 'planning' },
  { id: 'list', label: 'List', group: 'planning' },
  { id: 'reports', label: 'Reports', group: 'planning', feature: 'reports' },
  { id: 'releases', label: 'Releases', group: 'planning' },
  { id: 'components', label: 'Components', group: 'planning' },
  { id: 'insights', label: 'Insights', group: 'tools', feature: 'insights' },
  { id: 'filters', label: 'Filters', group: 'tools', feature: 'filters' },
  { id: 'dashboards', label: 'Dashboards', group: 'tools', feature: 'dashboards' },
  { id: 'docs', label: 'Docs', group: 'tools', feature: 'docs' },
  { id: 'whiteboards', label: 'Whiteboards', group: 'tools', feature: 'whiteboards' },
  { id: 'tests', label: 'Tests', group: 'tools', feature: 'tests' },
];
const IDS = new Set(SIDEBAR_ITEMS.map((i) => i.id));
const GROUP_IDS = new Set(['starred', 'planning', 'tools', 'shortcuts']);
const EXPANDABLE = new Set(['filters']); // items that open into a list of their own (Filters: starred and default filters)
const STAR_REF = /^(project|filter|dashboard|page):[\w-]{1,40}$/; // a starred item in the person's own order
const parse = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

export function projectSidebar(project) {
  const s = parse(project.sidebar);
  return { hidden: (s.hidden ?? []).filter((id) => IDS.has(id)), shortcuts: Array.isArray(s.shortcuts) ? s.shortcuts : [] };
}
export function personalSidebar(user) {
  const s = parse(user.sidebar_prefs);
  const shortcutIds = (id) => /^shortcut:[\w-]+$/.test(id);
  return {
    order: (s.order ?? []).filter((id) => IDS.has(id) || shortcutIds(id)),
    hidden: (s.hidden ?? []).filter((id) => IDS.has(id) || shortcutIds(id)),
    collapsed: (s.collapsed ?? []).filter((g) => GROUP_IDS.has(g)),
    expanded: (s.expanded ?? []).filter((id) => EXPANDABLE.has(id)),
    starOrder: (s.starOrder ?? []).filter((id) => STAR_REF.test(id)),
  };
}

const projectOf = (req) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(req.params.key));
  if (!p) throw new HttpError(404, `No project could be found with key '${req.params.key}'.`);
  assertProject(req.user, p, 'browse');
  return p;
};

function cleanShortcut(s) {
  const name = String(s?.name ?? '').trim().slice(0, 60);
  const url = String(s?.url ?? '').trim().slice(0, 1000);
  if (!name) throw new HttpError(400, 'A shortcut needs a name.', { shortcuts: 'Give each shortcut a name.' });
  // links to other sites (https/http) or to pages of this Trackr (/...), never javascript: or data:
  if (!/^https?:\/\/[^\s]+$/i.test(url) && !/^\/(?!\/)[^\s]*$/.test(url)) throw new HttpError(400, `"${url}" isn't a web address.`, { shortcuts: 'Use an address starting with https:// or /.' });
  return { id: /^[\w-]{1,40}$/.test(s?.id ?? '') ? s.id : crypto.randomBytes(5).toString('hex'), name, url };
}

// ---------------- the linked tools ----------------
/** co-bord, signed in as `user` (the same one-minute ticket the web app uses), for its JSON API. */
async function cobordAs(user) {
  if (!cobordEnabled()) throw new HttpError(409, 'Whiteboards (co-bord) is not running on this server.');
  const base = cobordUrl();
  const ticket = makeTicket(cobordSecret(), user);
  const r = await fetch(`${base}/api/auth/trackr?ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent('/cobord/')}`, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  const cookie = (r.headers.getSetCookie?.() ?? [r.headers.get('set-cookie')]).filter(Boolean).map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new HttpError(502, 'Whiteboards (co-bord) did not sign in.');
  return async (method, path, body) => {
    const res = await fetch(`${base}${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
    const text = await res.text();
    if (!res.ok) throw new HttpError(502, `Whiteboards (co-bord) answered ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
}
/** Tests (SparkyTC), as `user`, for its workspace API. */
async function sparkyAs(user) {
  const s = builtinSparky() ? await sparkyToken(user) : null;
  if (!s) throw new HttpError(409, 'Test management (SparkyTC) is not running on this server.');
  return async (method, path, body) => {
    const res = await fetch(`${s.sparky.backendUrl}${path}`, { method, headers: { authorization: `Bearer ${s.token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    if (!res.ok) throw new HttpError(res.status === 400 ? 400 : 502, `Tests (SparkyTC) answered ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
}

function toolsOf(p) {
  let connected = null;
  try { connected = p.tools_connected ? JSON.parse(p.tools_connected) : null; } catch { /* none */ }
  return {
    connected,
    whiteboards: { available: cobordEnabled(), projectId: p.cobord_project_id ? String(p.cobord_project_id) : null },
    tests: { available: !!builtinSparky(), code: p.tests_project_code ?? null },
  };
}

export const projectSidebarApi = Router();
projectSidebarApi.use(authenticate);

projectSidebarApi.get('/project/:key/sidebar', (req, res) => {
  const p = projectOf(req);
  const space = db.prepare('SELECT key, name FROM doc_spaces WHERE project_id = ? ORDER BY id LIMIT 1').get(p.id);
  res.json({
    items: SIDEBAR_ITEMS.filter((i) => !(i.scrumOnly && p.type !== 'scrum')),
    project: projectSidebar(p),
    personal: personalSidebar(req.user),
    tools: { ...toolsOf(p), docs: space ? { spaceKey: space.key, name: space.name } : null },
    canEdit: can(req.user, p, 'admin'),
  });
});

projectSidebarApi.put('/project/:key/sidebar', (req, res) => {
  const p = projectOf(req);
  assertProject(req.user, p, 'admin');
  const cur = projectSidebar(p);
  const b = req.body ?? {};
  const next = {
    hidden: Array.isArray(b.hidden) ? [...new Set(b.hidden.map(String).filter((id) => IDS.has(id)))] : cur.hidden,
    shortcuts: Array.isArray(b.shortcuts) ? b.shortcuts.slice(0, 20).map(cleanShortcut) : cur.shortcuts,
  };
  db.prepare('UPDATE projects SET sidebar = ? WHERE id = ?').run(JSON.stringify(next), p.id);
  res.json(next);
});

projectSidebarApi.put('/myself/sidebar', (req, res) => {
  const b = req.body ?? {};
  const cur = personalSidebar(req.user);
  const ok = (id) => IDS.has(id) || /^shortcut:[\w-]+$/.test(id);
  // what's left out stays as it was: folding a group doesn't need the order
  const next = {
    order: Array.isArray(b.order) ? [...new Set(b.order.map(String).filter(ok))].slice(0, 80) : cur.order,
    hidden: Array.isArray(b.hidden) ? [...new Set(b.hidden.map(String).filter(ok))].slice(0, 80) : cur.hidden,
    collapsed: Array.isArray(b.collapsed) ? [...new Set(b.collapsed.map(String).filter((g) => GROUP_IDS.has(g)))] : cur.collapsed,
    expanded: Array.isArray(b.expanded) ? [...new Set(b.expanded.map(String).filter((id) => EXPANDABLE.has(id)))] : cur.expanded,
    starOrder: Array.isArray(b.starOrder) ? [...new Set(b.starOrder.map(String).filter((id) => STAR_REF.test(id)))].slice(0, 200) : cur.starOrder,
  };
  db.prepare('UPDATE users SET sidebar_prefs = ? WHERE id = ?').run(JSON.stringify(next), req.user.id);
  res.json(next);
});

projectSidebarApi.get('/project/:key/tools/options', async (req, res, next) => {
  try {
    const p = projectOf(req);
    assertProject(req.user, p, 'admin');
    const out = { ...toolsOf(p), whiteboardProjects: [], testProjects: [] };
    if (out.whiteboards.available) {
      try { out.whiteboardProjects = ((await (await cobordAs(req.user))('GET', '/api/projects'))?.projects ?? []).map((x) => ({ id: String(x.id), name: x.name })); } catch (e) { out.whiteboardsError = e.message; }
    }
    if (out.tests.available) {
      try { out.testProjects = ((await (await sparkyAs(req.user))('GET', '/api/v1/workspace/projects'))?.data ?? []).map((x) => ({ code: x.projectShortCode, name: x.title })); } catch (e) { out.testsError = e.message; }
    }
    res.json(out);
  } catch (e) { next(e); }
});

projectSidebarApi.put('/project/:key/tools', async (req, res, next) => {
  try {
    const p = projectOf(req);
    assertProject(req.user, p, 'admin');
    const b = req.body ?? {};
    if ('whiteboards' in b) {
      let id = null;
      if (b.whiteboards?.create) {
        const created = await (await cobordAs(req.user))('POST', '/api/projects', { name: p.name, description: `Whiteboards of ${p.key} in Trackr` });
        id = Number(created?.project?.id);
      } else if (b.whiteboards?.projectId) {
        id = Number(b.whiteboards.projectId);
        const list = ((await (await cobordAs(req.user))('GET', '/api/projects'))?.projects ?? []);
        if (!list.some((x) => Number(x.id) === id)) throw new HttpError(400, 'No such Whiteboards project, or you can\'t open it.');
      }
      db.prepare('UPDATE projects SET cobord_project_id = ? WHERE id = ?').run(id || null, p.id);
    }
    if ('tests' in b) {
      let code = null;
      if (b.tests?.create) {
        code = String(p.key).toUpperCase().replace(/[^A-Z0-9]/g, '');
        const sparky = await sparkyAs(req.user);
        const have = ((await sparky('GET', '/api/v1/workspace/projects'))?.data ?? []).some((x) => x.projectShortCode === code);
        if (!have) await sparky('POST', '/api/v1/workspace/projects', { title: p.name, projectShortCode: code, description: `Tests of ${p.key} in Trackr` });
      } else if (b.tests?.code) {
        code = String(b.tests.code).toUpperCase();
        const list = ((await (await sparkyAs(req.user))('GET', '/api/v1/workspace/projects'))?.data ?? []);
        if (!list.some((x) => x.projectShortCode === code)) throw new HttpError(400, 'No such Tests project, or you can\'t open it.');
      }
      db.prepare('UPDATE projects SET tests_project_code = ? WHERE id = ?').run(code, p.id);
    }
    // the project's whiteboards then use its issues, Docs space and Tests
    const now = db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id);
    if (now.cobord_project_id) await connectTools(now, req.user);
    res.json(toolsOf(db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id)));
  } catch (e) { next(e); }
});

// Connect again (Project settings → Features), e.g. after the project gets a Docs space or Tests
projectSidebarApi.post('/project/:key/tools/connect', async (req, res, next) => {
  try {
    const p = projectOf(req);
    assertProject(req.user, p, 'admin');
    if (!p.cobord_project_id) throw new HttpError(400, 'Give the project its whiteboards first.');
    await connectTools(p, req.user);
    res.json(toolsOf(db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id)));
  } catch (e) { next(e); }
});

// ---------------- Connecting a project's whiteboards to the rest of Trackr ----------------
// A co-bord project talks to Jira, Confluence and SparkyTC with an address and a token. Inside Trackr those are
// Trackr itself (issues), the project's Docs space (Confluence API) and its Tests project: Trackr fills them in, as
// the Whiteboards app account, so a board can link issues, publish pages to Docs and generate test cases.
const WHITEBOARDS_BOT = 'whiteboards@trackr.local';
function whiteboardsBot() {
  let bot = db.prepare('SELECT * FROM users WHERE email = ?').get(WHITEBOARDS_BOT);
  if (!bot) {
    const id = db.prepare("INSERT INTO users (email, display_name, password_hash, role, kind, email_notifications) VALUES (?, 'Whiteboards', ?, 'member', 'app', 0)")
      .run(WHITEBOARDS_BOT, hashPassword(crypto.randomBytes(24).toString('hex'))).lastInsertRowid;
    bot = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  }
  return bot;
}
/** A fresh API token of the Whiteboards account for one project (the one before is revoked). */
function botToken(p) {
  const bot = whiteboardsBot();
  const label = `Whiteboards: ${p.key}`;
  db.prepare('DELETE FROM api_tokens WHERE user_id = ? AND label = ?').run(bot.id, label);
  return { email: bot.email, token: createApiToken(bot.id, label).token };
}
/** Where co-bord reaches Trackr: inside Trackr's process the internal address, else the public one. */
const trackrForCobord = () => process.env.COBORD_TRACKR_INTERNAL_URL && !process.env.COBORD_URL ? process.env.COBORD_TRACKR_INTERNAL_URL : publicUrl();

export async function connectTools(p, user) {
  const cobord = await cobordAs(user);
  const id = p.cobord_project_id;
  const url = trackrForCobord();
  const result = { at: new Date().toISOString(), issues: false, docs: null, tests: null, errors: [] };
  const step = async (what, fn) => { try { return await fn(); } catch (e) { result.errors.push(`${what}: ${e.message}`); return null; } };
  const auth = botToken(p);
  // the account works in the project and edits its Docs space, also when they're private
  const bot = whiteboardsBot();
  db.prepare("INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, 'member') ON CONFLICT (project_id, user_id) DO NOTHING").run(p.id, bot.id);
  // issues: Trackr as co-bord's Jira, in this project, as Tasks
  result.issues = !!(await step('Issues', () => cobord('PUT', `/api/projects/${id}/jira`, { url, email: auth.email, token: auth.token, projectKey: p.key, issueType: 'Task' })));
  // Docs: the project's space as co-bord's Confluence
  const space = db.prepare('SELECT key FROM doc_spaces WHERE project_id = ? ORDER BY id LIMIT 1').get(p.id);
  if (space) db.prepare("INSERT INTO doc_space_members (space_id, user_id, role) VALUES ((SELECT id FROM doc_spaces WHERE key = ?), ?, 'editor') ON CONFLICT (space_id, user_id) DO NOTHING").run(space.key, bot.id);
  if (space) result.docs = (await step('Docs', () => cobord('PUT', `/api/projects/${id}/confluence`, { url, email: auth.email, token: auth.token, spaceKey: space.key }))) ? space.key : null;
  // Tests: the project's SparkyTC project, with a project API token that may create test cases
  if (p.tests_project_code && builtinSparky()) {
    result.tests = await step('Tests', async () => {
      const sparky = await sparkyAs(user);
      // the token made for the whiteboards before is revoked: one at a time
      const code = encodeURIComponent(p.tests_project_code);
      for (const t of (await sparky('GET', `/api/v1/workspace/projects/${code}/api-tokens`))?.data ?? []) {
        if (t.name === 'Whiteboards (Trackr)' && !t.revokedAt) await sparky('DELETE', `/api/v1/workspace/api-tokens/${encodeURIComponent(t.tokenID)}`);
      }
      const made = await sparky('POST', `/api/v1/workspace/projects/${encodeURIComponent(p.tests_project_code)}/api-tokens`, { name: 'Whiteboards (Trackr)', canWrite: true });
      const secret = made?.data?.secret;
      if (!secret) throw new Error('no token');
      // through Tests' own web address, which stays the same when the backend's port changes on a restart
      await cobord('PUT', `/api/projects/${id}/sparkytc`, { url: `${trackrForCobord()}/sparkytc`, publicUrl: `${publicUrl()}/sparkytc`, token: secret });
      return p.tests_project_code;
    });
  }
  db.prepare('UPDATE projects SET tools_connected = ? WHERE id = ?').run(JSON.stringify(result), p.id);
  return result;
}

// ---------------- Starred: what each person pins to the top of the sidebar ----------------
const KINDS = { project: 'projects', filter: 'filters', dashboard: 'dashboards', page: 'docs' }; // kind -> the part of Trackr it needs
const projectRow = (id) => (id ? db.prepare('SELECT * FROM projects WHERE id = ?').get(id) : null);
const dashboardVisible = (d, user) => (d.project_id ? can(user, projectRow(d.project_id), 'browse') : (d.owner_id === user.id || d.shared));
const pagePath = (spaceKey, id) => `/wiki/spaces/${spaceKey}/pages/${id}`;

/** The person's starred items, each with where it opens; what they can no longer see is left out. */
export function starredOf(user) {
  const out = [];
  if (hasFeature(user, 'projects')) {
    for (const p of db.prepare("SELECT p.* FROM stars s JOIN projects p ON p.id = s.ref WHERE s.user_id = ? AND s.kind = 'project' ORDER BY p.name COLLATE NOCASE").all(user.id)) {
      if (can(user, p, 'browse')) out.push({ kind: 'project', id: p.key, name: p.name, url: `/projects/${p.key}`, project: { key: p.key, name: p.name } });
    }
  }
  if (hasFeature(user, 'filters')) {
    const v = filterVisibleSql(user);
    for (const f of db.prepare(`SELECT f.* FROM filters f JOIN filter_favourites x ON x.filter_id = f.id AND x.user_id = ? WHERE ${v.sql} ORDER BY f.name COLLATE NOCASE`).all(user.id, ...v.params)) {
      const p = projectRow(f.project_id);
      out.push({ kind: 'filter', id: String(f.id), name: f.name, url: p ? `/projects/${p.key}/issues?filter=${f.id}` : `/issues?filter=${f.id}`, project: p ? { key: p.key, name: p.name } : null });
    }
  }
  if (hasFeature(user, 'dashboards')) {
    for (const d of db.prepare("SELECT d.* FROM stars s JOIN dashboards d ON d.id = s.ref WHERE s.user_id = ? AND s.kind = 'dashboard' ORDER BY d.name COLLATE NOCASE").all(user.id)) {
      if (!dashboardVisible(d, user)) continue;
      const p = projectRow(d.project_id);
      out.push({ kind: 'dashboard', id: String(d.id), name: d.name, url: p ? `/projects/${p.key}/dashboards/${d.id}` : `/dashboards/${d.id}`, project: p ? { key: p.key, name: p.name } : null });
    }
  }
  if (hasFeature(user, 'docs')) {
    for (const pg of db.prepare("SELECT p.*, sp.key AS space_key, sp.name AS space_name FROM doc_stars s JOIN doc_pages p ON p.id = s.page_id JOIN doc_spaces sp ON sp.id = p.space_id WHERE s.user_id = ? AND p.status = 'current' ORDER BY p.title COLLATE NOCASE LIMIT 100").all(user.id)) {
      if (canViewPage(user, pg)) out.push({ kind: 'page', id: String(pg.id), name: pg.title, url: pagePath(pg.space_key, pg.id), space: { key: pg.space_key, name: pg.space_name } });
    }
  }
  return out;
}

/** Whether the person has starred a project or a dashboard. */
export const isStarred = (user, kind, ref) => !!db.prepare('SELECT 1 FROM stars WHERE user_id = ? AND kind = ? AND ref = ?').get(user.id, kind, ref);

function setStar(user, kind, id, on) {
  if (!KINDS[kind]) throw new HttpError(404, 'Only projects, filters, dashboards and Docs pages can be starred.');
  if (!hasFeature(user, KINDS[kind])) throw new HttpError(403, 'That part of Trackr is not in your user type.');
  if (kind === 'page') { starPage(id, on, user); return; }
  let ref;
  if (kind === 'project') {
    const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(id));
    if (!p || !can(user, p, 'browse')) throw new HttpError(404, `No project could be found with key '${id}'.`);
    ref = p.id;
  } else if (kind === 'filter') {
    const v = filterVisibleSql(user);
    const f = db.prepare(`SELECT f.* FROM filters f WHERE f.id = ? AND ${v.sql}`).get(Number(id) || -1, ...v.params);
    if (!f) throw new HttpError(404, 'Filter not found.');
    db.prepare(on ? 'INSERT OR IGNORE INTO filter_favourites (filter_id, user_id) VALUES (?, ?)' : 'DELETE FROM filter_favourites WHERE filter_id = ? AND user_id = ?').run(f.id, user.id);
    return;
  } else {
    const d = db.prepare('SELECT * FROM dashboards WHERE id = ?').get(Number(id) || -1);
    if (!d || !dashboardVisible(d, user)) throw new HttpError(404, 'Dashboard not found.');
    ref = d.id;
  }
  db.prepare(on ? 'INSERT OR IGNORE INTO stars (user_id, kind, ref) VALUES (?, ?, ?)' : 'DELETE FROM stars WHERE user_id = ? AND kind = ? AND ref = ?').run(user.id, kind, ref);
}

projectSidebarApi.get('/myself/starred', (req, res) => res.json({ items: starredOf(req.user) }));
projectSidebarApi.put('/myself/starred/:kind/:id', (req, res) => { setStar(req.user, req.params.kind, req.params.id, true); res.json({ items: starredOf(req.user) }); });
projectSidebarApi.delete('/myself/starred/:kind/:id', (req, res) => { setStar(req.user, req.params.kind, req.params.id, false); res.json({ items: starredOf(req.user) }); });
