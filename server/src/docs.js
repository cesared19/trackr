// Docs: Trackr's Confluence. Spaces hold a tree of pages; every publish is a version; pages have comments (on the page or on
// a piece of its text), attachments, labels, likes, stars, watchers and restrictions, and know the Trackr issues they talk about.
// Routes: routes/docs.js (Trackr's own API, /rest/docs/1.0) and routes/wiki.js (Confluence's REST API, /wiki).
import { can, canBrowseIssueId, USER_GROUPS } from './permissions.js';
import { requestCache } from './viewer.js';
import fs from 'node:fs';
import path from 'node:path';
import { db, tx, now, HttpError, ATTACHMENTS_DIR, bus } from './db.js';
import { serializeUser, publicUrl, getIssueRow } from './issues.js';
import { sanitizeBody, plainText, excerpt, issueKeysIn, mentionsIn, fileUrl } from './docsHtml.js';
import { BUILTIN_TEMPLATES, homeBody } from './docsTemplates.js';

const userRow = (id) => (id == null ? null : db.prepare('SELECT * FROM users WHERE id = ?').get(id));
const userOf = (id) => serializeUser(userRow(id));
const isAdmin = (user) => user?.role === 'admin';

// ---------------- spaces ----------------
export const SPACE_KEY = /^[A-Z][A-Z0-9]{0,19}$/;

export function getSpace(keyOrId) {
  const s = /^\d+$/.test(String(keyOrId))
    ? db.prepare('SELECT * FROM doc_spaces WHERE id = ?').get(Number(keyOrId))
    : db.prepare('SELECT * FROM doc_spaces WHERE key = ?').get(String(keyOrId));
  if (!s) throw new HttpError(404, `No space with the key ${keyOrId}.`);
  return s;
}

export function serializeSpace(s, user) {
  const project = s.project_id ? db.prepare('SELECT key, name FROM projects WHERE id = ?').get(s.project_id) : null;
  return {
    id: String(s.id), key: s.key, name: s.name, description: s.description, icon: s.icon, color: s.color,
    project: project ? { key: project.key, name: project.name } : null,
    homePageId: s.home_page_id ? String(s.home_page_id) : null,
    archived: !!s.archived,
    createdBy: userOf(s.created_by), created: s.created_at, updated: s.updated_at,
    pageCount: db.prepare("SELECT COUNT(*) n FROM doc_pages WHERE space_id = ? AND status = 'current' AND kind = 'page'").get(s.id).n,
    blogCount: db.prepare("SELECT COUNT(*) n FROM doc_pages WHERE space_id = ? AND status = 'current' AND kind = 'blogpost'").get(s.id).n,
    watching: !!(user && db.prepare('SELECT 1 FROM doc_space_watchers WHERE space_id = ? AND user_id = ?').get(s.id, user.id)),
    canAdmin: canAdminSpace(user, s),
    access: s.access ?? 'open',
    myRole: spaceRole(user, s),
    canEdit: canEditSpace(user, s),
  };
}

// ---------------- who can see a space, edit in it, run it ----------------
// Each space has an access level, like projects: open (everyone reads and edits; spaces from before had this),
// limited (everyone reads and comments; members edit) or private (members only). Members have a role: viewer (reads,
// comments), editor (also writes pages), admin (also the space's settings and members), given to people or to groups
// (a group's role reaches the teams and groups inside it). A space linked to a project also lets in that project's
// members (lead and admins as admins, members as editors, viewers as viewers). The space's creator and Trackr
// admins are admins. Guests get no default: only the spaces they're given. A hidden space answers 404.
export const SPACE_ACCESS = ['open', 'limited', 'private'];
export const SPACE_ROLES = ['viewer', 'editor', 'admin'];
const SRANK = { viewer: 1, editor: 2, admin: 3 };
const SPACE_DEFAULT = { open: 'editor', limited: 'viewer', private: null };
const FROM_PROJECT = { viewer: 'viewer', member: 'editor', admin: 'admin' };

/** Someone's role in a space: admin, editor, viewer, or null when they may not see it. */
export function spaceRole(user, s) {
  if (!user || !s) return null;
  if (isAdmin(user) || user.kind === 'app' || s.created_by === user.id) return 'admin';
  const cache = requestCache('spaceRoles');
  const key = `${user.id}:${s.id}`;
  if (cache.has(key)) return cache.get(key);
  const roles = [
    db.prepare('SELECT role FROM doc_space_members WHERE space_id = ? AND user_id = ?').get(s.id, user.id)?.role,
    ...db.prepare(`SELECT role FROM doc_space_group_roles WHERE space_id = ? AND group_id IN (${USER_GROUPS})`).all(s.id, user.id).map((r) => r.role),
    user.is_guest ? null : SPACE_DEFAULT[s.access ?? 'open'],
  ];
  if (s.project_id) { // the linked project's own members (not everyone an open project lets in)
    const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(s.project_id);
    if (p?.lead_id === user.id) roles.push('admin');
    roles.push(FROM_PROJECT[db.prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?').get(s.project_id, user.id)?.role]);
    for (const r of db.prepare(`SELECT role FROM project_group_roles WHERE project_id = ? AND group_id IN (${USER_GROUPS})`).all(s.project_id, user.id)) roles.push(FROM_PROJECT[r.role]);
  }
  const role = roles.reduce((best, r) => ((SRANK[r] ?? 0) > (SRANK[best] ?? 0) ? r : best), null);
  cache.set(key, role);
  return role;
}
export const canViewSpace = (user, s) => !!spaceRole(user, s);
export const canEditSpace = (user, s) => (SRANK[spaceRole(user, s)] ?? 0) >= SRANK.editor;
export const canAdminSpace = (user, s) => spaceRole(user, s) === 'admin';
const spaceRow = (id) => db.prepare('SELECT * FROM doc_spaces WHERE id = ?').get(id);

/** The space, if `user` may see it (404 otherwise, so private spaces don't show they exist). */
export function viewableSpace(keyOrId, user) {
  const s = getSpace(keyOrId);
  if (!canViewSpace(user, s)) throw new HttpError(404, `No space with the key ${keyOrId}.`);
  return s;
}
/** The space, if `user` may write pages in it. */
export function editableSpace(keyOrId, user) {
  const s = viewableSpace(keyOrId, user);
  if (!canEditSpace(user, s)) throw new HttpError(403, `You can read ${s.name} but not write in it. A space admin can make you an editor.`);
  return s;
}

export function listSpaces(user, { includeArchived = false } = {}) {
  return db.prepare(`SELECT * FROM doc_spaces ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY name COLLATE NOCASE`).all()
    .filter((s) => canViewSpace(user, s)).map((s) => serializeSpace(s, user));
}

// ---------------- space access and members (space settings → Access) ----------------
export function spaceAccess(keyOrId, user) {
  const s = viewableSpace(keyOrId, user);
  const members = db.prepare(`SELECT u.*, m.role AS space_role FROM doc_space_members m JOIN users u ON u.id = m.user_id
    WHERE m.space_id = ? ORDER BY u.display_name COLLATE NOCASE`).all(s.id);
  const groups = db.prepare(`SELECT g.*, r.role AS space_role FROM doc_space_group_roles r JOIN groups g ON g.id = r.group_id
    WHERE r.space_id = ? ORDER BY g.name COLLATE NOCASE`).all(s.id);
  const project = s.project_id ? db.prepare('SELECT key, name FROM projects WHERE id = ?').get(s.project_id) : null;
  return {
    access: s.access ?? 'open',
    creator: userOf(s.created_by),
    project: project ? { key: project.key, name: project.name } : null,
    members: members.map((m) => ({ ...serializeUser(m), spaceRole: m.space_role })),
    groups: groups.map((g) => ({ id: String(g.id), name: g.name, kind: g.kind, spaceRole: g.space_role })),
    myRole: spaceRole(user, s),
  };
}
const adminOf = (keyOrId, user) => {
  const s = viewableSpace(keyOrId, user);
  if (!canAdminSpace(user, s)) throw new HttpError(403, `Only ${s.name}'s admins can change who has access to it.`);
  return s;
};
const spaceRoleOf = (r) => {
  if (!SPACE_ROLES.includes(r)) throw new HttpError(400, 'role must be viewer, editor or admin.');
  return r;
};
export function setSpaceAccess(keyOrId, access, user) {
  const s = adminOf(keyOrId, user);
  if (!SPACE_ACCESS.includes(access)) throw new HttpError(400, 'access must be open, limited or private.');
  db.prepare('UPDATE doc_spaces SET access = ?, updated_at = ? WHERE id = ?').run(access, now(), s.id);
  requestCache('spaceRoles').clear();
  return spaceAccess(s.id, user);
}
export function setSpaceMember(keyOrId, userId, role, user) {
  const s = adminOf(keyOrId, user);
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND kind = 'person'").get(Number(userId));
  if (!u) throw new HttpError(404, 'User not found.');
  db.prepare('INSERT INTO doc_space_members (space_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (space_id, user_id) DO UPDATE SET role = excluded.role')
    .run(s.id, u.id, spaceRoleOf(role));
  requestCache('spaceRoles').clear();
  return spaceAccess(s.id, user);
}
export function removeSpaceMember(keyOrId, userId, user) {
  const s = adminOf(keyOrId, user);
  db.prepare('DELETE FROM doc_space_members WHERE space_id = ? AND user_id = ?').run(s.id, Number(userId));
  requestCache('spaceRoles').clear();
  return spaceAccess(s.id, user);
}
export function setSpaceGroup(keyOrId, groupId, role, user) {
  const s = adminOf(keyOrId, user);
  const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(Number(groupId));
  if (!g) throw new HttpError(404, 'Group not found.');
  db.prepare('INSERT INTO doc_space_group_roles (space_id, group_id, role) VALUES (?, ?, ?) ON CONFLICT (space_id, group_id) DO UPDATE SET role = excluded.role')
    .run(s.id, g.id, spaceRoleOf(role));
  requestCache('spaceRoles').clear();
  return spaceAccess(s.id, user);
}
export function removeSpaceGroup(keyOrId, groupId, user) {
  const s = adminOf(keyOrId, user);
  db.prepare('DELETE FROM doc_space_group_roles WHERE space_id = ? AND group_id = ?').run(s.id, Number(groupId));
  requestCache('spaceRoles').clear();
  return spaceAccess(s.id, user);
}

function projectIdOf(projectKey, user) {
  if (!projectKey) return null;
  const p = db.prepare('SELECT * FROM projects WHERE key = ?').get(projectKey);
  if (!p || (user && !can(user, p, 'browse'))) throw new HttpError(400, `There's no project with the key ${projectKey}.`, { project: 'Not found' });
  return p.id;
}

export function createSpace({ key, name, description = '', icon = '', color, projectKey, homeTitle, access = 'open' }, user) {
  key = String(key ?? '').trim().toUpperCase();
  name = String(name ?? '').trim();
  if (!SPACE_KEY.test(key)) throw new HttpError(400, 'A space key is 1 to 20 letters and numbers, starting with a letter.', { key: 'Invalid' });
  if (!name) throw new HttpError(400, 'Give the space a name.', { name: 'Required' });
  if (db.prepare('SELECT 1 FROM doc_spaces WHERE key = ?').get(key)) throw new HttpError(400, `A space with the key ${key} already exists.`, { key: 'Taken' });
  if (!SPACE_ACCESS.includes(access)) throw new HttpError(400, 'access must be open, limited or private.', { access: 'Invalid' });
  if (user?.is_guest) throw new HttpError(403, 'Guests work in the spaces they are given and can\'t create new ones.');
  const projectId = projectIdOf(projectKey, user);
  return tx(() => {
    const ts = now();
    const id = Number(db.prepare('INSERT INTO doc_spaces (key, name, description, icon, color, project_id, created_by, created_at, updated_at, access) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(key, name.slice(0, 200), String(description).slice(0, 2000), String(icon).slice(0, 8), color || '#4c3fd1', projectId, user.id, ts, ts, access).lastInsertRowid);
    const space = db.prepare('SELECT * FROM doc_spaces WHERE id = ?').get(id);
    const home = createPage({ spaceId: id, title: homeTitle || `${name} Home`, body: homeBody(space, projectKey) }, user, { quiet: true });
    db.prepare('UPDATE doc_spaces SET home_page_id = ? WHERE id = ?').run(Number(home.id), id);
    db.prepare('INSERT OR IGNORE INTO doc_space_watchers (space_id, user_id) VALUES (?, ?)').run(id, user.id);
    return db.prepare('SELECT * FROM doc_spaces WHERE id = ?').get(id);
  });
}

export function updateSpace(keyOrId, patch, user) {
  const s = getSpace(keyOrId);
  if (!canViewSpace(user, s)) throw new HttpError(404, `No space with the key ${keyOrId}.`);
  if (!canAdminSpace(user, s)) throw new HttpError(403, 'Only the space\'s admins can change its settings.');
  const sets = {};
  if (patch.name !== undefined) { if (!String(patch.name).trim()) throw new HttpError(400, 'Give the space a name.'); sets.name = String(patch.name).trim().slice(0, 200); }
  if (patch.description !== undefined) sets.description = String(patch.description ?? '').slice(0, 2000);
  if (patch.icon !== undefined) sets.icon = String(patch.icon ?? '').slice(0, 8);
  if (patch.color !== undefined) sets.color = /^#[0-9a-f]{6}$/i.test(patch.color) ? patch.color : s.color;
  if (patch.projectKey !== undefined) sets.project_id = projectIdOf(patch.projectKey, user);
  if (patch.archived !== undefined) sets.archived = patch.archived ? 1 : 0;
  if (patch.homePageId !== undefined) {
    const p = patch.homePageId ? getPageRow(patch.homePageId) : null;
    if (p && p.space_id !== s.id) throw new HttpError(400, 'The home page must be in the space.');
    sets.home_page_id = p ? p.id : null;
  }
  if (Object.keys(sets).length) {
    sets.updated_at = now();
    db.prepare(`UPDATE doc_spaces SET ${Object.keys(sets).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(sets), s.id);
  }
  return db.prepare('SELECT * FROM doc_spaces WHERE id = ?').get(s.id);
}

export function deleteSpace(keyOrId, user) {
  const s = getSpace(keyOrId);
  if (!canViewSpace(user, s)) throw new HttpError(404, `No space with the key ${keyOrId}.`);
  if (!canAdminSpace(user, s)) throw new HttpError(403, 'Only the space\'s admins can delete it.');
  const files = db.prepare('SELECT a.storage FROM doc_attachments a JOIN doc_pages p ON p.id = a.page_id WHERE p.space_id = ?').all(s.id).map((r) => r.storage);
  tx(() => {
    for (const p of db.prepare('SELECT id FROM doc_pages WHERE space_id = ?').all(s.id)) db.prepare('DELETE FROM doc_search WHERE rowid = ?').run(p.id);
    db.prepare('DELETE FROM doc_spaces WHERE id = ?').run(s.id);
  });
  removeFiles(files);
}

// ---------------- who can see and edit ----------------
const restrictedTo = (pageId, kind) => db.prepare('SELECT user_id FROM doc_restrictions WHERE page_id = ? AND kind = ?').all(pageId, kind).map((r) => r.user_id);

/** Ancestors, nearest first. */
export function ancestorsOf(page) {
  const out = [];
  const seen = new Set([page.id]);
  let parent = page.parent_id;
  while (parent && !seen.has(parent)) {
    const p = db.prepare('SELECT * FROM doc_pages WHERE id = ?').get(parent);
    if (!p) break;
    out.push(p); seen.add(p.id);
    parent = p.parent_id;
  }
  return out;
}

export function canView(user, page) {
  if (!canViewSpace(user, spaceRow(page.space_id))) return false;
  if (page.status === 'draft' && page.created_by !== user?.id) return false;
  if (isAdmin(user)) return true;
  for (const p of [page, ...ancestorsOf(page)]) {
    const who = restrictedTo(p.id, 'view');
    if (who.length && !who.includes(user?.id)) return false;
  }
  return true;
}

export function canEdit(user, page) {
  if (!canView(user, page)) return false;
  if (!canEditSpace(user, spaceRow(page.space_id))) return false;
  if (isAdmin(user)) return true;
  const who = restrictedTo(page.id, 'edit');
  return !who.length || who.includes(user?.id);
}

export function getPageRow(id) {
  const p = /^\d+$/.test(String(id)) ? db.prepare('SELECT * FROM doc_pages WHERE id = ?').get(Number(id)) : null;
  if (!p) throw new HttpError(404, 'Page not found.');
  return p;
}

/** The page, if `user` may see it (404 otherwise, so restricted pages don't show they exist). */
export function viewablePage(id, user) {
  const p = getPageRow(id);
  if (!canView(user, p)) throw new HttpError(404, 'Page not found.');
  return p;
}
export function editablePage(id, user) {
  const p = viewablePage(id, user);
  if (!canEdit(user, p)) throw new HttpError(403, 'This page is restricted: you can view it but not edit it.');
  return p;
}

// ---------------- pages ----------------
export function serializePage(p, user, { body = false } = {}) {
  const space = db.prepare('SELECT key, name FROM doc_spaces WHERE id = ?').get(p.space_id);
  const likes = db.prepare('SELECT user_id FROM doc_likes WHERE page_id = ? ORDER BY created_at').all(p.id).map((r) => r.user_id);
  const views = restrictedTo(p.id, 'view');
  const edits = restrictedTo(p.id, 'edit');
  const inherited = ancestorsOf(p).some((a) => restrictedTo(a.id, 'view').length);
  return {
    id: String(p.id), type: p.kind ?? 'page', spaceId: String(p.space_id), spaceKey: space?.key, spaceName: space?.name,
    parentId: p.parent_id ? String(p.parent_id) : null,
    title: p.title, status: p.status, version: p.version, emoji: p.emoji, fullWidth: !!p.full_width,
    createdBy: userOf(p.created_by), created: p.created_at, updatedBy: userOf(p.updated_by), updated: p.updated_at,
    ...(p.status === 'trashed' ? { trashed: p.trashed_at } : {}),
    ...(body ? { body: p.body, liveEditors: liveEditors(p.id).filter((u) => u.id !== user?.id).map(serializeUser) } : { excerpt: excerpt(p.body, 200) }),
    labels: db.prepare('SELECT label FROM doc_labels WHERE page_id = ? ORDER BY label').all(p.id).map((r) => r.label),
    likes: { count: likes.length, mine: likes.includes(user?.id), people: likes.slice(0, 10).map(userOf) },
    starred: !!db.prepare('SELECT 1 FROM doc_stars WHERE page_id = ? AND user_id = ?').get(p.id, user?.id ?? -1),
    watching: !!db.prepare('SELECT 1 FROM doc_page_watchers WHERE page_id = ? AND user_id = ?').get(p.id, user?.id ?? -1),
    restrictions: { view: views.map(String), edit: edits.map(String), inherited },
    canEdit: canEdit(user, p),
    ancestors: ancestorsOf(p).reverse().map((a) => ({ id: String(a.id), title: a.title, emoji: a.emoji })),
    childCount: db.prepare("SELECT COUNT(*) n FROM doc_pages WHERE parent_id = ? AND status = 'current'").get(p.id).n,
    commentCount: db.prepare('SELECT COUNT(*) n FROM doc_comments WHERE page_id = ?').get(p.id).n,
    views: db.prepare('SELECT COALESCE(SUM(count),0) n FROM doc_views WHERE page_id = ?').get(p.id).n,
    url: `/wiki/spaces/${space?.key}/${p.kind === 'blogpost' ? 'blog' : 'pages'}/${p.id}`,
  };
}

/** The space's pages as a flat list (the client builds the tree): what `user` may see, plus their own drafts. */
export function pageTree(spaceKey, user) {
  const s = viewableSpace(spaceKey, user);
  const rows = db.prepare("SELECT id, parent_id, title, emoji, status, position, created_by, updated_at FROM doc_pages WHERE space_id = ? AND status != 'trashed' AND kind = 'page' ORDER BY position, id").all(s.id);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const restricted = new Set(db.prepare("SELECT DISTINCT r.page_id FROM doc_restrictions r JOIN doc_pages p ON p.id = r.page_id WHERE p.space_id = ? AND r.kind = 'view'").all(s.id).map((r) => r.page_id));
  const memo = new Map();
  const visible = (r) => {
    if (memo.has(r.id)) return memo.get(r.id);
    memo.set(r.id, false); // cycles
    let ok = !(r.status === 'draft' && r.created_by !== user.id);
    if (ok && !isAdmin(user) && restricted.has(r.id)) ok = restrictedTo(r.id, 'view').includes(user.id);
    if (ok && r.parent_id && byId.has(r.parent_id)) ok = visible(byId.get(r.parent_id));
    memo.set(r.id, ok);
    return ok;
  };
  return rows.filter(visible).map((r) => ({
    id: String(r.id), parentId: r.parent_id && byId.has(r.parent_id) ? String(r.parent_id) : null,
    title: r.title, emoji: r.emoji, status: r.status, position: r.position, updated: r.updated_at,
    restricted: restricted.has(r.id),
  }));
}

/** Whether a space already has a page with this title (blog posts may share titles, as in Confluence). */
function titleTaken(spaceId, title, exceptId, kind = 'page') {
  if (kind === 'blogpost') return false;
  return !!db.prepare("SELECT 1 FROM doc_pages WHERE space_id = ? AND status = 'current' AND kind = 'page' AND title = ? COLLATE NOCASE AND id != ?").get(spaceId, title, exceptId ?? -1);
}
const cleanTitle = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 255);

function nextPosition(spaceId, parentId) {
  const r = db.prepare(`SELECT MAX(position) m FROM doc_pages WHERE space_id = ? AND ${parentId ? 'parent_id = ?' : 'parent_id IS NULL'}`).get(...(parentId ? [spaceId, parentId] : [spaceId]));
  return (r.m ?? 0) + 1;
}

function reindex(p) {
  db.prepare('DELETE FROM doc_search WHERE rowid = ?').run(p.id);
  if (p.status === 'current') db.prepare('INSERT INTO doc_search (rowid, title, text) VALUES (?, ?, ?)').run(p.id, p.title, plainText(p.body));
}

/** Records the issues a page mentions (only real ones). */
function syncIssues(p) {
  db.prepare("DELETE FROM doc_page_issues WHERE page_id = ? AND kind = 'mention'").run(p.id);
  if (p.status !== 'current') return;
  const find = db.prepare('SELECT id FROM issues WHERE key = ?');
  const ins = db.prepare("INSERT OR IGNORE INTO doc_page_issues (page_id, issue_id, kind) VALUES (?, ?, 'mention')");
  for (const key of issueKeysIn(p.body)) { const i = find.get(key); if (i) ins.run(p.id, i.id); }
}

/**
 * New page. `status: 'draft'` keeps it to its author until published. `body` is Trackr page HTML;
 * the Confluence API turns storage format into it first. `templateId` fills an empty title and body.
 */
export function createPage({ spaceId, spaceKey, parentId, title, body, status = 'current', emoji = '', templateId, position, kind = 'page' }, user, { quiet = false } = {}) {
  if (!['page', 'blogpost'].includes(kind)) throw new HttpError(400, 'A new page is a page or a blogpost.');
  if (kind === 'blogpost') parentId = null; // blog posts live outside the page tree
  const space = user ? editableSpace(spaceId ?? spaceKey, user) : getSpace(spaceId ?? spaceKey);
  let parent = null;
  if (parentId) {
    parent = viewablePage(parentId, user);
    if (parent.space_id !== space.id) throw new HttpError(400, 'The parent page is in another space.');
    if (parent.status === 'trashed') throw new HttpError(400, 'The parent page is in the trash.');
  }
  if (templateId) {
    const t = templateFor(templateId, space);
    if (body == null || body === '') body = t.body;
    if (!title) title = t.title;
  }
  if (!['current', 'draft'].includes(status)) throw new HttpError(400, 'A new page is current or a draft.');
  title = cleanTitle(title);
  if (status === 'current') {
    if (!title) throw new HttpError(400, 'Give the page a title.', { title: 'Required' });
    if (titleTaken(space.id, title, null, kind)) throw new HttpError(400, `A page with this title already exists: a page already exists with the same TITLE in this space (${title}).`, { title: 'Taken' });
  }
  return tx(() => {
    const ts = now();
    const id = Number(db.prepare(`INSERT INTO doc_pages (space_id, parent_id, position, title, body, status, version, emoji, created_by, updated_by, created_at, updated_at, kind)
      VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?)`).run(space.id, parent?.id ?? null, position ?? nextPosition(space.id, parent?.id), title, '', status, String(emoji).slice(0, 8), user.id, user.id, ts, ts, kind).lastInsertRowid);
    // the body is cleaned once the page has an id (attachment images point at it)
    const clean = sanitizeBody(typeof body === 'function' ? body(id) : (body ?? ''));
    db.prepare('UPDATE doc_pages SET body = ? WHERE id = ?').run(clean, id);
    const p = getPageRow(id);
    if (status === 'current') publishedNow(p, user, { message: '', minor: false, previousBody: '', created: true, quiet });
    db.prepare('INSERT OR IGNORE INTO doc_page_watchers (page_id, user_id) VALUES (?, ?)').run(id, user.id);
    return serializePage(p, user, { body: true });
  });
}

function publishedNow(p, user, { message, minor, previousBody, created = false, quiet = false }) {
  db.prepare('INSERT OR REPLACE INTO doc_page_versions (page_id, version, title, body, author_id, message, minor, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(p.id, p.version, p.title, p.body, user.id, String(message ?? '').slice(0, 500), minor ? 1 : 0, p.updated_at);
  reindex(p);
  syncIssues(p);
  db.prepare('UPDATE doc_spaces SET updated_at = ? WHERE id = ?').run(p.updated_at, p.space_id);
  if (quiet) return;
  // new mentions are told; watchers hear about anything but minor edits
  const before = new Set(mentionsIn(previousBody));
  const mentioned = mentionsIn(p.body).filter((id) => !before.has(id)).map(Number);
  const post = p.kind === 'blogpost';
  // a new blog post also reaches the people who follow the space's blog (and not every page change)
  const followers = post && created ? db.prepare('SELECT user_id FROM doc_blog_follows WHERE space_id = ?').all(p.space_id).map((r) => r.user_id) : [];
  notifyPage(p, user, { headline: post ? (created ? 'published a blog post' : 'updated a blog post') : created ? 'created a page' : 'updated a page', mentioned, watchers: !minor, message, also: followers });
}

export function updatePage(id, patch, user) {
  const p = editablePage(id, user);
  if (p.status === 'trashed') throw new HttpError(400, 'Restore the page from the trash before editing it.');
  // Confluence's rule: the new version is the current one plus one. Trackr's editor sends the version it started from.
  if (patch.version != null && Number(patch.version) !== p.version + 1 && !(p.status === 'draft' && Number(patch.version) === 1)) {
    throw new HttpError(409, `Version must be incremented when updating a page. Current Version is: ${p.version}`);
  }
  if (patch.baseVersion != null && Number(patch.baseVersion) !== p.version && !patch.force) {
    const e = new HttpError(409, `${userOf(p.updated_by)?.displayName ?? 'Someone'} published a newer version while you were editing.`);
    e.errors = { conflict: 'true', version: String(p.version), updatedBy: userOf(p.updated_by)?.displayName ?? '' };
    throw e;
  }
  const status = patch.status ?? (p.status === 'draft' && patch.publish ? 'current' : p.status);
  if (!['current', 'draft'].includes(status)) throw new HttpError(400, 'Status must be current or draft.');
  if (p.status === 'current' && status === 'draft') throw new HttpError(400, 'A published page can\'t go back to being a draft.');
  const title = patch.title !== undefined ? cleanTitle(patch.title) : p.title;
  const body = patch.body !== undefined ? sanitizeBody(patch.body) : p.body;
  if (status === 'current') {
    if (!title) throw new HttpError(400, 'Give the page a title.', { title: 'Required' });
    if (titleTaken(p.space_id, title, p.id, p.kind)) throw new HttpError(400, `A page with this title already exists: a page already exists with the same TITLE in this space (${title}).`, { title: 'Taken' });
  }
  const result = tx(() => {
    const ts = now();
    const publishing = p.status === 'draft' && status === 'current';
    const contentChanged = title !== p.title || body !== p.body;
    const version = p.status === 'draft' ? 1 : (contentChanged ? p.version + 1 : p.version);
    db.prepare(`UPDATE doc_pages SET title = ?, body = ?, status = ?, version = ?, updated_by = ?, updated_at = ?,
      emoji = COALESCE(?, emoji), full_width = COALESCE(?, full_width), created_at = CASE WHEN ? THEN ? ELSE created_at END WHERE id = ?`)
      .run(title, body, status, version, user.id, ts, patch.emoji != null ? String(patch.emoji).slice(0, 8) : null,
        patch.fullWidth != null ? (patch.fullWidth ? 1 : 0) : null, publishing ? 1 : 0, ts, p.id);
    const fresh = getPageRow(p.id);
    if (status === 'current' && (publishing || contentChanged)) {
      publishedNow(fresh, user, { message: patch.message, minor: !!patch.minorEdit && !publishing, previousBody: publishing ? '' : p.body, created: publishing });
    } else if (status === 'current') reindex(fresh);
    if (status === 'current') db.prepare('DELETE FROM doc_drafts WHERE page_id = ? AND user_id = ?').run(p.id, user.id);
    return serializePage(fresh, user, { body: true });
  });
  // the live editing session follows: published from it, or changed some other way (API, restore, a ticked task)
  if (contentChangedOrPublished(p, result)) bus.emit('doc_page_changed', { pageId: p.id, version: result.version, fromEditor: !!patch.fromEditor, by: user.display_name });
  return result;
}
const contentChangedOrPublished = (before, after) => after.version !== before.version || before.status !== after.status || before.body !== after.body;
/** Who is in a page's live editing session right now (docsCollab.js fills this in when the server runs). */
let liveEditors = () => [];
export const setLiveEditors = (fn) => { liveEditors = fn; };

/** Unpublished edits, saved while typing. */
export function saveDraft(id, { title, body, baseVersion }, user) {
  const p = editablePage(id, user);
  if (p.status === 'draft') return updatePage(id, { title, body, status: 'draft', fromEditor: true }, user);
  db.prepare('INSERT OR REPLACE INTO doc_drafts (page_id, user_id, title, body, base_version, updated_at) VALUES (?,?,?,?,?,?)')
    .run(p.id, user.id, cleanTitle(title ?? p.title), sanitizeBody(body ?? p.body), Number(baseVersion ?? p.version), now());
  return getDraft(id, user);
}
export function getDraft(id, user) {
  const p = viewablePage(id, user);
  const d = db.prepare('SELECT * FROM doc_drafts WHERE page_id = ? AND user_id = ?').get(p.id, user.id);
  return d ? { title: d.title, body: d.body, baseVersion: d.base_version, updated: d.updated_at } : null;
}
export function discardDraft(id, user) {
  const p = viewablePage(id, user);
  db.prepare('DELETE FROM doc_drafts WHERE page_id = ? AND user_id = ?').run(p.id, user.id);
}

function descendants(pageId) {
  const out = [];
  const walk = (id) => {
    for (const c of db.prepare('SELECT * FROM doc_pages WHERE parent_id = ?').all(id)) {
      if (out.some((o) => o.id === c.id)) continue;
      out.push(c); walk(c.id);
    }
  };
  walk(pageId);
  return out;
}

/** Moves a page (with its children) under another page or to the top of a space, before or after a sibling. */
export function movePage(id, { parentId = null, spaceKey, beforeId, afterId }, user) {
  const p = editablePage(id, user);
  const space = spaceKey ? editableSpace(spaceKey, user) : getSpace(p.space_id);
  let parent = null;
  if (parentId) {
    parent = viewablePage(parentId, user);
    if (parent.id === p.id || descendants(p.id).some((d) => d.id === parent.id)) throw new HttpError(400, 'A page can\'t move under itself or one of its children.');
    if (parent.space_id !== space.id) throw new HttpError(400, 'The new parent is in another space.');
  }
  if (p.kind === 'blogpost' && parentId) throw new HttpError(400, 'Blog posts are not part of the page tree: they move between spaces, not under pages.');
  if (space.id !== p.space_id && p.status === 'current' && titleTaken(space.id, p.title, null, p.kind)) {
    throw new HttpError(400, `${space.name} already has a page called "${p.title}".`);
  }
  const siblings = db.prepare(`SELECT id, position FROM doc_pages WHERE space_id = ? AND ${parent ? 'parent_id = ?' : 'parent_id IS NULL'} AND id != ? AND status != 'trashed' ORDER BY position, id`)
    .all(...(parent ? [space.id, parent.id, p.id] : [space.id, p.id]));
  let position;
  const at = (rid) => siblings.findIndex((s) => String(s.id) === String(rid));
  if (beforeId && at(beforeId) >= 0) {
    const i = at(beforeId);
    position = i === 0 ? siblings[0].position - 1 : (siblings[i - 1].position + siblings[i].position) / 2;
  } else if (afterId && at(afterId) >= 0) {
    const i = at(afterId);
    position = i === siblings.length - 1 ? siblings[i].position + 1 : (siblings[i].position + siblings[i + 1].position) / 2;
  } else position = (siblings.at(-1)?.position ?? 0) + 1;
  tx(() => {
    db.prepare('UPDATE doc_pages SET parent_id = ?, space_id = ?, position = ? WHERE id = ?').run(parent?.id ?? null, space.id, position, p.id);
    if (space.id !== p.space_id) for (const d of descendants(p.id)) db.prepare('UPDATE doc_pages SET space_id = ? WHERE id = ?').run(space.id, d.id);
  });
  return serializePage(getPageRow(p.id), user);
}

/** A copy of a page (optionally with its children), titled "Copy of …" unless given a title. */
export function copyPage(id, { title, parentId, spaceKey, includeChildren = false, includeAttachments = true, includeLabels = true }, user) {
  const src = viewablePage(id, user);
  const space = spaceKey ? editableSpace(spaceKey, user) : editableSpace(src.space_id, user);
  const free = (t) => { let name = t; let n = 2; while (titleTaken(space.id, name)) name = `${t} (${n++})`; return name; };
  const copyOne = (from, parent, newTitle) => {
    const page = createPage({ spaceId: space.id, parentId: parent, title: free(newTitle ?? `Copy of ${from.title}`), body: '', emoji: from.emoji, kind: from.kind ?? 'page' }, user, { quiet: true });
    const pid = Number(page.id);
    // images point at the copy's own files
    const body = from.body.replaceAll(`/rest/docs/1.0/pages/${from.id}/files/`, `/rest/docs/1.0/pages/${pid}/files/`);
    db.prepare('UPDATE doc_pages SET body = ? WHERE id = ?').run(body, pid);
    db.prepare('UPDATE doc_page_versions SET body = ? WHERE page_id = ? AND version = 1').run(body, pid);
    reindex(getPageRow(pid)); syncIssues(getPageRow(pid));
    if (includeLabels) for (const l of db.prepare('SELECT label FROM doc_labels WHERE page_id = ?').all(from.id)) db.prepare('INSERT OR IGNORE INTO doc_labels VALUES (?, ?)').run(pid, l.label);
    if (includeAttachments) {
      for (const a of db.prepare('SELECT * FROM doc_attachments WHERE page_id = ?').all(from.id)) {
        const name = `${a.storage}-c${pid}`;
        try { fs.copyFileSync(path.join(ATTACHMENTS_DIR, path.basename(a.storage)), path.join(ATTACHMENTS_DIR, name)); } catch { continue; }
        db.prepare('INSERT INTO doc_attachments (page_id, author_id, filename, mime_type, size, storage, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(pid, user.id, a.filename, a.mime_type, a.size, name, now(), now());
      }
    }
    if (includeChildren) {
      for (const c of db.prepare("SELECT * FROM doc_pages WHERE parent_id = ? AND status = 'current' ORDER BY position").all(from.id)) {
        if (canView(user, c)) copyOne(c, pid, c.title);
      }
    }
    return pid;
  };
  const newId = tx(() => copyOne(src, parentId !== undefined ? parentId : src.parent_id, title));
  return serializePage(getPageRow(newId), user, { body: true });
}

/** To the trash, with its children (restoring brings them back together). */
export function trashPage(id, user) {
  const p = editablePage(id, user);
  const space = getSpace(p.space_id);
  if (space.home_page_id === p.id) throw new HttpError(400, 'This is the space\'s home page. Choose another home page in the space settings first.');
  if (p.status === 'draft') { purgePage(id, user, { force: true }); return; }
  tx(() => {
    const ts = now();
    for (const x of [p, ...descendants(p.id).filter((d) => d.status === 'current')]) {
      db.prepare("UPDATE doc_pages SET status = 'trashed', trashed_at = ? WHERE id = ?").run(ts, x.id);
      db.prepare('DELETE FROM doc_search WHERE rowid = ?').run(x.id);
    }
  });
}

export function restorePage(id, user) {
  const p = getPageRow(id);
  if (p.status !== 'trashed') throw new HttpError(400, 'The page isn\'t in the trash.');
  if (!canView(user, p)) throw new HttpError(404, 'Page not found.');
  if (titleTaken(p.space_id, p.title, p.id, p.kind)) throw new HttpError(400, `Another page is already called "${p.title}". Rename it first.`);
  tx(() => {
    const parent = p.parent_id ? db.prepare('SELECT status FROM doc_pages WHERE id = ?').get(p.parent_id) : null;
    const together = [p, ...descendants(p.id).filter((d) => d.status === 'trashed' && d.trashed_at === p.trashed_at)];
    for (const x of together) {
      db.prepare("UPDATE doc_pages SET status = 'current', trashed_at = NULL WHERE id = ?").run(x.id);
      reindex(getPageRow(x.id));
    }
    if (parent?.status === 'trashed') db.prepare('UPDATE doc_pages SET parent_id = NULL WHERE id = ?').run(p.id);
  });
  return serializePage(getPageRow(p.id), user);
}

/** Deletes for good (from the trash, or a draft). */
export function purgePage(id, user, { force = false } = {}) {
  const p = getPageRow(id);
  const space = getSpace(p.space_id);
  if (!force && p.status !== 'trashed') throw new HttpError(400, 'Move the page to the trash first.');
  if (!force && !canAdminSpace(user, space) && p.created_by !== user.id) throw new HttpError(403, 'Only the page\'s creator, the space\'s creator or an administrator can delete it for good.');
  const pages = [p, ...descendants(p.id).filter((d) => d.status === 'trashed' || p.status === 'draft')];
  const files = pages.flatMap((x) => db.prepare('SELECT storage FROM doc_attachments WHERE page_id = ?').all(x.id).map((r) => r.storage));
  tx(() => {
    for (const x of pages) { db.prepare('DELETE FROM doc_search WHERE rowid = ?').run(x.id); }
    for (const x of pages.reverse()) db.prepare('DELETE FROM doc_pages WHERE id = ?').run(x.id);
  });
  removeFiles(files);
}

export function trash(spaceKey, user) {
  const s = editableSpace(spaceKey, user);
  return db.prepare("SELECT * FROM doc_pages WHERE space_id = ? AND status = 'trashed' ORDER BY trashed_at DESC").all(s.id)
    .filter((p) => canView(user, p)).map((p) => serializePage(p, user));
}

// ---------------- versions ----------------
export function pageVersions(id, user) {
  const p = viewablePage(id, user);
  return db.prepare('SELECT version, title, author_id, message, minor, created_at FROM doc_page_versions WHERE page_id = ? ORDER BY version DESC').all(p.id)
    .map((v) => ({ number: v.version, title: v.title, by: userOf(v.author_id), when: v.created_at, message: v.message, minorEdit: !!v.minor, current: v.version === p.version }));
}
export function pageVersion(id, number, user) {
  const p = viewablePage(id, user);
  const v = db.prepare('SELECT * FROM doc_page_versions WHERE page_id = ? AND version = ?').get(p.id, Number(number));
  if (!v) throw new HttpError(404, `Version ${number} not found.`);
  return { number: v.version, title: v.title, body: v.body, by: userOf(v.author_id), when: v.created_at, message: v.message, minorEdit: !!v.minor, current: v.version === p.version };
}
export function restoreVersion(id, number, user) {
  const v = pageVersion(id, number, user);
  const p = getPageRow(id);
  return updatePage(id, { title: v.title, body: v.body, baseVersion: p.version, message: `Restored version ${v.number}` }, user);
}

// ---------------- labels, likes, stars, watching, views ----------------
export const normLabel = (l) => String(l ?? '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_.-]/gu, '').slice(0, 60);

export function setLabels(id, labels, user) {
  const p = editablePage(id, user);
  const clean = [...new Set((labels ?? []).map(normLabel).filter(Boolean))].slice(0, 30);
  tx(() => {
    db.prepare('DELETE FROM doc_labels WHERE page_id = ?').run(p.id);
    for (const l of clean) db.prepare('INSERT INTO doc_labels (page_id, label) VALUES (?, ?)').run(p.id, l);
  });
  return clean;
}
export function addLabels(id, labels, user) {
  const p = editablePage(id, user);
  const have = db.prepare('SELECT label FROM doc_labels WHERE page_id = ?').all(p.id).map((r) => r.label);
  return setLabels(id, [...have, ...labels], user);
}
export function spaceLabels(spaceKey) {
  const where = spaceKey ? 'AND p.space_id = ?' : '';
  const args = spaceKey ? [getSpace(spaceKey).id] : [];
  return db.prepare(`SELECT l.label, COUNT(*) n FROM doc_labels l JOIN doc_pages p ON p.id = l.page_id WHERE p.status = 'current' ${where} GROUP BY l.label ORDER BY n DESC, l.label`).all(...args)
    .map((r) => ({ label: r.label, count: r.n }));
}

const toggle = (table, cols, on) => {
  const [a, b] = Object.keys(cols);
  if (on) db.prepare(`INSERT OR IGNORE INTO ${table} (${a}, ${b}) VALUES (?, ?)`).run(cols[a], cols[b]);
  else db.prepare(`DELETE FROM ${table} WHERE ${a} = ? AND ${b} = ?`).run(cols[a], cols[b]);
};
export const likePage = (id, on, user) => { const p = viewablePage(id, user); toggle('doc_likes', { page_id: p.id, user_id: user.id }, on); return serializePage(p, user).likes; };
export const starPage = (id, on, user) => { const p = viewablePage(id, user); toggle('doc_stars', { page_id: p.id, user_id: user.id }, on); return on; };
export const watchPage = (id, on, user) => { const p = viewablePage(id, user); toggle('doc_page_watchers', { page_id: p.id, user_id: user.id }, on); return on; };
export const watchSpace = (key, on, user) => { const s = viewableSpace(key, user); toggle('doc_space_watchers', { space_id: s.id, user_id: user.id }, on); return on; };

export function recordView(p, user) {
  const ts = now();
  db.prepare('INSERT INTO doc_views (page_id, user_id, viewed_at) VALUES (?, ?, ?) ON CONFLICT (page_id, user_id) DO UPDATE SET viewed_at = excluded.viewed_at, count = count + 1')
    .run(p.id, user.id, ts);
  db.prepare('INSERT INTO doc_view_days (page_id, user_id, day) VALUES (?, ?, ?) ON CONFLICT (page_id, day, user_id) DO UPDATE SET count = count + 1')
    .run(p.id, user.id, ts.slice(0, 10));
}

// ---------------- blog posts ----------------
db.exec(`CREATE TABLE IF NOT EXISTS doc_blog_follows (
  space_id INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (space_id, user_id)
)`);
/** Follow a space's blog: an email for each new post, without the space's page changes. */
export const followBlog = (key, on, user) => { const s = viewableSpace(key, user); toggle('doc_blog_follows', { space_id: s.id, user_id: user.id }, on); return on; };
const followsBlog = (spaceId, user) => !!db.prepare('SELECT 1 FROM doc_blog_follows WHERE space_id = ? AND user_id = ?').get(spaceId, user.id);

/**
 * The blog as RSS 2.0, for a feed reader: posts newest first, those `user` may read. Feed readers can't sign in, so
 * the address carries a personal feed token (users.feed_token holds its hash), which only ever reads.
 */
export function blogFeed(key, user) {
  const s = viewableSpace(key, user);
  const posts = db.prepare("SELECT * FROM doc_pages WHERE space_id = ? AND kind = 'blogpost' AND status = 'current' ORDER BY created_at DESC, id DESC LIMIT 50").all(s.id).filter((p) => canView(user, p));
  const x = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const base = publicUrl();
  const items = posts.map((p) => `
    <item>
      <title>${x(p.title)}</title>
      <link>${base}/wiki/spaces/${x(s.key)}/blog/${p.id}</link>
      <guid isPermaLink="false">trackr-blog-${p.id}</guid>
      <pubDate>${new Date(p.created_at).toUTCString()}</pubDate>
      <dc:creator>${x(userRow(p.created_by)?.display_name)}</dc:creator>
      <description>${x(excerpt(p.body, 500))}</description>
    </item>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${x(s.name)} blog</title>
    <link>${base}/wiki/spaces/${x(s.key)}/blog</link>
    <description>${x(s.description || `Posts in ${s.name}`)}</description>
    <lastBuildDate>${new Date(posts[0]?.created_at ?? Date.now()).toUTCString()}</lastBuildDate>${items}
  </channel>
</rss>
`;
}
/** A space's blog: published posts, newest first, that `user` may read (and their own drafts first). */
export function blogPosts(spaceKey, user, { limit = 30, start = 0 } = {}) {
  const s = viewableSpace(spaceKey, user);
  const drafts = db.prepare("SELECT * FROM doc_pages WHERE space_id = ? AND kind = 'blogpost' AND status = 'draft' AND created_by = ? ORDER BY updated_at DESC").all(s.id, user.id);
  const posts = db.prepare("SELECT * FROM doc_pages WHERE space_id = ? AND kind = 'blogpost' AND status = 'current' ORDER BY created_at DESC, id DESC").all(s.id).filter((p) => canView(user, p));
  return {
    following: followsBlog(s.id, user),
    drafts: start ? [] : drafts.map((p) => serializePage(p, user)),
    posts: posts.slice(start, start + limit).map((p) => serializePage(p, user)),
    total: posts.length,
  };
}

// ---------------- analytics ----------------
// Views have been counted per day since `docViewsSince` (kept in the settings table). Before that only each person's
// running total and last visit were kept; those earlier views are put on the day of that visit (or the day before their
// first counted one), once, so page and space analytics have a history. The answers say from when the days are exact.
export function backfillViewDays() {
  let since = db.prepare("SELECT value FROM settings WHERE key = 'docViewsSince'").get()?.value;
  if (!since) {
    since = db.prepare('SELECT MIN(day) d FROM doc_view_days').get().d ?? new Date().toISOString().slice(0, 10);
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('docViewsSince', ?)").run(since);
  }
  const rows = db.prepare(`SELECT v.page_id, v.user_id, v.count, v.viewed_at,
      (SELECT COALESCE(SUM(d.count), 0) FROM doc_view_days d WHERE d.page_id = v.page_id AND d.user_id = v.user_id) counted,
      (SELECT MIN(d.day) FROM doc_view_days d WHERE d.page_id = v.page_id AND d.user_id = v.user_id) first
    FROM doc_views v`).all().filter((r) => r.count > r.counted);
  const add = db.prepare('INSERT INTO doc_view_days (page_id, user_id, day, count) VALUES (?, ?, ?, ?) ON CONFLICT (page_id, day, user_id) DO UPDATE SET count = count + excluded.count');
  for (const r of rows) {
    const day = r.first ? new Date(Date.parse(`${r.first}T12:00:00Z`) - 864e5).toISOString().slice(0, 10) : String(r.viewed_at).slice(0, 10);
    add.run(r.page_id, r.user_id, day, r.count - r.counted);
  }
  return since;
}
const COUNTED_SINCE = backfillViewDays();
const dayList = (days) => Array.from({ length: days }, (_, i) => new Date(Date.now() - (days - 1 - i) * 864e5).toISOString().slice(0, 10));
const clampDays = (d) => Math.min(Math.max(Number(d) || 30, 1), 365);
/**
 * Who read a page and when: views and readers over the last `days`, per day, and the readers themselves for people who
 * can edit the page (as Confluence shows them to its editors). Anyone who can read the page sees the numbers.
 */
export function pageAnalytics(id, user, { days = 30 } = {}) {
  const p = viewablePage(id, user);
  days = clampDays(days);
  const since = dayList(days)[0];
  const per = new Map(db.prepare('SELECT day, SUM(count) views, COUNT(DISTINCT user_id) viewers FROM doc_view_days WHERE page_id = ? AND day >= ? GROUP BY day').all(p.id, since).map((r) => [r.day, r]));
  const totals = db.prepare('SELECT COALESCE(SUM(count),0) views, COUNT(DISTINCT user_id) viewers FROM doc_view_days WHERE page_id = ? AND day >= ?').get(p.id, since);
  const allTime = db.prepare('SELECT COALESCE(SUM(count),0) views, COUNT(*) viewers FROM doc_views WHERE page_id = ?').get(p.id);
  const out = {
    days, countedSince: COUNTED_SINCE, views: totals.views, viewers: totals.viewers, allTime: { views: allTime.views, viewers: allTime.viewers },
    daily: dayList(days).map((d) => ({ day: d, views: per.get(d)?.views ?? 0, viewers: per.get(d)?.viewers ?? 0 })),
    edits: db.prepare('SELECT COUNT(*) n FROM doc_page_versions WHERE page_id = ? AND created_at >= ?').get(p.id, since).n,
    comments: db.prepare('SELECT COUNT(*) n FROM doc_comments WHERE page_id = ? AND created_at >= ?').get(p.id, since).n,
  };
  if (canEdit(user, p)) {
    out.readers = db.prepare('SELECT user_id, count, viewed_at FROM doc_views WHERE page_id = ? ORDER BY viewed_at DESC LIMIT 100').all(p.id)
      .map((r) => ({ user: userOf(r.user_id), views: r.count, lastViewed: r.viewed_at })).filter((r) => r.user);
  }
  return out;
}
/** A space's reading over the last `days`: totals, per day, the most read pages and posts, and who wrote most. */
export function spaceAnalytics(spaceKey, user, { days = 30 } = {}) {
  const s = viewableSpace(spaceKey, user);
  days = clampDays(days);
  const since = dayList(days)[0];
  // only pages this person may read count toward what they see
  const pages = db.prepare("SELECT * FROM doc_pages WHERE space_id = ? AND status = 'current'").all(s.id).filter((p) => canView(user, p));
  const ids = pages.map((p) => p.id);
  const inIds = ids.length ? ids.join(',') : 'NULL';
  const per = new Map(db.prepare(`SELECT day, SUM(count) views, COUNT(DISTINCT user_id) viewers FROM doc_view_days WHERE page_id IN (${inIds}) AND day >= ? GROUP BY day`).all(since).map((r) => [r.day, r]));
  const totals = db.prepare(`SELECT COALESCE(SUM(count),0) views, COUNT(DISTINCT user_id) viewers FROM doc_view_days WHERE page_id IN (${inIds}) AND day >= ?`).get(since);
  const top = db.prepare(`SELECT page_id, SUM(count) views, COUNT(DISTINCT user_id) viewers FROM doc_view_days WHERE page_id IN (${inIds}) AND day >= ? GROUP BY page_id ORDER BY views DESC LIMIT 10`).all(since);
  const byId = new Map(pages.map((p) => [p.id, p]));
  return {
    days, countedSince: COUNTED_SINCE, views: totals.views, viewers: totals.viewers,
    daily: dayList(days).map((d) => ({ day: d, views: per.get(d)?.views ?? 0, viewers: per.get(d)?.viewers ?? 0 })),
    topPages: top.map((t) => ({ page: { id: String(t.page_id), title: byId.get(t.page_id).title, type: byId.get(t.page_id).kind, emoji: byId.get(t.page_id).emoji }, views: t.views, viewers: t.viewers })),
    contributors: db.prepare(`SELECT author_id, COUNT(*) n FROM doc_page_versions WHERE page_id IN (${inIds}) AND created_at >= ? GROUP BY author_id ORDER BY n DESC LIMIT 10`).all(since)
      .map((r) => ({ user: userOf(r.author_id), edits: r.n })).filter((r) => r.user),
    created: { pages: pages.filter((p) => p.kind === 'page' && p.created_at >= since).length, posts: pages.filter((p) => p.kind === 'blogpost' && p.created_at >= since).length },
  };
}

/** Page restrictions: lists of account ids who may view / edit. Empty lists lift them. The person setting them always keeps access. */
export function setRestrictions(id, { view = [], edit = [] }, user) {
  const p = editablePage(id, user);
  const ids = (list) => [...new Set(list.map(Number).filter((n) => userRow(n)))];
  const v = ids(view);
  const e = ids(edit);
  if (v.length && !v.includes(user.id)) v.push(user.id);
  if (e.length && !e.includes(user.id)) e.push(user.id);
  tx(() => {
    db.prepare('DELETE FROM doc_restrictions WHERE page_id = ?').run(p.id);
    for (const u of v) db.prepare("INSERT INTO doc_restrictions VALUES (?, 'view', ?)").run(p.id, u);
    for (const u of e) db.prepare("INSERT INTO doc_restrictions VALUES (?, 'edit', ?)").run(p.id, u);
  });
  return serializePage(getPageRow(p.id), user).restrictions;
}

// ---------------- lists ----------------
const visibleList = (rows, user, limit = 20) => rows.filter((p) => canView(user, p)).slice(0, limit).map((p) => serializePage(p, user));

export function overview(user) {
  return {
    recent: visibleList(db.prepare("SELECT p.* FROM doc_views v JOIN doc_pages p ON p.id = v.page_id WHERE v.user_id = ? AND p.status = 'current' ORDER BY v.viewed_at DESC LIMIT 60").all(user.id), user, 12),
    updated: visibleList(db.prepare("SELECT * FROM doc_pages WHERE status = 'current' ORDER BY updated_at DESC LIMIT 80").all(), user, 15),
    starred: visibleList(db.prepare("SELECT p.* FROM doc_stars s JOIN doc_pages p ON p.id = s.page_id WHERE s.user_id = ? AND p.status = 'current' ORDER BY s.created_at DESC").all(user.id), user, 50),
    drafts: [
      ...db.prepare("SELECT * FROM doc_pages WHERE status = 'draft' AND created_by = ? ORDER BY updated_at DESC").all(user.id).map((p) => ({ ...serializePage(p, user), unpublished: true })),
      ...db.prepare("SELECT p.*, d.updated_at AS draft_at FROM doc_drafts d JOIN doc_pages p ON p.id = d.page_id WHERE d.user_id = ? AND p.status = 'current' ORDER BY d.updated_at DESC").all(user.id)
        .filter((p) => canView(user, p)).map((p) => ({ ...serializePage(p, user), draftUpdated: p.draft_at })),
    ],
    spaces: listSpaces(user),
  };
}

export function childrenOf(id, user) {
  const p = viewablePage(id, user);
  return visibleList(db.prepare("SELECT * FROM doc_pages WHERE parent_id = ? AND status = 'current' ORDER BY position, id").all(p.id), user, 500);
}

// ---------------- search ----------------
/** Words for FTS5: each typed word as a prefix match, quotes kept as phrases. */
export function ftsQuery(q) {
  const parts = [];
  for (const m of String(q ?? '').matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = (m[1] ?? m[2]).replace(/["*^:(){}[\]]/g, ' ').trim();
    if (!t) continue;
    parts.push(m[1] ? `"${t}"` : t.split(/\s+/).map((w) => `"${w}"*`).join(' '));
  }
  return parts.join(' ');
}

/**
 * Pages matching `q` (title and text, best first), optionally in a space, with a label, or by an author.
 * Each result has an excerpt with the matches between \u0002 and \u0003.
 */
export function searchPages({ q = '', spaceKey, label, author, limit = 25, start = 0, order }, user) {
  const where = ["p.status = 'current'"];
  const args = [];
  let join = '';
  let select = 'p.*, NULL AS snip, 0 AS rank';
  const fts = ftsQuery(q);
  if (fts) {
    join = 'JOIN doc_search ON doc_search.rowid = p.id';
    where.push('doc_search MATCH ?');
    args.push(fts);
    select = "p.*, snippet(doc_search, 1, char(2), char(3), '…', 24) AS snip, bm25(doc_search, 4.0, 1.0) AS rank";
  }
  if (spaceKey) { where.push('p.space_id = ?'); args.push(getSpace(spaceKey).id); }
  if (label) { where.push('EXISTS (SELECT 1 FROM doc_labels l WHERE l.page_id = p.id AND l.label = ?)'); args.push(normLabel(label)); }
  if (author) { where.push('(p.created_by = ? OR p.updated_by = ?)'); args.push(Number(author), Number(author)); }
  const orderBy = order === 'updated' || !fts ? 'p.updated_at DESC' : order === 'title' ? 'p.title COLLATE NOCASE' : 'rank';
  const rows = db.prepare(`SELECT ${select} FROM doc_pages p ${join} WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT 500`).all(...args)
    .filter((p) => canView(user, p));
  return {
    total: rows.length,
    results: rows.slice(Number(start), Number(start) + Number(limit)).map((p) => ({ ...serializePage(p, user), excerpt: p.snip ?? excerpt(p.body, 200) })),
  };
}

// ---------------- comments ----------------
export function serializeComment(c) {
  return {
    id: String(c.id), pageId: String(c.page_id), parentId: c.parent_id ? String(c.parent_id) : null,
    author: userOf(c.author_id), body: c.body, created: c.created_at, updated: c.updated_at,
    ...(c.quote != null ? { inline: { quote: c.quote, index: c.quote_index, resolved: !!c.resolved, resolvedBy: userOf(c.resolved_by) } } : {}),
  };
}
export function pageComments(id, user) {
  const p = viewablePage(id, user);
  return db.prepare('SELECT * FROM doc_comments WHERE page_id = ? ORDER BY created_at, id').all(p.id).map(serializeComment);
}
export function addPageComment(id, { body, parentId, quote, quoteIndex = 0 }, user) {
  const p = viewablePage(id, user);
  if (p.status !== 'current') throw new HttpError(400, 'Comments go on published pages.');
  const text = String(body ?? '').trim();
  if (!text) throw new HttpError(400, 'Write a comment first.');
  let parent = null;
  if (parentId) {
    parent = db.prepare('SELECT * FROM doc_comments WHERE id = ? AND page_id = ?').get(Number(parentId), p.id);
    if (!parent) throw new HttpError(400, 'The comment you\'re replying to is gone.');
    if (parent.parent_id) parent = db.prepare('SELECT * FROM doc_comments WHERE id = ?').get(parent.parent_id); // one level of replies
  }
  const ts = now();
  const cid = Number(db.prepare('INSERT INTO doc_comments (page_id, parent_id, author_id, body, quote, quote_index, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(p.id, parent?.id ?? null, user.id, text.slice(0, 20000), parent ? null : (quote ? String(quote).slice(0, 1000) : null), Number(quoteIndex) || 0, ts, ts).lastInsertRowid);
  // a reply reopens a resolved inline thread
  if (parent?.resolved) db.prepare('UPDATE doc_comments SET resolved = 0, resolved_by = NULL WHERE id = ?').run(parent.id);
  db.prepare('INSERT OR IGNORE INTO doc_page_watchers (page_id, user_id) VALUES (?, ?)').run(p.id, user.id);
  const c = db.prepare('SELECT * FROM doc_comments WHERE id = ?').get(cid);
  const mentioned = [...text.matchAll(/@([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g)].map((m) => db.prepare('SELECT id FROM users WHERE email = ?').get(m[1])?.id).filter(Boolean);
  notifyPage(p, user, { headline: quote ? 'commented on some text in' : 'commented on', body: text, quote, mentioned: [...mentioned, ...(parent ? [parent.author_id] : [])], watchers: true });
  return serializeComment(c);
}
const ownComment = (cid, user) => {
  const c = db.prepare('SELECT * FROM doc_comments WHERE id = ?').get(Number(cid));
  if (!c) throw new HttpError(404, 'Comment not found.');
  viewablePage(c.page_id, user);
  return c;
};
export function editPageComment(cid, body, user) {
  const c = ownComment(cid, user);
  if (c.author_id !== user.id) throw new HttpError(403, 'Only its author can edit a comment.');
  const text = String(body ?? '').trim();
  if (!text) throw new HttpError(400, 'A comment can\'t be empty.');
  db.prepare('UPDATE doc_comments SET body = ?, updated_at = ? WHERE id = ?').run(text.slice(0, 20000), now(), c.id);
  return serializeComment(db.prepare('SELECT * FROM doc_comments WHERE id = ?').get(c.id));
}
export function deletePageComment(cid, user) {
  const c = ownComment(cid, user);
  if (c.author_id !== user.id && !isAdmin(user)) throw new HttpError(403, 'Only its author or an administrator can delete a comment.');
  db.prepare('DELETE FROM doc_comments WHERE id = ?').run(c.id);
}
export function resolvePageComment(cid, resolved, user) {
  const c = ownComment(cid, user);
  if (c.quote == null) throw new HttpError(400, 'Only comments on text can be resolved.');
  db.prepare('UPDATE doc_comments SET resolved = ?, resolved_by = ? WHERE id = ?').run(resolved ? 1 : 0, resolved ? user.id : null, c.id);
  return serializeComment(db.prepare('SELECT * FROM doc_comments WHERE id = ?').get(c.id));
}

// ---------------- attachments ----------------
export function serializeDocAttachment(a) {
  return {
    id: String(a.id), pageId: String(a.page_id), title: a.filename, filename: a.filename, mediaType: a.mime_type, fileSize: a.size,
    version: a.version, comment: a.comment, created: a.created_at, updated: a.updated_at, author: userOf(a.author_id),
    url: fileUrl(a.page_id, a.filename), download: `${fileUrl(a.page_id, a.filename)}?download`,
  };
}
export function pageAttachments(id, user) {
  const p = viewablePage(id, user);
  return db.prepare('SELECT * FROM doc_attachments WHERE page_id = ? ORDER BY filename COLLATE NOCASE').all(p.id).map(serializeDocAttachment);
}
/** Saves uploaded files (multer files) on a page; a file with a name the page already has becomes its next version. */
export function addAttachments(id, files, user, { comment = '' } = {}) {
  const p = editablePage(id, user);
  const old = [];
  const out = tx(() => files.map((f) => {
    const filename = Buffer.from(f.originalname, 'latin1').toString('utf8').replace(/[\\/\0]/g, '_').slice(0, 255) || 'file';
    const ts = now();
    const had = db.prepare('SELECT * FROM doc_attachments WHERE page_id = ? AND filename = ?').get(p.id, filename);
    if (had) {
      old.push(had.storage);
      db.prepare('UPDATE doc_attachments SET storage = ?, size = ?, mime_type = ?, version = version + 1, author_id = ?, comment = ?, updated_at = ? WHERE id = ?')
        .run(f.filename, f.size, f.mimetype || 'application/octet-stream', user.id, String(comment).slice(0, 500), ts, had.id);
      return serializeDocAttachment(db.prepare('SELECT * FROM doc_attachments WHERE id = ?').get(had.id));
    }
    const aid = db.prepare('INSERT INTO doc_attachments (page_id, author_id, filename, mime_type, size, storage, comment, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(p.id, user.id, filename, f.mimetype || 'application/octet-stream', f.size, f.filename, String(comment).slice(0, 500), ts, ts).lastInsertRowid;
    return serializeDocAttachment(db.prepare('SELECT * FROM doc_attachments WHERE id = ?').get(aid));
  }));
  removeFiles(old);
  return out;
}
export function attachmentByName(pageId, filename, user) {
  const p = viewablePage(pageId, user);
  const a = db.prepare('SELECT * FROM doc_attachments WHERE page_id = ? AND filename = ?').get(p.id, filename);
  if (!a) throw new HttpError(404, 'File not found.');
  return a;
}
export function attachmentById(aid, user) {
  const a = db.prepare('SELECT * FROM doc_attachments WHERE id = ?').get(Number(aid));
  if (!a) throw new HttpError(404, 'Attachment not found.');
  viewablePage(a.page_id, user);
  return a;
}
export function deleteAttachment(aid, user) {
  const a = attachmentById(aid, user);
  editablePage(a.page_id, user);
  db.prepare('DELETE FROM doc_attachments WHERE id = ?').run(a.id);
  removeFiles([a.storage]);
}
function removeFiles(names) {
  for (const n of names) fs.rm(path.join(ATTACHMENTS_DIR, path.basename(n)), { force: true }, () => {});
}

// ---------------- Trackr issues ----------------
/** Pages that talk about an issue: it's mentioned in them, was created from them, or was linked to them. */
export function pagesForIssue(keyOrId, user) {
  const issue = getIssueRow(keyOrId);
  if (!canBrowseIssueId(user, issue.id)) throw new HttpError(404, `Issue does not exist: ${keyOrId}`);
  const rows = db.prepare("SELECT p.*, group_concat(pi.kind) AS kinds FROM doc_page_issues pi JOIN doc_pages p ON p.id = pi.page_id WHERE pi.issue_id = ? AND p.status = 'current' GROUP BY p.id ORDER BY p.updated_at DESC").all(issue.id);
  return rows.filter((p) => canView(user, p)).map((p) => ({ ...serializePage(p, user), relation: p.kinds.split(',') }));
}
export function linkIssue(pageId, issueKey, kind, user) {
  // linking changes the page, so it's for editors; anyone who reads it may file an issue from it
  const p = kind === 'created' ? viewablePage(pageId, user) : editablePage(pageId, user);
  const issue = getIssueRow(issueKey);
  if (!canBrowseIssueId(user, issue.id)) throw new HttpError(404, `Issue does not exist: ${issueKey}`);
  if (!['created', 'link'].includes(kind)) throw new HttpError(400, 'Kind is created or link.');
  db.prepare('INSERT OR IGNORE INTO doc_page_issues (page_id, issue_id, kind) VALUES (?, ?, ?)').run(p.id, issue.id, kind);
}
export function unlinkIssue(pageId, issueKey, user) {
  const p = editablePage(pageId, user);
  const issue = getIssueRow(issueKey);
  db.prepare("DELETE FROM doc_page_issues WHERE page_id = ? AND issue_id = ? AND kind != 'mention'").run(p.id, issue.id);
}
export function issuesOfPage(id, user) {
  const p = viewablePage(id, user);
  return db.prepare("SELECT i.id, i.key, i.summary, group_concat(pi.kind) kinds FROM doc_page_issues pi JOIN issues i ON i.id = pi.issue_id WHERE pi.page_id = ? GROUP BY i.id ORDER BY i.key").all(p.id)
    .filter((r) => canBrowseIssueId(user, r.id)) // issues in projects this reader can't see stay hidden
    .map((r) => ({ key: r.key, summary: r.summary, relation: r.kinds.split(',') }));
}

// ---------------- templates ----------------
export function templates(spaceKey, user = null) {
  const space = spaceKey ? (user ? viewableSpace(spaceKey, user) : getSpace(spaceKey)) : null;
  const projectKey = space?.project_id ? db.prepare('SELECT key FROM projects WHERE id = ?').get(space.project_id)?.key : undefined;
  const builtin = BUILTIN_TEMPLATES.map((t) => ({
    id: t.id, name: t.name, icon: t.icon, description: t.description, builtin: true,
    title: typeof t.title === 'function' ? t.title() : t.title,
    body: t.body({ projectKey }),
  }));
  const own = db.prepare(`SELECT * FROM doc_templates WHERE space_id IS NULL ${space ? 'OR space_id = ?' : ''} ORDER BY name`).all(...(space ? [space.id] : []))
    .map((t) => ({ id: `t${t.id}`, name: t.name, icon: 'file', description: t.description, builtin: false, title: t.title, body: t.body, spaceKey: t.space_id ? space?.key : null, createdBy: userOf(t.created_by) }));
  return [...builtin, ...own];
}
function templateFor(id, space) {
  const t = templates(space.key).find((x) => x.id === String(id));
  if (!t) throw new HttpError(400, 'That template doesn\'t exist.');
  return t;
}
export function saveTemplate({ spaceKey, name, description = '', title = '', body, fromPageId }, user) {
  const space = spaceKey ? editableSpace(spaceKey, user) : null;
  if (!String(name ?? '').trim()) throw new HttpError(400, 'Give the template a name.');
  let html = body;
  if (fromPageId) html = viewablePage(fromPageId, user).body;
  const id = db.prepare('INSERT INTO doc_templates (space_id, name, description, title, body, created_by) VALUES (?,?,?,?,?,?)')
    .run(space?.id ?? null, String(name).trim().slice(0, 100), String(description).slice(0, 500), cleanTitle(title), sanitizeBody(html ?? ''), user.id).lastInsertRowid;
  return templates(space?.key).find((t) => t.id === `t${id}`);
}
export function deleteTemplate(id, user) {
  const t = db.prepare('SELECT * FROM doc_templates WHERE id = ?').get(Number(String(id).replace(/^t/, '')));
  if (!t) throw new HttpError(404, 'Template not found.');
  if (t.created_by !== user.id && !isAdmin(user)) throw new HttpError(403, 'Only its creator or an administrator can delete a template.');
  db.prepare('DELETE FROM doc_templates WHERE id = ?').run(t.id);
}

// ---------------- who's editing (in memory, a few seconds old at most) ----------------
const editing = new Map(); // pageId -> Map(userId -> time)
export function heartbeat(id, user) {
  const p = viewablePage(id, user);
  const m = editing.get(p.id) ?? new Map();
  m.set(user.id, Date.now());
  editing.set(p.id, m);
  return editorsOf(p.id, user);
}
export function stopEditing(id, user) { editing.get(Number(id))?.delete(user.id); }
export function editorsOf(pageId, user) {
  const m = editing.get(Number(pageId));
  if (!m) return [];
  const cutoff = Date.now() - 30_000;
  return [...m].filter(([uid, at]) => at > cutoff && uid !== user?.id).map(([uid]) => userOf(uid)).filter(Boolean);
}

// ---------------- email ----------------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function notifyPage(p, actor, { headline, body = '', quote, mentioned = [], watchers = true, message = '', also = [] }) {
  const space = db.prepare('SELECT * FROM doc_spaces WHERE id = ?').get(p.space_id);
  const ids = new Set([...mentioned.map(Number), ...also]);
  if (watchers) {
    for (const r of db.prepare('SELECT user_id FROM doc_page_watchers WHERE page_id = ?').all(p.id)) ids.add(r.user_id);
    for (const r of db.prepare('SELECT user_id FROM doc_space_watchers WHERE space_id = ?').all(p.space_id)) ids.add(r.user_id);
  }
  ids.delete(actor.id);
  const url = `${publicUrl()}/wiki/spaces/${space.key}/${p.kind === 'blogpost' ? 'blog' : 'pages'}/${p.id}`;
  const subject = `[Trackr] ${p.title}`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;color:#1f2633;max-width:600px">
  <p><b>${esc(actor.display_name)}</b> ${esc(headline)} in <b>${esc(space.name)}</b></p>
  <p style="font-size:16px"><a href="${url}" style="color:#4c3fd1;text-decoration:none"><b>${esc(p.title)}</b></a></p>
  ${message ? `<p style="color:#5b6475">“${esc(message)}”</p>` : ''}
  ${quote ? `<div style="border-left:3px solid #f5c542;padding:4px 12px;margin:12px 0;color:#5b6475">${esc(quote)}</div>` : ''}
  ${body ? `<div style="border-left:3px solid #dfe1e6;padding:4px 12px;margin:12px 0;white-space:pre-wrap">${esc(body)}</div>` : `<p style="color:#5b6475">${esc(excerpt(p.body, 300))}</p>`}
  <p><a href="${url}" style="display:inline-block;background:#4c3fd1;color:#fff;padding:8px 14px;border-radius:4px;text-decoration:none">${p.kind === 'blogpost' ? 'Read the post' : 'View page'}</a></p>
  <p style="color:#8590a2;font-size:12px">You're receiving this because you watch this page or space${p.kind === 'blogpost' ? ', follow its blog' : ''}, or were mentioned. Turn off email notifications in your Trackr profile.</p>
</div>`;
  const text = `${actor.display_name} ${headline} in ${space.name}\n\n${p.title}\n${message ? `"${message}"\n` : ''}${quote ? `> ${quote}\n` : ''}${body ? `\n${body}\n` : ''}\n${url}\n`;
  const ins = db.prepare("INSERT INTO outbox (kind, target, payload) VALUES ('email', ?, ?)");
  for (const id of ids) {
    const u = userRow(id);
    if (!u || !u.active || !u.email_notifications) continue;
    if (!canView(u, p)) continue;
    ins.run(u.email, JSON.stringify({ subject, html, text }));
  }
}
