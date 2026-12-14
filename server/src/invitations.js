// Inviting people by email, as members or as guests. An invitation carries what the person will get: their user type,
// groups and roles in projects, the same controls as for anyone with an account. A guest gets nothing else: unlike
// members they don't see open or limited projects by default (permissions.js). Trackr admins invite anyone with
// anything; a project's admins invite guests to the projects they run.
// The link (/invite/<token>, valid 7 days) is emailed; only its SHA-256 is kept. Accepting makes the account, with a
// password or with Google (sso.js, when the Google account has the invited address).
import crypto from 'node:crypto';
import { Router } from 'express';
import { db, tx, HttpError } from './db.js';
import { authenticate, hashPassword, createSession, pickColor } from './auth.js';
import { publicUrl, serializeUser } from './issues.js';
import { serializeMe, guestTypeId } from './userTypes.js';
import { can } from './permissions.js';
import { getSetting } from './settings.js';
import { queueEmail, smtpConfigured } from './notify.js';
import { enabledProviders } from './sso.js';
import { canViewSpace, canAdminSpace, SPACE_ROLES } from './docs.js';

const DAYS = 7;
const ROLES = ['viewer', 'member', 'admin'];
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const isAdmin = (u) => u.role === 'admin';
const projectRow = (ref) => db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(String(ref ?? ''), Number(ref) || -1);
const status = (i) => (i.accepted_at ? 'accepted' : i.revoked_at ? 'revoked' : Date.parse(i.expires_at) < Date.now() ? 'expired' : 'pending');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function serializeInvitation(i, viewer) {
  const projects = JSON.parse(i.projects).map((p) => {
    const row = db.prepare('SELECT key, name FROM projects WHERE id = ?').get(p.projectId);
    return row && { key: row.key, name: row.name, role: p.role };
  }).filter(Boolean);
  const spaces = JSON.parse(i.spaces ?? '[]').map((sp) => {
    const row = db.prepare('SELECT key, name FROM doc_spaces WHERE id = ?').get(sp.spaceId);
    return row && { key: row.key, name: row.name, role: sp.role };
  }).filter(Boolean);
  const groups = JSON.parse(i.group_ids).map((id) => db.prepare('SELECT id, name, kind FROM groups WHERE id = ?').get(id))
    .filter(Boolean).map((g) => ({ id: String(g.id), name: g.name, kind: g.kind }));
  const type = i.user_type_id && db.prepare('SELECT id, name FROM user_types WHERE id = ?').get(i.user_type_id);
  return {
    id: String(i.id), email: i.email, kind: i.kind, status: status(i), message: i.message,
    projects, spaces, groups, userType: type ? { id: String(type.id), name: type.name } : null,
    invitedBy: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(i.invited_by)),
    created: i.created_at, expires: i.expires_at, accepted: i.accepted_at,
    user: i.user_id ? serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(i.user_id)) : null,
    canManage: isAdmin(viewer) || i.invited_by === viewer.id,
  };
}

/** Reads and checks what an invitation gives: Trackr admins may give anything; project admins, guests in their projects. */
function readGrant(b, user) {
  const kind = b.kind === 'member' ? 'member' : 'guest';
  const projects = [];
  for (const p of Array.isArray(b.projects) ? b.projects : []) {
    const row = projectRow(p.key ?? p.projectId ?? p.id);
    if (!row || !can(user, row, 'browse')) throw new HttpError(400, '', { projects: `No project could be found with key '${p.key ?? p.projectId}'.` });
    if (!ROLES.includes(p.role)) throw new HttpError(400, '', { projects: 'Each project needs a role: viewer, member or admin.' });
    if (!can(user, row, 'admin')) throw new HttpError(403, `Only ${row.key}'s admins can invite people to it.`);
    if (!projects.some((x) => x.projectId === row.id)) projects.push({ projectId: row.id, role: p.role });
  }
  // Docs spaces, each with a role (viewer, editor, admin): by their admins
  const spaces = [];
  for (const sp of Array.isArray(b.spaces) ? b.spaces : []) {
    const row = db.prepare('SELECT * FROM doc_spaces WHERE key = ? OR id = ?').get(String(sp.key ?? ''), Number(sp.key ?? sp.spaceId) || -1);
    if (!row || !canViewSpace(user, row)) throw new HttpError(400, '', { spaces: `No space with the key ${sp.key ?? sp.spaceId}.` });
    if (!SPACE_ROLES.includes(sp.role)) throw new HttpError(400, '', { spaces: 'Each space needs a role: viewer, editor or admin.' });
    if (!canAdminSpace(user, row)) throw new HttpError(403, `Only ${row.name}'s admins can invite people to it.`);
    if (!spaces.some((x) => x.spaceId === row.id)) spaces.push({ spaceId: row.id, role: sp.role });
  }
  const groupIds = [...new Set((Array.isArray(b.groupIds) ? b.groupIds : []).map(Number))];
  for (const id of groupIds) if (!db.prepare('SELECT 1 FROM groups WHERE id = ?').get(id)) throw new HttpError(400, '', { groupIds: 'A group could not be found.' });
  let userTypeId = b.userTypeId ? Number(b.userTypeId) : null;
  if (userTypeId && !db.prepare('SELECT 1 FROM user_types WHERE id = ?').get(userTypeId)) throw new HttpError(400, '', { userTypeId: 'That user type could not be found.' });
  if (!isAdmin(user)) {
    // a project admin can bring outsiders into the projects they run, nothing wider
    if (kind !== 'guest') throw new HttpError(403, 'Only Trackr admins can invite members; project admins invite guests.');
    if (groupIds.length || userTypeId) throw new HttpError(403, 'Only Trackr admins choose user types and groups.');
    if (!projects.length && !spaces.length) throw new HttpError(400, '', { projects: 'Choose at least one of your projects or spaces to invite them to.' });
    userTypeId = null;
  }
  if (kind === 'guest' && !projects.length && !groupIds.length && !spaces.length) {
    throw new HttpError(400, '', { projects: 'A guest only sees what they are given: choose a project, a space or a group.' });
  }
  return { kind, projects, spaces, groupIds, userTypeId, message: String(b.message ?? '').trim().slice(0, 1000) };
}

function sendInvitation(inv, token) {
  const link = `${publicUrl()}/invite/${token}`;
  const site = getSetting('siteName') || 'Trackr';
  const by = db.prepare('SELECT display_name FROM users WHERE id = ?').get(inv.invited_by)?.display_name ?? 'Someone';
  const projects = [...JSON.parse(inv.projects).map((p) => db.prepare('SELECT name FROM projects WHERE id = ?').get(p.projectId)?.name),
    ...JSON.parse(inv.spaces ?? '[]').map((sp) => db.prepare('SELECT name FROM doc_spaces WHERE id = ?').get(sp.spaceId)?.name)].filter(Boolean);
  const what = projects.length ? ` to work on ${projects.join(', ')}` : '';
  const text = `${by} invited you to ${site}${what}${inv.kind === 'guest' ? ' as a guest' : ''}.\n\n${inv.message ? `"${inv.message}"\n\n` : ''}`
    + `Accept the invitation: ${link}\n\nThe link works for ${DAYS} days. If you weren't expecting it, you can ignore this email.`;
  const html = `<div style="font:15px/1.5 system-ui,sans-serif;color:#1d1d2c;max-width:520px">
<p><strong>${esc(by)}</strong> invited you to <strong>${esc(site)}</strong>${esc(what)}${inv.kind === 'guest' ? ' as a guest' : ''}.</p>
${inv.message ? `<blockquote style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #c9cad8;color:#50536a">${esc(inv.message)}</blockquote>` : ''}
<p><a href="${esc(link)}" style="display:inline-block;padding:10px 18px;background:#4c3fd1;color:#fff;border-radius:8px;text-decoration:none;font-weight:600">Accept the invitation</a></p>
<p style="color:#6b6e82;font-size:13px">The link works for ${DAYS} days. If you weren't expecting it, you can ignore this email.</p></div>`;
  queueEmail(inv.email, { subject: `${by} invited you to ${site}`, text, html });
  return link;
}

function issue(email, grant, user) {
  const token = crypto.randomBytes(32).toString('base64url');
  // a new invitation to the same address replaces a pending one
  db.prepare("UPDATE invitations SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE lower(email) = lower(?) AND accepted_at IS NULL AND revoked_at IS NULL").run(email);
  const id = Number(db.prepare(`INSERT INTO invitations (email, token_hash, kind, user_type_id, projects, group_ids, message, invited_by, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(email, sha256(token), grant.kind, grant.userTypeId, JSON.stringify(grant.projects), JSON.stringify(grant.groupIds),
    grant.message, user.id, new Date(Date.now() + DAYS * 86400_000).toISOString()).lastInsertRowid);
  db.prepare('UPDATE invitations SET spaces = ? WHERE id = ?').run(JSON.stringify(grant.spaces ?? []), id);
  const inv = db.prepare('SELECT * FROM invitations WHERE id = ?').get(id);
  return { inv, link: sendInvitation(inv, token) };
}

export const invitationsApi = Router();
invitationsApi.use(authenticate);

// invitations this person can see: all for Trackr admins; the ones they sent for anyone else
invitationsApi.get('/', (req, res) => {
  const rows = db.prepare(`SELECT * FROM invitations WHERE (? OR invited_by = ?)
    AND (accepted_at IS NULL OR accepted_at > ?) ORDER BY id DESC LIMIT 200`).all(isAdmin(req.user) ? 1 : 0, req.user.id, new Date(Date.now() - 30 * 86400_000).toISOString());
  res.json({ invitations: rows.filter((r) => !r.revoked_at).map((r) => serializeInvitation(r, req.user)), emailConfigured: smtpConfigured() });
});

invitationsApi.post('/', (req, res) => {
  const b = req.body ?? {};
  const grant = readGrant(b, req.user);
  const emails = [...new Set([].concat(b.emails ?? b.email ?? []).flatMap((e) => String(e).split(/[\s,;]+/)).map((e) => e.trim()).filter(Boolean))];
  if (!emails.length) throw new HttpError(400, '', { emails: 'Enter an email address.' });
  if (emails.length > 50) throw new HttpError(400, '', { emails: 'Invite at most 50 people at once.' });
  const sent = [], skipped = [];
  tx(() => {
    for (const email of emails) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { skipped.push({ email, reason: "isn't an email address" }); continue; }
      const existing = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
      if (existing) {
        skipped.push({ email, reason: existing.active ? 'already has an account: give them access in the project or group instead' : 'has a deactivated account: reactivate it in People' });
        continue;
      }
      const { inv, link } = issue(email, grant, req.user);
      // the link itself is shown to Trackr admins (to pass it on without email); anyone else relies on the email
      sent.push({ ...serializeInvitation(inv, req.user), ...(isAdmin(req.user) ? { link } : {}) });
    }
  });
  if (!sent.length) throw new HttpError(400, `Nobody was invited: ${skipped.map((s) => `${s.email} ${s.reason}`).join('; ')}.`);
  res.status(201).json({ sent, skipped, emailConfigured: smtpConfigured() });
});

const manageable = (req) => {
  const i = db.prepare('SELECT * FROM invitations WHERE id = ?').get(Number(req.params.id));
  if (!i || (!isAdmin(req.user) && i.invited_by !== req.user.id)) throw new HttpError(404, 'Invitation not found.');
  if (i.accepted_at) throw new HttpError(409, 'This invitation was already accepted.');
  return i;
};
invitationsApi.post('/:id/resend', (req, res) => {
  const old = manageable(req);
  const grant = { kind: old.kind, projects: JSON.parse(old.projects), spaces: JSON.parse(old.spaces ?? '[]'), groupIds: JSON.parse(old.group_ids), userTypeId: old.user_type_id, message: old.message };
  const { inv, link } = tx(() => issue(old.email, grant, db.prepare('SELECT * FROM users WHERE id = ?').get(old.invited_by) ?? req.user));
  res.json({ ...serializeInvitation(inv, req.user), ...(isAdmin(req.user) ? { link } : {}) });
});
invitationsApi.delete('/:id', (req, res) => {
  const i = manageable(req);
  db.prepare("UPDATE invitations SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(i.id);
  res.status(204).end();
});

// ---------------- accepting (no account yet) ----------------
/** The invitation a link's token names, if it can still be used. */
export function openInvitation(token) {
  const i = token && db.prepare('SELECT * FROM invitations WHERE token_hash = ?').get(sha256(token));
  if (!i) throw new HttpError(404, "This invitation link isn't valid. Ask the person who invited you for a new one.");
  const s = status(i);
  if (s === 'accepted') throw new HttpError(409, 'This invitation was already accepted. Sign in instead.');
  if (s === 'revoked') throw new HttpError(410, 'This invitation was withdrawn, or replaced by a newer one. Use the latest email, or ask for a new one.');
  if (s === 'expired') throw new HttpError(410, 'This invitation has expired. Ask the person who invited you to send it again.');
  return i;
}

/** Makes the account an invitation describes (inside a transaction): type, guest flag, project roles and groups. */
export function acceptInvitation(inv, { displayName, passwordHash = '' }) {
  if (db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?)').get(inv.email)) throw new HttpError(409, 'There is already an account with this email. Sign in instead.');
  const typeId = inv.user_type_id ?? (inv.kind === 'guest' ? guestTypeId() : null);
  const id = Number(db.prepare(`INSERT INTO users (email, display_name, password_hash, role, avatar_color, user_type_id, is_guest, invited_by)
    VALUES (?, ?, ?, 'member', ?, ?, ?, ?)`).run(inv.email, displayName, passwordHash, pickColor(inv.email), typeId, inv.kind === 'guest' ? 1 : 0, inv.invited_by).lastInsertRowid);
  for (const p of JSON.parse(inv.projects)) {
    if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(p.projectId)) continue; // deleted since
    db.prepare('INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)').run(p.projectId, id, p.role);
  }
  for (const sp of JSON.parse(inv.spaces ?? '[]')) {
    if (db.prepare('SELECT 1 FROM doc_spaces WHERE id = ?').get(sp.spaceId)) db.prepare('INSERT OR IGNORE INTO doc_space_members (space_id, user_id, role) VALUES (?, ?, ?)').run(sp.spaceId, id, sp.role);
  }
  for (const g of JSON.parse(inv.group_ids)) {
    const grp = db.prepare('SELECT * FROM groups WHERE id = ?').get(g);
    if (grp && !grp.source) db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)').run(g, id);
  }
  db.prepare("UPDATE invitations SET accepted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), user_id = ? WHERE id = ?").run(id, inv.id);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

export const invitePublicApi = Router();
invitePublicApi.get('/invitations/:token', (req, res) => {
  const i = openInvitation(req.params.token);
  const by = db.prepare('SELECT display_name FROM users WHERE id = ?').get(i.invited_by)?.display_name ?? null;
  res.json({
    email: i.email, kind: i.kind, invitedBy: by, message: i.message, siteName: getSetting('siteName') || 'Trackr', expires: i.expires_at,
    projects: [...JSON.parse(i.projects).map((p) => db.prepare('SELECT name FROM projects WHERE id = ?').get(p.projectId)?.name),
      ...JSON.parse(i.spaces ?? '[]').map((sp) => db.prepare('SELECT name FROM doc_spaces WHERE id = ?').get(sp.spaceId)?.name)].filter(Boolean),
    sso: enabledProviders(),
  });
});
invitePublicApi.post('/invitations/:token/accept', (req, res) => {
  const displayName = String(req.body?.displayName ?? '').trim().slice(0, 120);
  const password = String(req.body?.password ?? '');
  const errors = {};
  if (!displayName) errors.displayName = 'Enter your name.';
  if (password.length < 8) errors.password = 'Use at least 8 characters.';
  if (Object.keys(errors).length) throw new HttpError(400, '', errors);
  const user = tx(() => acceptInvitation(openInvitation(req.params.token), { displayName, passwordHash: hashPassword(password) }));
  res.status(201).json({ session: { name: 'token', value: createSession(user.id) }, user: serializeMe(user) });
});
