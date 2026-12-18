// SCIM 2.0 (RFC 7643/7644) at /scim/v2: an identity provider such as Okta, Microsoft Entra ID or OneLogin creates
// Trackr accounts when people join, updates them, and deactivates them when they leave, and keeps groups and their
// members in step. It authenticates with a bearer token an admin makes in System settings → Sign-in.
// People it creates have no password: they sign in with single sign-on. Groups it pushes are read-only in Trackr.
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { db, tx, HttpError } from './db.js';
import { authenticate, requireAdmin, pickColor } from './auth.js';
import { publicUrl } from './issues.js';
import { signOutOfTools } from './toolSessions.js';
import { groupMemberCount } from './permissions.js';

const USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const base = () => `${publicUrl()}/scim/v2`;

class ScimError extends Error {
  constructor(status, detail, scimType) { super(detail); this.status = status; this.scimType = scimType; }
}

// ---------------- resources ----------------
function userResource(u) {
  const [given, ...rest] = String(u.display_name ?? '').split(' ');
  return {
    schemas: [USER], id: String(u.id), externalId: u.scim_external_id ?? undefined,
    userName: u.email, displayName: u.display_name,
    name: { formatted: u.display_name, givenName: given || undefined, familyName: rest.join(' ') || undefined },
    emails: [{ value: u.email, type: 'work', primary: true }],
    active: !!u.active,
    meta: { resourceType: 'User', created: u.created_at, lastModified: u.created_at, location: `${base()}/Users/${u.id}` },
  };
}
function groupResource(g, { members = true } = {}) {
  return {
    schemas: [GROUP], id: String(g.id), externalId: g.source === 'scim' ? (g.source_id ?? undefined) : undefined,
    displayName: g.name,
    ...(members ? {
      members: db.prepare('SELECT u.id, u.display_name FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? ORDER BY u.id').all(g.id)
        .map((u) => ({ value: String(u.id), display: u.display_name, $ref: `${base()}/Users/${u.id}`, type: 'User' })),
    } : {}),
    meta: { resourceType: 'Group', created: g.created_at, lastModified: g.created_at, location: `${base()}/Groups/${g.id}`, memberCount: groupMemberCount(g.id) },
  };
}
const userRow = (id) => {
  const u = /^\d+$/.test(String(id)) && db.prepare("SELECT * FROM users WHERE id = ? AND kind = 'person'").get(Number(id));
  if (!u) throw new ScimError(404, `User ${id} not found`);
  return u;
};
const groupRow = (id) => {
  const g = /^\d+$/.test(String(id)) && db.prepare('SELECT * FROM groups WHERE id = ?').get(Number(id));
  if (!g) throw new ScimError(404, `Group ${id} not found`);
  return g;
};

// ---------------- filters: attr eq "value" [and …] ----------------
const USER_ATTRS = { username: 'lower(email) = lower(?)', externalid: 'scim_external_id = ?', 'emails.value': 'lower(email) = lower(?)', 'emails[type eq "work"].value': 'lower(email) = lower(?)', id: 'id = ?', displayname: 'display_name = ?' };
const GROUP_ATTRS = { displayname: 'name = ? COLLATE NOCASE', externalid: "source = 'scim' AND source_id = ?", id: 'id = ?' };
function parseFilter(filter, attrs) {
  if (!filter) return { sql: '1=1', params: [] };
  const parts = String(filter).split(/\s+and\s+/i);
  const sql = [], params = [];
  for (const p of parts) {
    const m = p.trim().match(/^([\w.[\]" ]+?)\s+eq\s+"((?:[^"\\]|\\.)*)"$/i);
    const col = m && attrs[m[1].trim().toLowerCase()];
    if (!col) throw new ScimError(400, `Trackr supports filters like userName eq "ada@example.com"; not: ${p}`, 'invalidFilter');
    sql.push(col);
    params.push(m[2].replace(/\\(.)/g, '$1'));
  }
  return { sql: sql.join(' AND '), params };
}
function list(req, table, attrs, toResource, extraWhere = '1=1') {
  const f = parseFilter(req.query.filter, attrs);
  const where = `(${f.sql}) AND ${extraWhere}`;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...f.params).n;
  const startIndex = Math.max(Number(req.query.startIndex) || 1, 1);
  const count = Math.min(Math.max(Number(req.query.count ?? 100) || 0, 0), 500);
  const rows = db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY id LIMIT ? OFFSET ?`).all(...f.params, count, startIndex - 1);
  return { schemas: [LIST], totalResults: total, startIndex, itemsPerPage: rows.length, Resources: rows.map(toResource) };
}

// ---------------- users ----------------
const bool = (v) => v === true || String(v).toLowerCase() === 'true';
function userFields(body, cur = {}) {
  const email = body.userName ?? body.emails?.find((e) => e.primary)?.value ?? body.emails?.[0]?.value ?? cur.email;
  const formatted = body.displayName || body.name?.formatted || [body.name?.givenName, body.name?.familyName].filter(Boolean).join(' ');
  const out = {
    email: email ? String(email).trim() : null,
    display_name: String(formatted || cur.display_name || String(email ?? '').split('@')[0]).slice(0, 120),
    active: body.active === undefined ? (cur.active ?? 1) : (bool(body.active) ? 1 : 0),
    scim_external_id: body.externalId !== undefined ? (body.externalId ? String(body.externalId) : null) : (cur.scim_external_id ?? null),
  };
  if (!out.email || !/^\S+@\S+$/.test(out.email)) throw new ScimError(400, 'userName must be an email address', 'invalidValue');
  return out;
}
function writeUser(id, f) {
  const clash = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?').get(f.email, id ?? -1);
  if (clash) throw new ScimError(409, `Another account already uses ${f.email}`, 'uniqueness');
  if (id == null) {
    return Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role, avatar_color, active, scim_external_id) VALUES (?, ?, '', 'member', ?, ?, ?)")
      .run(f.email, f.display_name, pickColor(f.email), f.active, f.scim_external_id).lastInsertRowid);
  }
  db.prepare('UPDATE users SET email = ?, display_name = ?, active = ?, scim_external_id = ? WHERE id = ?').run(f.email, f.display_name, f.active, f.scim_external_id, id);
  if (!f.active) { db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id); signOutOfTools(id); } // signed out at once, in the tools too
  return id;
}
const adminGuard = (u, f) => {
  // never let provisioning switch off the last active admin
  if (u.role === 'admin' && u.active && !f.active && db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND kind = 'person'").get().n <= 1) {
    throw new ScimError(400, 'This is the last active Trackr administrator; Trackr won\'t deactivate it.', 'mutability');
  }
};

/** Applies SCIM PATCH operations (as Okta and Entra send them) to a user's fields. */
function patchUser(u, ops) {
  const body = {};
  for (const op of ops) {
    const kind = String(op.op).toLowerCase();
    if (!['replace', 'add', 'remove'].includes(kind)) throw new ScimError(400, `Unsupported op ${op.op}`, 'invalidSyntax');
    const path = op.path ? String(op.path) : null;
    const value = kind === 'remove' ? null : op.value;
    const set = (k, v) => {
      const key = k.toLowerCase();
      if (key === 'active') body.active = v;
      else if (key === 'username') body.userName = v;
      else if (key === 'displayname') body.displayName = v;
      else if (key === 'externalid') body.externalId = v;
      else if (key === 'name.givenname') body.name = { ...(body.name ?? {}), givenName: v };
      else if (key === 'name.familyname') body.name = { ...(body.name ?? {}), familyName: v };
      else if (key === 'name.formatted') body.name = { ...(body.name ?? {}), formatted: v };
      else if (key === 'name' && v && typeof v === 'object') body.name = { ...(body.name ?? {}), ...v };
      else if (key.startsWith('emails')) body.userName = Array.isArray(v) ? (v.find((e) => e.primary) ?? v[0])?.value : (v?.value ?? v);
      // other attributes (title, phone numbers…) aren't kept by Trackr: accepted and ignored
    };
    if (path) set(path, value);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) set(k, v);
  }
  if (body.name && !body.displayName) {
    const [given, ...rest] = String(u.display_name).split(' ');
    body.displayName = [body.name.givenName ?? given, body.name.familyName ?? rest.join(' ')].filter(Boolean).join(' ');
  }
  return body;
}

// ---------------- groups ----------------
function setMembers(groupId, ids, mode) {
  const valid = ids.map(String).filter((v) => /^\d+$/.test(v) && db.prepare("SELECT 1 FROM users WHERE id = ? AND kind = 'person'").get(Number(v))).map(Number);
  if (mode === 'replace') db.prepare('DELETE FROM group_members WHERE group_id = ?').run(groupId);
  const add = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)');
  const del = db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?');
  for (const id of valid) (mode === 'remove' ? del : add).run(groupId, id);
}
const memberIds = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((m) => m?.value ?? m).filter((x) => x != null);
function renameGroup(g, name) {
  const n = String(name ?? '').trim().slice(0, 120);
  if (!n) throw new ScimError(400, 'displayName is required', 'invalidValue');
  if (db.prepare('SELECT 1 FROM groups WHERE name = ? COLLATE NOCASE AND parent_id IS ? AND id != ?').get(n, g?.parent_id ?? null, g?.id ?? -1)) {
    throw new ScimError(409, `A group named ${n} already exists`, 'uniqueness');
  }
  return n;
}

// ---------------- the API ----------------
export const scimApi = Router();
scimApi.use(express.json({ type: ['application/scim+json', 'application/json'], limit: '2mb' }));
scimApi.use((req, res, next) => {
  res.type('application/scim+json');
  const token = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const row = token && db.prepare('SELECT * FROM scim_tokens WHERE token_hash = ?').get(sha256(token));
  if (!row) throw new ScimError(401, 'A valid SCIM token is required (System settings → Sign-in → Provisioning).');
  db.prepare('UPDATE scim_tokens SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
  next();
});
const wrap = (fn) => (req, res, next) => { try { fn(req, res); } catch (e) { next(e); } };

scimApi.get('/ServiceProviderConfig', (_req, res) => res.json({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
  documentationUri: `${publicUrl()}/admin/sign-in`,
  patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: 500 }, changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
  authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'A token made in Trackr', primary: true }],
}));
scimApi.get('/ResourceTypes', (_req, res) => res.json({ schemas: [LIST], totalResults: 2, Resources: [
  { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: USER },
  { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'Group', name: 'Group', endpoint: '/Groups', schema: GROUP },
] }));
scimApi.get('/Schemas', (_req, res) => res.json({ schemas: [LIST], totalResults: 2, Resources: [
  { id: USER, name: 'User', attributes: ['userName', 'name', 'displayName', 'emails', 'active', 'externalId'].map((name) => ({ name })) },
  { id: GROUP, name: 'Group', attributes: ['displayName', 'members', 'externalId'].map((name) => ({ name })) },
] }));

scimApi.get('/Users', wrap((req, res) => res.json(list(req, 'users', USER_ATTRS, userResource, "kind = 'person'"))));
scimApi.get('/Users/:id', wrap((req, res) => res.json(userResource(userRow(req.params.id)))));
scimApi.post('/Users', wrap((req, res) => {
  const f = userFields(req.body ?? {});
  // someone already in Trackr (made by hand, or by signing in): the provider takes them over rather than failing
  const existing = db.prepare("SELECT * FROM users WHERE lower(email) = lower(?) AND kind = 'person'").get(f.email);
  if (existing?.scim_external_id && f.scim_external_id && existing.scim_external_id !== f.scim_external_id) throw new ScimError(409, `${f.email} is already provisioned`, 'uniqueness');
  if (existing) adminGuard(existing, f);
  const id = tx(() => writeUser(existing?.id ?? null, existing ? { ...f, display_name: f.display_name || existing.display_name } : f));
  res.status(existing ? 200 : 201).json(userResource(userRow(id)));
}));
scimApi.put('/Users/:id', wrap((req, res) => {
  const u = userRow(req.params.id);
  const f = userFields(req.body ?? {}, u);
  adminGuard(u, f);
  tx(() => writeUser(u.id, f));
  res.json(userResource(userRow(u.id)));
}));
scimApi.patch('/Users/:id', wrap((req, res) => {
  const u = userRow(req.params.id);
  if (!Array.isArray(req.body?.Operations)) throw new ScimError(400, 'Operations are required', 'invalidSyntax');
  const f = userFields(patchUser(u, req.body.Operations), u);
  adminGuard(u, f);
  tx(() => writeUser(u.id, f));
  res.json(userResource(userRow(u.id)));
}));
// Trackr keeps people's work: "deleting" someone deactivates them (and signs them out)
scimApi.delete('/Users/:id', wrap((req, res) => {
  const u = userRow(req.params.id);
  adminGuard(u, { active: 0 });
  db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  signOutOfTools(u.id);
  res.status(204).end();
}));

scimApi.get('/Groups', wrap((req, res) => {
  const withMembers = !String(req.query.excludedAttributes ?? '').includes('members');
  res.json(list(req, 'groups', GROUP_ATTRS, (g) => groupResource(g, { members: withMembers })));
}));
scimApi.get('/Groups/:id', wrap((req, res) => res.json(groupResource(groupRow(req.params.id), { members: !String(req.query.excludedAttributes ?? '').includes('members') }))));
scimApi.post('/Groups', wrap((req, res) => {
  const b = req.body ?? {};
  const id = tx(() => {
    const name = renameGroup(null, b.displayName);
    const gid = Number(db.prepare("INSERT INTO groups (name, kind, description, source, source_id) VALUES (?, 'group', '', 'scim', ?)").run(name, b.externalId ? String(b.externalId) : null).lastInsertRowid);
    setMembers(gid, memberIds(b.members), 'replace');
    return gid;
  });
  res.status(201).json(groupResource(groupRow(id)));
}));
const scimGroup = (id) => {
  const g = groupRow(id);
  if (g.source && g.source !== 'scim') throw new ScimError(409, `${g.name} is kept in step with ${g.source === 'google' ? 'Google' : g.source}; SCIM can't change it.`, 'mutability');
  return g;
};
scimApi.put('/Groups/:id', wrap((req, res) => {
  const g = scimGroup(req.params.id);
  const b = req.body ?? {};
  tx(() => {
    db.prepare("UPDATE groups SET name = ?, source = 'scim', source_id = COALESCE(?, source_id) WHERE id = ?").run(renameGroup(g, b.displayName ?? g.name), b.externalId ?? null, g.id);
    setMembers(g.id, memberIds(b.members), 'replace');
  });
  res.json(groupResource(groupRow(g.id)));
}));
scimApi.patch('/Groups/:id', wrap((req, res) => {
  const g = scimGroup(req.params.id);
  if (!Array.isArray(req.body?.Operations)) throw new ScimError(400, 'Operations are required', 'invalidSyntax');
  tx(() => {
    for (const op of req.body.Operations) {
      const kind = String(op.op).toLowerCase();
      const path = String(op.path ?? '');
      const filtered = path.match(/^members\[value eq "([^"]+)"\]$/i); // Entra: remove members[value eq "12"]
      if (filtered && kind === 'remove') setMembers(g.id, [filtered[1]], 'remove');
      else if (/^members$/i.test(path)) setMembers(g.id, memberIds(op.value), kind === 'add' ? 'add' : kind === 'remove' ? (op.value ? 'remove' : 'replace') : 'replace');
      else if (/^displayname$/i.test(path) && kind !== 'remove') db.prepare('UPDATE groups SET name = ? WHERE id = ?').run(renameGroup(g, op.value), g.id);
      else if (/^externalid$/i.test(path)) db.prepare('UPDATE groups SET source_id = ? WHERE id = ?').run(op.value ? String(op.value) : null, g.id);
      else if (!path && op.value && typeof op.value === 'object') { // Okta: { op: replace, value: { id, displayName } }
        if (op.value.displayName) db.prepare('UPDATE groups SET name = ? WHERE id = ?').run(renameGroup(g, op.value.displayName), g.id);
        if (op.value.members) setMembers(g.id, memberIds(op.value.members), kind === 'add' ? 'add' : 'replace');
      } else throw new ScimError(400, `Unsupported change: ${op.op} ${path}`, 'invalidPath');
    }
    db.prepare("UPDATE groups SET source = 'scim' WHERE id = ?").run(g.id);
  });
  res.json(groupResource(groupRow(g.id)));
}));
scimApi.delete('/Groups/:id', wrap((req, res) => {
  const g = scimGroup(req.params.id);
  tx(() => {
    db.prepare('UPDATE groups SET parent_id = ? WHERE parent_id = ?').run(g.parent_id, g.id);
    db.prepare('DELETE FROM groups WHERE id = ?').run(g.id);
  });
  res.status(204).end();
}));
scimApi.use((_req, _res, next) => next(new ScimError(404, 'Not found')));
// errors in SCIM's own shape
scimApi.use((err, _req, res, _next) => {
  const status = err.status ?? (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).type('application/scim+json').json({ schemas: [ERROR], status: String(status), ...(err.scimType ? { scimType: err.scimType } : {}), detail: status >= 500 ? 'Internal error' : err.message });
});

// ---------------- tokens (System settings → Sign-in → Provisioning) ----------------
export const scimTokensApi = Router();
scimTokensApi.use(authenticate, requireAdmin);
const tokens = () => db.prepare('SELECT id, label, created_at, last_used_at FROM scim_tokens ORDER BY id DESC').all()
  .map((t) => ({ id: String(t.id), label: t.label, created: t.created_at, lastUsed: t.last_used_at }));
scimTokensApi.get('/', (_req, res) => res.json({ baseUrl: base(), tokens: tokens(),
  managed: { users: db.prepare("SELECT COUNT(*) AS n FROM users WHERE scim_external_id IS NOT NULL").get().n, groups: db.prepare("SELECT COUNT(*) AS n FROM groups WHERE source = 'scim'").get().n } }));
scimTokensApi.post('/', (req, res) => {
  const label = String(req.body?.label ?? '').trim().slice(0, 60);
  if (!label) throw new HttpError(400, '', { label: 'Name the token, e.g. "Okta".' });
  const token = `scim_${crypto.randomBytes(32).toString('base64url')}`;
  db.prepare('INSERT INTO scim_tokens (label, token_hash) VALUES (?, ?)').run(label, sha256(token));
  res.status(201).json({ token, baseUrl: base(), tokens: tokens() }); // the token is shown this once
});
scimTokensApi.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM scim_tokens WHERE id = ?').run(Number(req.params.id));
  res.json({ baseUrl: base(), tokens: tokens() });
});
