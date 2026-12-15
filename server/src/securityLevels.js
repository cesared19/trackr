// Issue security levels: a project's admins define levels (say "Security team" or "Leadership") and who is in each;
// an issue with a level is seen only by the level's members (permissions.js enforces it everywhere issues show up).
// Members are people, groups, everyone with at least a project role, the issue's reporter or its assignee. A level
// can be the project's default, given to new issues unless they say otherwise. Someone may put an issue in a level
// (or take it out) only if they can change the issue and are in that level themselves.
//
// Jira's shape where it has one: `fields.security` on issues ({ id, name, description }), and
// GET /rest/api/2/project/{key}/securitylevel for the levels someone may choose.
import { Router } from 'express';
import { db, tx, HttpError } from './db.js';
import { authenticate } from './auth.js';
import { assertProject, can, canPassLevel, clearLevelCache } from './permissions.js';
import { serializeUser } from './issues.js';
import { currentViewer } from './viewer.js';

export const MEMBER_KINDS = ['user', 'group', 'role', 'reporter', 'assignee'];
const ROLES = ['viewer', 'member', 'admin'];

const levelRow = (id) => db.prepare('SELECT * FROM security_levels WHERE id = ?').get(Number(id) || -1);
export const serializeLevelBrief = (l) => (l ? { id: String(l.id), name: l.name, description: l.description } : null);
/** The issue's level for `fields.security`, or null. */
export const issueSecurity = (levelId) => (levelId == null ? null : serializeLevelBrief(levelRow(levelId)));

export const projectLevels = (projectId) => db.prepare('SELECT * FROM security_levels WHERE project_id = ? ORDER BY position, id').all(projectId);
export const defaultLevel = (projectId) => db.prepare('SELECT * FROM security_levels WHERE project_id = ? AND is_default = 1').get(projectId) ?? null;

/** A level of the project by id, name or { id | name }; null for "none". */
export function resolveLevel(projectId, v) {
  if (v == null || v === '' || v === -1 || v === '-1') return null;
  const ref = typeof v === 'object' ? (v.id ?? v.name) : v;
  if (ref == null || ref === '') return null;
  const l = db.prepare('SELECT * FROM security_levels WHERE project_id = ? AND (id = ? OR name = ? COLLATE NOCASE)').get(projectId, Number(ref) || -1, String(ref));
  if (!l) throw new HttpError(400, '', { security: `Security level '${ref}' isn't one of this project's.` });
  return l;
}

/** Whether someone may put issues of the project in this level: they work in the project and are in the level. */
export function canUseLevel(user, project, level) {
  if (!can(user, project, 'setIssueSecurity')) return false;
  if (!level) return true;
  return canPassLevel(user, { security_level_id: level.id, reporter_id: null, assignee_id: null });
}

/** Checks a change of an issue's level (null = none) by the person asking, if any. */
export function assertLevelChange(issueRow, project, level) {
  const viewer = currentViewer();
  if (!viewer) return;
  if (!canUseLevel(viewer, project, level)) {
    throw new HttpError(403, `You can't put issues in the security level ${level?.name}: only its members can.`, { security: 'Not one of your levels.' });
  }
}

function serializeLevel(l) {
  const members = db.prepare('SELECT kind, ref FROM security_level_members WHERE level_id = ? ORDER BY kind, ref').all(l.id).map((m) => {
    if (m.kind === 'user') {
      const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(m.ref));
      return u && { kind: 'user', ref: m.ref, user: serializeUser(u) };
    }
    if (m.kind === 'group') {
      const g = db.prepare('SELECT id, name, kind FROM groups WHERE id = ?').get(Number(m.ref));
      return g && { kind: 'group', ref: m.ref, group: { id: String(g.id), name: g.name, kind: g.kind } };
    }
    return { kind: m.kind, ref: m.ref };
  }).filter(Boolean);
  return {
    ...serializeLevelBrief(l), isDefault: !!l.is_default, members,
    issueCount: db.prepare('SELECT COUNT(*) n FROM issues WHERE security_level_id = ?').get(l.id).n,
  };
}

function checkMembers(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (!MEMBER_KINDS.includes(m?.kind)) throw new HttpError(400, '', { members: `Unknown member kind: ${m?.kind}` });
    let ref = String(m.ref ?? '');
    if (m.kind === 'user' && !db.prepare('SELECT 1 FROM users WHERE id = ?').get(Number(ref) || -1)) throw new HttpError(400, '', { members: 'A person could not be found.' });
    if (m.kind === 'group' && !db.prepare('SELECT 1 FROM groups WHERE id = ?').get(Number(ref) || -1)) throw new HttpError(400, '', { members: 'A group could not be found.' });
    if (m.kind === 'role' && !ROLES.includes(ref)) throw new HttpError(400, '', { members: 'A role is viewer, member or admin.' });
    if (m.kind === 'reporter' || m.kind === 'assignee') ref = '';
    if (!out.some((x) => x.kind === m.kind && x.ref === ref)) out.push({ kind: m.kind, ref });
  }
  return out;
}

function saveLevel(project, b, existing) {
  const name = String(b.name ?? existing?.name ?? '').trim().slice(0, 80);
  if (!name) throw new HttpError(400, '', { name: 'Give the level a name.' });
  const clash = db.prepare('SELECT id FROM security_levels WHERE project_id = ? AND name = ? COLLATE NOCASE').get(project.id, name);
  if (clash && clash.id !== existing?.id) throw new HttpError(400, '', { name: `${project.key} already has a level called ${name}.` });
  return tx(() => {
    let id = existing?.id;
    const description = String(b.description ?? existing?.description ?? '').slice(0, 500);
    if (existing) db.prepare('UPDATE security_levels SET name = ?, description = ? WHERE id = ?').run(name, description, id);
    else {
      const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM security_levels WHERE project_id = ?').get(project.id).p;
      id = Number(db.prepare('INSERT INTO security_levels (project_id, name, description, position) VALUES (?, ?, ?, ?)').run(project.id, name, description, pos).lastInsertRowid);
    }
    if (b.isDefault !== undefined) {
      if (b.isDefault) db.prepare('UPDATE security_levels SET is_default = (id = ?) WHERE project_id = ?').run(id, project.id);
      else db.prepare('UPDATE security_levels SET is_default = 0 WHERE id = ?').run(id);
    }
    if (b.members !== undefined) {
      const members = checkMembers(b.members);
      db.prepare('DELETE FROM security_level_members WHERE level_id = ?').run(id);
      const ins = db.prepare('INSERT INTO security_level_members (level_id, kind, ref) VALUES (?, ?, ?)');
      for (const m of members) ins.run(id, m.kind, m.ref);
    }
    clearLevelCache();
    return levelRow(id);
  });
}

// ---------- REST ----------
const projectOf = (key) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(String(key), Number(key) || -1);
  if (!p) throw new HttpError(404, `No project could be found with key '${key}'.`);
  return p;
};
const levelOf = (p, id) => {
  const l = levelRow(id);
  if (!l || l.project_id !== p.id) throw new HttpError(404, 'Security level not found.');
  return l;
};

/** /rest/trackr/1.0/project/:key/security-levels: the project's admins manage levels; members see which they may use. */
export const securityApi = Router();
securityApi.use('/project', authenticate);
securityApi.get('/project/:key/security-levels', (req, res) => {
  const p = projectOf(req.params.key);
  assertProject(req.user, p, 'browse');
  const admin = can(req.user, p, 'admin');
  const levels = projectLevels(p.id);
  res.json({
    canAdmin: admin,
    // everyone who works in the project sees the names of the levels they may use; admins see all, with members
    levels: admin ? levels.map(serializeLevel) : [],
    usable: levels.filter((l) => canUseLevel(req.user, p, l)).map(serializeLevelBrief),
    default: serializeLevelBrief(defaultLevel(p.id)),
  });
});
securityApi.post('/project/:key/security-levels', (req, res) => {
  const p = projectOf(req.params.key);
  assertProject(req.user, p, 'admin');
  res.status(201).json(serializeLevel(saveLevel(p, req.body ?? {})));
});
securityApi.put('/project/:key/security-levels/:id', (req, res) => {
  const p = projectOf(req.params.key);
  assertProject(req.user, p, 'admin');
  res.json(serializeLevel(saveLevel(p, req.body ?? {}, levelOf(p, req.params.id))));
});
securityApi.delete('/project/:key/security-levels/:id', (req, res) => {
  const p = projectOf(req.params.key);
  assertProject(req.user, p, 'admin');
  const l = levelOf(p, req.params.id);
  // its issues move to another level of the project, or to none (seen by everyone who sees the project)
  const to = req.query.moveTo ? levelOf(p, req.query.moveTo) : null;
  if (to?.id === l.id) throw new HttpError(400, 'Move the issues to another level.');
  tx(() => {
    db.prepare('UPDATE issues SET security_level_id = ? WHERE security_level_id = ?').run(to?.id ?? null, l.id);
    db.prepare('DELETE FROM security_levels WHERE id = ?').run(l.id);
  });
  clearLevelCache();
  res.status(204).end();
});

/** Jira: the levels the caller may set on the project's issues. */
export const jiraSecurityApi = Router();
jiraSecurityApi.use(authenticate);
jiraSecurityApi.get('/project/:key/securitylevel', (req, res) => {
  const p = projectOf(req.params.key);
  assertProject(req.user, p, 'browse');
  res.json({ levels: projectLevels(p.id).filter((l) => canUseLevel(req.user, p, l)).map(serializeLevelBrief) });
});
