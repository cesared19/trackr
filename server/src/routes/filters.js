// Saved filters, as in Jira: save a search, star it (favourite), edit it, and share it with everyone, with projects
// (everyone who can see the project) or with particular people. Jira's paths and shapes, so its clients work too.
import { Router } from 'express';
import { db, tx, HttpError, addColumn } from '../db.js';
import { authenticate } from '../auth.js';
import { serializeUser, publicUrl } from '../issues.js';
import { compileJql } from '../jql.js';
import { can, browseSql, USER_GROUPS } from '../permissions.js';

export const filters = Router();
filters.use('/filter', authenticate);

const isAdmin = (u) => u.role === 'admin';
const projectRow = (id) => db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
// a filter can belong to a project: it's then listed in that project's sidebar (Filters)
addColumn('filters', 'project_id', 'INTEGER REFERENCES projects(id) ON DELETE SET NULL');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Saved in the project, or (from before filters had projects) a JQL that starts with "project = KEY". */
const inProject = (f, p) => f.project_id === p.id || (f.project_id == null && new RegExp(`^\\s*project\\s*(=|in\\s*\\()\\s*"?${escapeRe(p.key)}"?\\s*\\)?(\\s|$)`, 'i').test(f.jql));
/** The project a filter is saved in, from a body's "project" (key or id): checked like any project the person opens. */
function projectFromBody(b, user) {
  if (!('project' in b)) return undefined;
  if (b.project == null || b.project === '') return null;
  const ref = String(b.project?.key ?? b.project?.id ?? b.project);
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(ref, Number(ref) || -1);
  if (!p || !can(user, p, 'browse')) throw new HttpError(400, `No project ${ref}.`, { project: 'Choose a project you can see.' });
  return p.id;
}

/** SQL (on filters f) for the filters someone may see: theirs, everyone's, shared with them or a project they see. */
export function visibleSql(user) {
  const seen = browseSql(user, 's.project_id');
  return {
    // "everyone" means everyone with an account in the organization: not guests
    sql: `(f.owner_id = ? OR ${user.is_guest ? '0' : 'f.shared = 1'} OR EXISTS (SELECT 1 FROM filter_shares s WHERE s.filter_id = f.id
      AND ((s.type = 'user' AND s.user_id = ?) OR (s.type = 'group' AND s.group_id IN (${USER_GROUPS})) OR (s.type = 'project' AND ${seen.sql}))))`,
    params: [user.id, user.id, user.id, ...seen.params],
  };
}

function serializeFilter(f, user) {
  const shares = db.prepare('SELECT * FROM filter_shares WHERE filter_id = ? ORDER BY id').all(f.id);
  const mine = f.owner_id === user.id;
  const sharePermissions = [
    ...(f.shared ? [{ id: 0, type: 'global' }] : []),
    ...shares.map((s) => {
      if (s.type === 'project') {
        const p = projectRow(s.project_id);
        // someone who can't see the project only learns that it's shared with "a project"
        return p && can(user, p, 'browse') ? { id: s.id, type: 'project', project: { id: String(p.id), key: p.key, name: p.name } } : (mine ? null : { id: s.id, type: 'project' });
      }
      if (s.type === 'group') {
        const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(s.group_id);
        return g && { id: s.id, type: 'group', group: { groupId: String(g.id), name: g.name, kind: g.kind } };
      }
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(s.user_id);
      return u && { id: s.id, type: 'user', user: serializeUser(u) };
    }).filter(Boolean),
  ];
  return {
    self: `${publicUrl()}/rest/api/2/filter/${f.id}`,
    id: String(f.id), name: f.name, description: f.description ?? '', jql: f.jql,
    owner: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(f.owner_id)),
    shared: !!f.shared, // shared with everyone (kept from before sharing could be narrower)
    project: f.project_id && projectRow(f.project_id) && can(user, projectRow(f.project_id), 'browse') ? { key: projectRow(f.project_id).key, name: projectRow(f.project_id).name } : null,
    sharePermissions,
    favourite: !!db.prepare('SELECT 1 FROM filter_favourites WHERE filter_id = ? AND user_id = ?').get(f.id, user.id),
    favouritedCount: db.prepare('SELECT COUNT(*) AS n FROM filter_favourites WHERE filter_id = ?').get(f.id).n,
    editable: mine || isAdmin(user),
    viewUrl: `${publicUrl()}/issues?filter=${f.id}`,
    searchUrl: `${publicUrl()}/rest/api/2/search?jql=${encodeURIComponent(f.jql)}`,
  };
}

function visibleFilter(id, user) {
  const v = visibleSql(user);
  const f = db.prepare(`SELECT f.* FROM filters f WHERE f.id = ? AND ${v.sql}`).get(Number(id), ...v.params);
  if (!f) throw new HttpError(404, `The selected filter is not available to you, perhaps it has been deleted or had its permissions changed.`);
  return f;
}
function editableFilter(id, user) {
  const f = visibleFilter(id, user);
  if (f.owner_id !== user.id && !isAdmin(user)) throw new HttpError(403, 'Only the owner of a filter can change it. Use "Save as" to make your own copy.');
  return f;
}

/**
 * Reads name, description, jql and sharing from a request body. Sharing: shared: true for everyone (Trackr's own
 * form), or Jira's sharePermissions: [{ type: 'global' | 'project' | 'user', project: { id|key }, user: { accountId } }].
 */
function readBody(b, user, current) {
  const out = {};
  const errors = {};
  if (b.name !== undefined || !current) {
    out.name = String(b.name ?? '').trim();
    if (!out.name) errors.name = 'Give the filter a name.';
    else if (out.name.length > 255) errors.name = 'The name is too long.';
    else if (db.prepare('SELECT 1 FROM filters WHERE owner_id = ? AND name = ? COLLATE NOCASE AND id != ?').get(current?.owner_id ?? user.id, out.name, current?.id ?? -1)) {
      errors.name = 'You already have a filter with this name.';
    }
  }
  if (b.jql !== undefined || !current) {
    out.jql = String(b.jql ?? '').trim();
    if (!out.jql) errors.jql = 'A filter needs a search.';
    else {
      try { compileJql(out.jql, {}); } catch (e) { errors.jql = e.message; }
    }
  }
  if (b.description !== undefined) out.description = String(b.description ?? '').slice(0, 2000);
  if (Object.keys(errors).length) throw new HttpError(400, '', errors);

  if (b.sharePermissions !== undefined || b.shared !== undefined) {
    const perms = Array.isArray(b.sharePermissions) ? b.sharePermissions : [];
    out.shared = b.shared === true || perms.some((p) => ['global', 'authenticated', 'loggedin'].includes(String(p.type).toLowerCase())) ? 1 : 0;
    out.shares = [];
    for (const p of perms) {
      const type = String(p.type).toLowerCase();
      if (type === 'project') {
        const ref = p.project?.key ?? p.project?.id ?? p.projectId;
        const proj = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(String(ref ?? ''), Number(ref) || -1);
        // you can only share with a project you can see yourself
        if (!proj || !can(user, proj, 'browse')) throw new HttpError(400, '', { sharePermissions: `No project could be found with key '${ref}'.` });
        out.shares.push({ type: 'project', projectId: proj.id });
      } else if (type === 'user') {
        const ref = p.user?.accountId ?? p.user?.id ?? p.accountId;
        const u = db.prepare("SELECT * FROM users WHERE id = ? AND active = 1 AND kind = 'person'").get(Number(ref) || -1);
        if (!u) throw new HttpError(400, '', { sharePermissions: 'That person could not be found.' });
        if (u.id !== (current?.owner_id ?? user.id)) out.shares.push({ type: 'user', userId: u.id });
      } else if (type === 'group') {
        // Jira names groups; Trackr also takes groupId
        const ref = p.group?.groupId ?? p.groupId;
        const g = ref != null ? db.prepare('SELECT * FROM groups WHERE id = ?').get(Number(ref) || -1)
          : db.prepare('SELECT * FROM groups WHERE name = ? COLLATE NOCASE ORDER BY id LIMIT 1').get(String(p.group?.name ?? p.groupname ?? ''));
        if (!g) throw new HttpError(400, '', { sharePermissions: 'That group could not be found.' });
        out.shares.push({ type: 'group', groupId: g.id });
      } else if (!['global', 'authenticated', 'loggedin'].includes(type)) {
        throw new HttpError(400, '', { sharePermissions: `Filters can be shared with everyone, a project, a group or a person, not '${p.type}'.` });
      }
    }
  }
  return out;
}
function writeShares(filterId, shares) {
  db.prepare('DELETE FROM filter_shares WHERE filter_id = ?').run(filterId);
  const ins = db.prepare('INSERT INTO filter_shares (filter_id, type, project_id, user_id, group_id) VALUES (?, ?, ?, ?, ?)');
  const seen = new Set();
  for (const s of shares) {
    const k = `${s.type}:${s.projectId ?? s.userId ?? s.groupId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    ins.run(filterId, s.type, s.projectId ?? null, s.userId ?? null, s.groupId ?? null);
  }
}

// every filter you can see (Trackr's client and Jira Server's /filter)
filters.get('/filter', (req, res) => {
  const v = visibleSql(req.user);
  let rows = db.prepare(`SELECT f.* FROM filters f WHERE ${v.sql} ORDER BY f.name COLLATE NOCASE`).all(...v.params);
  // ?projectKey=: the project's own filters, for its sidebar
  if (req.query.projectKey) {
    const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE').get(String(req.query.projectKey));
    if (!p || !can(req.user, p, 'browse')) throw new HttpError(404, `No project could be found with key '${req.query.projectKey}'.`);
    rows = rows.filter((f) => inProject(f, p));
  }
  res.json(rows.map((f) => serializeFilter(f, req.user)));
});
// starred
filters.get('/filter/favourite', (req, res) => {
  const v = visibleSql(req.user);
  res.json(db.prepare(`SELECT f.* FROM filters f JOIN filter_favourites x ON x.filter_id = f.id AND x.user_id = ?
    WHERE ${v.sql} ORDER BY f.name COLLATE NOCASE`).all(req.user.id, ...v.params).map((f) => serializeFilter(f, req.user)));
});
// yours (and, with includeFavourites=true, the ones you starred)
filters.get('/filter/my', (req, res) => {
  const v = visibleSql(req.user);
  const fav = req.query.includeFavourites === 'true';
  res.json(db.prepare(`SELECT f.* FROM filters f WHERE ${v.sql} AND (f.owner_id = ?${fav ? ' OR f.id IN (SELECT filter_id FROM filter_favourites WHERE user_id = ?)' : ''})
    ORDER BY f.name COLLATE NOCASE`).all(...v.params, req.user.id, ...(fav ? [req.user.id] : [])).map((f) => serializeFilter(f, req.user)));
});
// Jira Cloud's paged search: filterName, accountId (owner), orderBy name|-name|favourite_count|owner
filters.get('/filter/search', (req, res) => {
  const v = visibleSql(req.user);
  const where = [v.sql], params = [...v.params];
  if (req.query.filterName) { where.push('f.name LIKE ?'); params.push(`%${req.query.filterName}%`); }
  if (req.query.accountId ?? req.query.owner) { where.push('f.owner_id = ?'); params.push(Number(req.query.accountId ?? req.query.owner) || -1); }
  const order = String(req.query.orderBy ?? 'name');
  const col = { name: 'f.name COLLATE NOCASE', favourite_count: '(SELECT COUNT(*) FROM filter_favourites x WHERE x.filter_id = f.id)', owner: '(SELECT display_name FROM users WHERE id = f.owner_id)', id: 'f.id' }[order.replace(/^[-+]/, '')] ?? 'f.name COLLATE NOCASE';
  const rows = db.prepare(`SELECT f.* FROM filters f WHERE ${where.join(' AND ')} ORDER BY ${col} ${order.startsWith('-') ? 'DESC' : 'ASC'}, f.id`).all(...params);
  const startAt = Math.max(Number(req.query.startAt) || 0, 0);
  const maxResults = Math.min(Math.max(Number(req.query.maxResults) || 50, 1), 100);
  const values = rows.slice(startAt, startAt + maxResults).map((f) => serializeFilter(f, req.user));
  res.json({ self: `${publicUrl()}/rest/api/3/filter/search`, maxResults, startAt, total: rows.length, isLast: startAt + values.length >= rows.length, values });
});
filters.get('/filter/:id', (req, res) => res.json(serializeFilter(visibleFilter(req.params.id, req.user), req.user)));

filters.post('/filter', (req, res) => {
  const b = req.body ?? {};
  const d = readBody(b, req.user, null);
  const id = tx(() => {
    const info = db.prepare('INSERT INTO filters (owner_id, name, jql, shared, description, project_id) VALUES (?,?,?,?,?,?)')
      .run(req.user.id, d.name, d.jql, d.shared ?? 0, d.description ?? '', projectFromBody(b, req.user) ?? null);
    const fid = Number(info.lastInsertRowid);
    if (d.shares) writeShares(fid, d.shares);
    // a filter you save is starred, so it's in your Filters menu, unless you say otherwise (Jira does the same)
    if (b.favourite !== false) db.prepare('INSERT INTO filter_favourites (filter_id, user_id) VALUES (?, ?)').run(fid, req.user.id);
    return fid;
  });
  res.status(201).json(serializeFilter(db.prepare('SELECT * FROM filters WHERE id = ?').get(id), req.user));
});

filters.put('/filter/:id', (req, res) => {
  const f = editableFilter(req.params.id, req.user);
  const d = readBody(req.body ?? {}, req.user, f);
  tx(() => {
    const pid = projectFromBody(req.body ?? {}, req.user);
    db.prepare('UPDATE filters SET name = ?, jql = ?, description = ?, shared = ?, project_id = ? WHERE id = ?').run(
      d.name ?? f.name, d.jql ?? f.jql, d.description ?? f.description ?? '', d.shared ?? f.shared, pid === undefined ? f.project_id : pid, f.id);
    if (d.shares) writeShares(f.id, d.shares);
    if (typeof req.body?.favourite === 'boolean') setFavourite(f.id, req.user.id, req.body.favourite);
  });
  res.json(serializeFilter(db.prepare('SELECT * FROM filters WHERE id = ?').get(f.id), req.user));
});

filters.delete('/filter/:id', (req, res) => {
  const f = editableFilter(req.params.id, req.user);
  db.prepare('DELETE FROM filters WHERE id = ?').run(f.id);
  res.status(204).end();
});

// star and unstar: anyone who can see a filter can star it
const setFavourite = (filterId, userId, on) => (on
  ? db.prepare('INSERT OR IGNORE INTO filter_favourites (filter_id, user_id) VALUES (?, ?)').run(filterId, userId)
  : db.prepare('DELETE FROM filter_favourites WHERE filter_id = ? AND user_id = ?').run(filterId, userId));
filters.put('/filter/:id/favourite', (req, res) => {
  const f = visibleFilter(req.params.id, req.user);
  setFavourite(f.id, req.user.id, true);
  res.json(serializeFilter(f, req.user));
});
filters.delete('/filter/:id/favourite', (req, res) => {
  const f = visibleFilter(req.params.id, req.user);
  setFavourite(f.id, req.user.id, false);
  res.json(serializeFilter(f, req.user));
});

// sharing, one permission at a time (Jira's API; the form uses PUT /filter/:id with sharePermissions)
filters.get('/filter/:id/permission', (req, res) => res.json(serializeFilter(visibleFilter(req.params.id, req.user), req.user).sharePermissions));
filters.post('/filter/:id/permission', (req, res) => {
  const f = editableFilter(req.params.id, req.user);
  const d = readBody({ sharePermissions: [req.body ?? {}] }, req.user, f);
  tx(() => {
    if (d.shared) db.prepare('UPDATE filters SET shared = 1 WHERE id = ?').run(f.id);
    const current = db.prepare('SELECT type, project_id AS projectId, user_id AS userId, group_id AS groupId FROM filter_shares WHERE filter_id = ?').all(f.id);
    writeShares(f.id, [...current, ...d.shares]);
  });
  res.status(201).json(serializeFilter(db.prepare('SELECT * FROM filters WHERE id = ?').get(f.id), req.user).sharePermissions);
});
filters.delete('/filter/:id/permission/:permissionId', (req, res) => {
  const f = editableFilter(req.params.id, req.user);
  if (req.params.permissionId === '0') db.prepare('UPDATE filters SET shared = 0 WHERE id = ?').run(f.id);
  else db.prepare('DELETE FROM filter_shares WHERE id = ? AND filter_id = ?').run(Number(req.params.permissionId), f.id);
  res.status(204).end();
});
