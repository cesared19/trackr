// Groups of people, nested three levels deep: an org holds teams, and orgs and teams hold groups (a group can also stand
// on its own, as can a team). Projects give roles to groups, and filters can be shared with them (permissions.js,
// routes/filters.js). Being in a team counts as being in its org: an org's project role reaches all its teams.
// Admins manage groups; everyone signed in can list them, to pick one when sharing.
import { Router } from 'express';
import { db, tx, HttpError } from './db.js';
import { authenticate, requireAdmin } from './auth.js';
import { serializeUser } from './issues.js';
import { USER_GROUPS, groupMemberCount, can } from './permissions.js';

export const KINDS = ['org', 'team', 'group'];
const LEVEL = { org: 0, team: 1, group: 2 };
export const KIND_LABEL = { org: 'Organization', team: 'Team', group: 'Group' };

const row = (id) => db.prepare('SELECT * FROM groups WHERE id = ?').get(Number(id));
const getGroup = (id) => {
  const g = row(id);
  if (!g) throw new HttpError(404, 'Group not found.');
  return g;
};
/** ids of a group and every group inside it */
export const subtreeIds = (id) => db.prepare('WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT g.id FROM groups g JOIN sub ON g.parent_id = sub.id) SELECT id FROM sub').all(id).map((r) => r.id);
/** the groups someone is in, directly or through a team or group inside them */
export const groupIdsOf = (userId) => db.prepare(USER_GROUPS).all(userId).map((r) => r.id);

function path(g) {
  const names = [];
  for (let p = g.parent_id && row(g.parent_id); p; p = p.parent_id && row(p.parent_id)) names.unshift(p.name);
  return names;
}
export function serializeGroup(g, { members = false, viewer = null } = {}) {
  const out = {
    id: String(g.id), name: g.name, kind: g.kind, description: g.description ?? '',
    parentId: g.parent_id == null ? null : String(g.parent_id), path: path(g),
    directMemberCount: db.prepare('SELECT COUNT(*) AS n FROM group_members m JOIN users u ON u.id = m.user_id AND u.active = 1 WHERE m.group_id = ?').get(g.id).n,
    memberCount: groupMemberCount(g.id),
    // kept in step with a directory: its name and people are changed there, not in Trackr
    source: g.source ?? null, sourceEmail: g.source ? g.source_email : null,
  };
  if (members) {
    out.members = db.prepare(`SELECT u.* FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY u.display_name COLLATE NOCASE`)
      .all(g.id).map(serializeUser);
    // the projects this group (or an org or team it sits in) has a role in, as far as the viewer may see them
    const up = [g.id];
    for (let p = g.parent_id && row(g.parent_id); p; p = p.parent_id && row(p.parent_id)) up.push(p.id);
    out.projects = db.prepare(`SELECT p.*, r.role, r.group_id FROM project_group_roles r JOIN projects p ON p.id = r.project_id
      WHERE r.group_id IN (${up.map(() => '?').join(',')}) ORDER BY p.name COLLATE NOCASE`).all(...up)
      .filter((p) => !viewer || can(viewer, p, 'browse'))
      .map((p) => ({ key: p.key, name: p.name, role: p.role, through: p.group_id === g.id ? null : row(p.group_id)?.name }));
  }
  return out;
}

/** A parent must sit higher than its child: org > team > group. Returns the parent id to store. */
function checkParent(kind, parentId, selfId = null) {
  if (parentId == null || parentId === '') return null;
  const p = getGroup(parentId);
  if (LEVEL[p.kind] >= LEVEL[kind]) {
    throw new HttpError(400, '', { parentId: kind === 'org' ? 'An organization is at the top: it sits in nothing.' : `A ${kind} can only sit in ${kind === 'team' ? 'an organization' : 'an organization or a team'}.` });
  }
  if (selfId != null && subtreeIds(selfId).includes(p.id)) throw new HttpError(400, '', { parentId: 'A group cannot sit inside itself.' });
  return p.id;
}
function checkName(name, parentId, selfId = null) {
  const n = String(name ?? '').trim();
  if (!n) throw new HttpError(400, '', { name: 'Give the group a name.' });
  if (n.length > 120) throw new HttpError(400, '', { name: 'The name is too long.' });
  if (db.prepare('SELECT 1 FROM groups WHERE name = ? COLLATE NOCASE AND parent_id IS ? AND id != ?').get(n, parentId, selfId ?? -1)) {
    throw new HttpError(400, '', { name: 'There is already a group with this name here.' });
  }
  return n;
}

export const groupsApi = Router();
groupsApi.use(authenticate);

// all groups, flat (the client builds the tree from parentId); ?query= filters by name; ?mine=true only yours
groupsApi.get('/', (req, res) => {
  let rows = db.prepare('SELECT * FROM groups ORDER BY name COLLATE NOCASE').all();
  if (req.query.query) rows = rows.filter((g) => g.name.toLowerCase().includes(String(req.query.query).toLowerCase()));
  if (req.query.mine === 'true') { const mine = new Set(groupIdsOf(req.user.id)); rows = rows.filter((g) => mine.has(g.id)); }
  res.json({ kinds: KINDS.map((k) => ({ key: k, label: KIND_LABEL[k] })), groups: rows.map((g) => serializeGroup(g)) });
});
groupsApi.get('/:id', (req, res) => res.json(serializeGroup(getGroup(req.params.id), { members: true, viewer: req.user })));

groupsApi.post('/', requireAdmin, (req, res) => {
  const b = req.body ?? {};
  if (!KINDS.includes(b.kind)) throw new HttpError(400, '', { kind: 'Choose organization, team or group.' });
  const parentId = checkParent(b.kind, b.parentId);
  const name = checkName(b.name, parentId);
  const id = tx(() => {
    const gid = Number(db.prepare('INSERT INTO groups (name, kind, parent_id, description) VALUES (?, ?, ?, ?)').run(name, b.kind, parentId, String(b.description ?? '')).lastInsertRowid);
    const add = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)');
    for (const a of b.memberAccountIds ?? []) if (db.prepare('SELECT 1 FROM users WHERE id = ?').get(Number(a))) add.run(gid, Number(a));
    return gid;
  });
  res.status(201).json(serializeGroup(row(id), { members: true, viewer: req.user }));
});

groupsApi.put('/:id', requireAdmin, (req, res) => {
  const g = getGroup(req.params.id);
  const b = req.body ?? {};
  const kind = b.kind ?? g.kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, '', { kind: 'Choose organization, team or group.' });
  const parentId = b.parentId !== undefined ? checkParent(kind, b.parentId, g.id) : checkParent(kind, g.parent_id, g.id);
  // the groups inside must still sit lower than this one
  if (kind !== g.kind && db.prepare('SELECT kind FROM groups WHERE parent_id = ?').all(g.id).some((c) => LEVEL[c.kind] <= LEVEL[kind])) {
    throw new HttpError(400, '', { kind: `Its ${kind === 'group' ? 'teams and groups' : 'teams'} would have to move out first.` });
  }
  if (g.source && b.name !== undefined && b.name !== g.name) throw new HttpError(409, '', { name: `${g.name} gets its name from ${g.source === 'google' ? 'Google' : 'your identity provider'}. Rename it there.` });
  const name = checkName(b.name ?? g.name, parentId, g.id);
  db.prepare('UPDATE groups SET name = ?, kind = ?, parent_id = ?, description = ? WHERE id = ?')
    .run(name, kind, parentId, b.description !== undefined ? String(b.description) : g.description, g.id);
  res.json(serializeGroup(row(g.id), { members: true, viewer: req.user }));
});

// deleting a group moves what was inside it up a level; its people stay in the groups they're also in
groupsApi.delete('/:id', requireAdmin, (req, res) => {
  const g = getGroup(req.params.id);
  tx(() => {
    db.prepare('UPDATE groups SET parent_id = ? WHERE parent_id = ?').run(g.parent_id, g.id);
    db.prepare('DELETE FROM groups WHERE id = ?').run(g.id);
  });
  res.status(204).end();
});

const managed = (g) => {
  if (g.source === 'google') throw new HttpError(409, `${g.name}'s people come from Google (${g.source_email}). Change them there; Trackr follows at the next sync.`);
  if (g.source) throw new HttpError(409, `${g.name}'s people come from your identity provider (SCIM). Change them there.`);
};
groupsApi.put('/:id/members/:accountId', requireAdmin, (req, res) => {
  const g = getGroup(req.params.id);
  managed(g);
  const u = db.prepare("SELECT id FROM users WHERE id = ? AND kind = 'person'").get(Number(req.params.accountId));
  if (!u) throw new HttpError(404, 'User not found.');
  db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)').run(g.id, u.id);
  res.json(serializeGroup(g, { members: true, viewer: req.user }));
});
groupsApi.delete('/:id/members/:accountId', requireAdmin, (req, res) => {
  const g = getGroup(req.params.id);
  managed(g);
  db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(g.id, Number(req.params.accountId));
  res.json(serializeGroup(g, { members: true, viewer: req.user }));
});

// ---- Jira's group endpoints, for tools that use them (a group's name is its Jira name) ----
export const jiraGroupsApi = Router();
jiraGroupsApi.use(['/groups', '/group'], authenticate);
const jiraGroup = (g) => ({ name: g.name, groupId: String(g.id), html: g.name, labels: [{ text: KIND_LABEL[g.kind], title: KIND_LABEL[g.kind], type: 'SINGLE' }] });
jiraGroupsApi.get('/groups/picker', (req, res) => {
  const q = String(req.query.query ?? '').toLowerCase();
  const max = Math.min(Number(req.query.maxResults) || 20, 1000);
  const all = db.prepare('SELECT * FROM groups ORDER BY name COLLATE NOCASE').all().filter((g) => !q || g.name.toLowerCase().includes(q));
  res.json({ header: `Showing ${Math.min(all.length, max)} of ${all.length} matching groups`, total: all.length, groups: all.slice(0, max).map(jiraGroup) });
});
const byJiraRef = (q) => {
  const g = q.groupId ? row(q.groupId) : db.prepare('SELECT * FROM groups WHERE name = ? COLLATE NOCASE ORDER BY id LIMIT 1').get(String(q.groupname ?? ''));
  if (!g) throw new HttpError(404, 'Specified group does not exist.');
  return g;
};
jiraGroupsApi.get('/group/member', (req, res) => {
  const g = byJiraRef(req.query);
  const ids = subtreeIds(g.id);
  const users = db.prepare(`SELECT DISTINCT u.* FROM group_members m JOIN users u ON u.id = m.user_id
    WHERE m.group_id IN (${ids.map(() => '?').join(',')}) ${req.query.includeInactiveUsers === 'true' ? '' : 'AND u.active = 1'} ORDER BY u.display_name COLLATE NOCASE`).all(...ids);
  const startAt = Math.max(Number(req.query.startAt) || 0, 0);
  const maxResults = Math.min(Math.max(Number(req.query.maxResults) || 50, 1), 50);
  const values = users.slice(startAt, startAt + maxResults).map(serializeUser);
  res.json({ startAt, maxResults, total: users.length, isLast: startAt + values.length >= users.length, values });
});
jiraGroupsApi.get('/group', (req, res) => {
  const g = byJiraRef(req.query);
  res.json({ name: g.name, groupId: String(g.id), users: { size: groupMemberCount(g.id), items: [] } });
});
