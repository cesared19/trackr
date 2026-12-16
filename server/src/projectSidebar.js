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
// PUT  /rest/trackr/1.0/myself/sidebar                { order: [ids], hidden: [ids] } (anyone, for themselves)
// GET  /rest/trackr/1.0/project/:key/tools/options    co-bord and Tests projects to link (project admins)
// PUT  /rest/trackr/1.0/project/:key/tools            { whiteboards: { projectId } | { create: true } | null, tests: { code } | { create: true } | null }
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, HttpError, addColumn } from './db.js';
import { authenticate } from './auth.js';
import { assertProject, can } from './permissions.js';
import { cobordEnabled, cobordUrl, makeTicket, cobordSecret } from './cobord.js';
import { builtinSparky } from './builtinSparky.js';
import { sparkyToken } from './search.js';

addColumn('projects', 'sidebar', "TEXT NOT NULL DEFAULT '{}'"); // { hidden: [feature ids], shortcuts: [{ id, name, url }] }
addColumn('projects', 'cobord_project_id', 'INTEGER');          // its Whiteboards project
addColumn('projects', 'tests_project_code', 'TEXT');            // its Tests (SparkyTC) project
addColumn('users', 'sidebar_prefs', "TEXT NOT NULL DEFAULT '{}'"); // { order: [ids], hidden: [ids] }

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
  return {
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
  const ok = (id) => IDS.has(id) || /^shortcut:[\w-]+$/.test(id);
  const next = {
    order: Array.isArray(b.order) ? [...new Set(b.order.map(String).filter(ok))].slice(0, 80) : [],
    hidden: Array.isArray(b.hidden) ? [...new Set(b.hidden.map(String).filter(ok))].slice(0, 80) : [],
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
    res.json(toolsOf(db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id)));
  } catch (e) { next(e); }
});
