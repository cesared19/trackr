// The audit log: who changed what in Trackr's administration and permissions, and who signed in.
//
// Recorded: sign-ins (password, single sign-on, and failed attempts) and sign-outs; people (added, changed, roles,
// deactivated) and SCIM provisioning; user types and groups; project creation, settings, deletion, access, members,
// permissions, workflows, fields and screens, security levels and automation rules; Docs space access and page
// restrictions; invitations; server, sign-in, incoming email and Google group settings; API, SCIM and feed tokens;
// webhooks; imports; and deleted issues and spaces. Secret values are never written down, only that they changed.
//
// One middleware sees every request: when a change it knows succeeds (or a sign-in fails), it adds a line with the
// person, their address, what they did and to what. Trackr admins see the whole log (System settings → Audit log,
// with filters and CSV); project admins see their project's lines (Project settings → Audit log). Lines older than
// TRACKR_AUDIT_DAYS (default 400) are removed.
import { Router } from 'express';
import { db, now } from './db.js';
import { authenticate } from './auth.js';
import { can } from './permissions.js';
import { HttpError } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY,
  at         TEXT NOT NULL,
  actor_id   INTEGER,
  actor_name TEXT NOT NULL DEFAULT '',
  ip         TEXT NOT NULL DEFAULT '',
  category   TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT NOT NULL DEFAULT '',
  project_id INTEGER,
  details    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_log(project_id, at);
`);

export const CATEGORIES = ['Sign-in', 'People', 'Groups', 'Projects', 'Permissions', 'Workflows', 'Fields', 'Automation', 'Docs', 'Settings', 'Tokens', 'Issues', 'Imports'];
const SECRET = /secret|password|passwd|token|api_?key|private_?key|credential|serviceAccount|smtpUrl|imapUrl|^key$/i; // values never written down

/** Adds a line. `who` is the acting user row (or null), `req` gives the address. */
export function audit(req, who, { category, action, target = '', projectId = null, details = '' }) {
  db.prepare('INSERT INTO audit_log (at, actor_id, actor_name, ip, category, action, target, project_id, details) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(now(), who?.id ?? null, who ? `${who.display_name}${who.email ? ` <${who.email}>` : ''}` : (req?.auditActor ?? 'Not signed in'), req?.ip ?? '',
      category, action, String(target).slice(0, 300), projectId, typeof details === 'string' ? details.slice(0, 2000) : JSON.stringify(details).slice(0, 2000));
}

// ---------------- what's worth a line ----------------
const projectBy = (ref) => (ref ? db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(String(ref), Number(ref) || -1) : null);
const userName = (id) => { const u = db.prepare('SELECT display_name, email FROM users WHERE id = ?').get(Number(id)); return u ? `${u.display_name} <${u.email}>` : `user ${id}`; };
const groupName = (id) => db.prepare('SELECT name FROM groups WHERE id = ?').get(Number(id))?.name ?? `group ${id}`;
const keysOf = (b) => Object.keys(b ?? {}).map((k) => (SECRET.test(k) ? `${k} (secret)` : k)).join(', ');
const show = (b, keys) => keys.filter((k) => b?.[k] !== undefined).map((k) => `${k}: ${SECRET.test(k) ? '(changed)' : JSON.stringify(b[k])}`).join(', ');
const P = '(?:2|3|latest)';

// [method, path pattern, category, (req, m, res) => { action, target?, project? (key or id), details? } | null, before?]
// `before` runs when the request arrives, for what won't exist afterwards (a deleted issue's summary).
const RULES = [
  ['POST', /^\/rest\/auth\/1\/session$/, 'Sign-in', (req, m, res) => (res.statusCode < 400
    ? { action: 'Signed in with a password', target: res.locals.auditBody?.user?.emailAddress ?? req.body?.email, actorFrom: res.locals.auditBody?.user }
    : res.statusCode === 401 ? { action: 'Failed to sign in (wrong email or password)', target: String(req.body?.email ?? req.body?.username ?? ''), failure: true }
      : res.statusCode === 429 ? { action: 'Sign-in blocked (too many wrong passwords)', target: String(req.body?.email ?? req.body?.username ?? ''), failure: true }
        : res.statusCode === 403 ? { action: 'Password sign-in refused (single sign-on required)', target: String(req.body?.email ?? req.body?.username ?? ''), failure: true } : null)],
  ['POST', /^\/rest\/auth\/1\/sso\/exchange$/, 'Sign-in', (req, m, res) => (res.statusCode < 400 ? { action: 'Signed in with single sign-on', target: res.locals.auditBody?.user?.emailAddress, actorFrom: res.locals.auditBody?.user } : null)],
  ['DELETE', /^\/rest\/auth\/1\/session$/, 'Sign-in', () => ({ action: 'Signed out' })],
  ['PUT', /^\/rest\/trackr\/1\.0\/myself\/password$/, 'Sign-in', (req, m, res) => (res.statusCode < 400 ? { action: 'Changed their password', target: req.user?.email } : null)],
  ['POST', /^\/rest\/trackr\/1\.0\/myself\/sign-out-others$/, 'Sign-in', (req, m, res) => ({ action: 'Signed out their other sign-ins', target: req.user?.email, details: `${res.locals.auditBody?.signedOut ?? 0} ended` })],
  ['POST', /^\/rest\/auth\/1\/register$/, 'People', (req, m, res) => ({ action: 'Signed up', target: req.body?.email, actorFrom: res.locals.auditBody?.user })],
  ['POST', /^\/rest\/auth\/1\/invitations\/[^/]+\/accept$/, 'People', (req, m, res) => ({ action: 'Joined from an invitation', target: res.locals.auditBody?.user?.emailAddress, actorFrom: res.locals.auditBody?.user })],
  // people
  ['POST', new RegExp(`^/rest/api/${P}/user$`), 'People', (req) => ({ action: 'Added a person', target: req.body?.emailAddress, details: show(req.body, ['displayName', 'role', 'userTypeId']) })],
  ['PUT', new RegExp(`^/rest/api/${P}/user/(\\d+)$`), 'People', (req, m) => ({ action: Number(m[1]) === req.user?.id && !('role' in (req.body ?? {})) && !('active' in (req.body ?? {})) ? 'Changed their own profile' : 'Changed a person', target: userName(m[1]), details: show(req.body, ['displayName', 'emailAddress', 'role', 'active', 'userTypeId', 'password']) })],
  [/^(PUT|DELETE)$/, new RegExp(`^/rest/api/${P}/user/(\\d+)/avatar$`), 'People', (req, m) => ({ action: req.method === 'PUT' ? 'Changed a person\'s photo' : 'Removed a person\'s photo', target: userName(m[1]) })],
  [/^(POST|PUT|PATCH|DELETE)$/, /^\/scim\/v2\/(Users|Groups)(?:\/([^/]+))?$/, 'People', (req, m) => ({ action: `SCIM ${req.method} ${m[1]}`, target: m[2] ? (m[1] === 'Users' ? userName(m[2]) : groupName(m[2])) : (req.body?.userName ?? req.body?.displayName ?? ''), scim: true })],
  [/^(POST|PUT|DELETE)$/, /^\/rest\/trackr\/1\.0\/user-types(?:\/(\d+))?$/, 'People', (req, m) => ({ action: `${{ POST: 'Added', PUT: 'Changed', DELETE: 'Deleted' }[req.method]} a user type`, target: req.body?.name ?? `type ${m[1]}`, details: show(req.body, ['features', 'allFeatures', 'isDefault']) })],
  // groups
  ['POST', /^\/rest\/trackr\/1\.0\/groups$/, 'Groups', (req) => ({ action: 'Added a group', target: req.body?.name, details: show(req.body, ['kind', 'parentId']) })],
  ['PUT', /^\/rest\/trackr\/1\.0\/groups\/(\d+)$/, 'Groups', (req, m) => ({ action: 'Changed a group', target: groupName(m[1]), details: show(req.body, ['name', 'kind', 'parentId']) })],
  ['DELETE', /^\/rest\/trackr\/1\.0\/groups\/(\d+)$/, 'Groups', (req, m) => ({ action: 'Deleted a group', target: m.name }), (req, m) => ({ name: groupName(m[1]) })],
  ['PUT', /^\/rest\/trackr\/1\.0\/groups\/(\d+)\/members\/(\d+)$/, 'Groups', (req, m) => ({ action: `Added ${userName(m[2])} to a group`, target: groupName(m[1]) })],
  ['DELETE', /^\/rest\/trackr\/1\.0\/groups\/(\d+)\/members\/(\d+)$/, 'Groups', (req, m) => ({ action: `Removed ${userName(m[2])} from a group`, target: groupName(m[1]) })],
  [/^(POST|PUT|DELETE)$/, /^\/rest\/trackr\/1\.0\/directory(?:\/.*)?$/, 'Groups', (req) => ({ action: `Changed Google group sync (${req.path.split('/').pop() || 'settings'})`, details: keysOf(req.body) })],
  // projects
  ['POST', new RegExp(`^/rest/api/${P}/project$`), 'Projects', (req) => ({ action: 'Created a project', target: req.body?.key, project: req.body?.key, details: show(req.body, ['name', 'access', 'projectTypeKey']) })],
  ['PUT', new RegExp(`^/rest/api/${P}/project/([^/]+)$`), 'Projects', (req, m) => ({ action: 'Changed project details', target: m[1], project: m[1], details: show(req.body, ['name', 'key', 'leadAccountId', 'description', 'projectTypeKey']) })],
  ['DELETE', new RegExp(`^/rest/api/${P}/project/([^/]+)$`), 'Projects', (req, m) => ({ action: 'Deleted a project', target: `${m[1]} (${m.name})` }), (req, m) => ({ name: projectBy(m[1])?.name })],
  ['PUT', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/access$/, 'Permissions', (req, m) => ({ action: `Made the project ${req.body?.access}`, target: m[1], project: m[1] })],
  ['PUT', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/access\/members\/(\d+)$/, 'Permissions', (req, m) => ({ action: `Gave ${userName(m[2])} the ${req.body?.role} role`, target: m[1], project: m[1] })],
  ['DELETE', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/access\/members\/(\d+)$/, 'Permissions', (req, m) => ({ action: `Removed ${userName(m[2])} from the project`, target: m[1], project: m[1] })],
  ['PUT', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/access\/groups\/(\d+)$/, 'Permissions', (req, m) => ({ action: `Gave the group ${groupName(m[2])} the ${req.body?.role} role`, target: m[1], project: m[1] })],
  ['DELETE', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/access\/groups\/(\d+)$/, 'Permissions', (req, m) => ({ action: `Removed the group ${groupName(m[2])} from the project`, target: m[1], project: m[1] })],
  ['PUT', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/permissions$/, 'Permissions', (req, m) => ({ action: 'Changed the project\'s permissions', target: m[1], project: m[1], details: [...Object.entries(req.body?.permissions ?? {}).map(([k, v]) => `${k}: ${v}`), ...Object.entries(req.body?.grants ?? {}).map(([k, v]) => `${k} also for: ${[].concat(v).join(' ') || 'nobody'}`)].join(', ') })],
  [/^(POST|PUT|DELETE)$/, /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/security-levels(?:\/(\d+))?$/, 'Permissions', (req, m) => ({ action: `${{ POST: 'Added', PUT: 'Changed', DELETE: 'Deleted' }[req.method]} a security level`, target: m[1], project: m[1], details: show(req.body, ['name', 'isDefault', 'members']) })],
  [/^(PUT|DELETE)$/, /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/workflow$/, 'Workflows', (req, m) => ({ action: req.method === 'PUT' ? `Saved the workflow${req.body?.issueType ? ` for ${req.body.issueType}` : ''}` : `Reset the workflow${req.query.issueType ? ` for ${req.query.issueType}` : ''}`, target: m[1], project: m[1], details: req.method === 'PUT' ? `${req.body?.statuses?.length ?? 0} statuses, ${req.body?.transitions?.length ?? 0} transitions` : '' })],
  [/^(POST|PUT|DELETE)$/, /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/automation(?:\/(\d+))?(\/run)?$/, 'Automation', (req, m) => ({ action: m[3] ? 'Ran an automation rule' : `${{ POST: 'Added', PUT: 'Changed', DELETE: 'Deleted' }[req.method]} an automation rule`, target: m[1], project: m[1], details: show(req.body, ['name', 'enabled', 'trigger', 'condition', 'actions', 'issueKey']) })],
  ['PUT', new RegExp(`^/rest/api/${P}/project/([^/]+)/fieldconfig$`), 'Fields', (req, m) => ({ action: `Changed the ${[req.body?.fields && 'fields', req.body?.screens && 'Create screen', req.body?.editScreens && 'Issue screen'].filter(Boolean).join(', ')}`, target: m[1], project: m[1] })],
  [/^(POST|PUT|DELETE)$/, new RegExp(`^/rest/api/${P}/project/([^/]+)/customfield(?:/(\\d+))?$`), 'Fields', (req, m) => ({ action: `${{ POST: 'Added', PUT: 'Changed', DELETE: 'Deleted' }[req.method]} a project field`, target: m[1], project: m[1], details: show(req.body, ['name', 'type', 'required']) })],
  ['PUT', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/notifications$/, 'Projects', (req, m) => ({ action: req.body?.reset ? 'Reset the notification settings' : 'Changed the notification settings', target: m[1], project: m[1],
    details: Object.entries(req.body?.events ?? {}).map(([e, l]) => `${e}: ${[].concat(l).join(' ')}`).join('; ') })],
  ['PUT', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/sidebar$/, 'Projects', (req, m, res) => ({ action: 'Changed the project sidebar', target: m[1], project: m[1],
    details: `hidden: ${res.locals.auditBody?.hidden?.join(', ') || 'none'}; shortcuts: ${res.locals.auditBody?.shortcuts?.map((x) => x.name).join(', ') || 'none'}` })],
  ['PUT', /^\/rest\/trackr\/1\.0\/project\/([^/]+)\/tools$/, 'Projects', (req, m, res) => ({ action: 'Linked the project\'s tools', target: m[1], project: m[1],
    details: `whiteboards: ${res.locals.auditBody?.whiteboards?.projectId ?? 'none'}; tests: ${res.locals.auditBody?.tests?.code ?? 'none'}` })],
  // Docs
  [/^(PUT|DELETE)$/, /^\/rest\/docs\/1\.0\/spaces\/([^/]+)\/access(?:\/(members|groups)\/(\d+))?$/, 'Docs', (req, m) => ({
    action: !m[2] ? `Made the space ${req.body?.access}` : req.method === 'PUT' ? `Gave ${m[2] === 'members' ? userName(m[3]) : `the group ${groupName(m[3])}`} the ${req.body?.role} role` : `Removed ${m[2] === 'members' ? userName(m[3]) : `the group ${groupName(m[3])}`} from the space`,
    target: `space ${m[1]}` })],
  ['DELETE', /^\/rest\/docs\/1\.0\/spaces\/([^/]+)$/, 'Docs', (req, m) => ({ action: 'Deleted a space', target: `space ${m[1]}` })],
  ['PUT', /^\/rest\/docs\/1\.0\/pages\/(\d+)\/restrictions$/, 'Docs', (req, m) => ({ action: 'Changed page restrictions', target: `page ${m[1]} (${db.prepare('SELECT title FROM doc_pages WHERE id = ?').get(Number(m[1]))?.title ?? ''})`, details: `view: ${req.body?.view?.length ?? 0} people, edit: ${req.body?.edit?.length ?? 0} people` })],
  // invitations
  ['POST', /^\/rest\/trackr\/1\.0\/invitations$/, 'People', (req, m, res) => ({ action: `Invited ${req.body?.kind === 'member' ? 'members' : 'guests'}`, target: (res.locals.auditBody?.sent ?? []).map((s) => s.email).join(', '), details: show(req.body, ['projects', 'spaces', 'groupIds', 'userTypeId']) })],
  ['POST', /^\/rest\/trackr\/1\.0\/invitations\/(\d+)\/resend$/, 'People', (req, m, res) => ({ action: 'Sent an invitation again', target: res.locals.auditBody?.email ?? `invitation ${m[1]}` })],
  ['DELETE', /^\/rest\/trackr\/1\.0\/invitations\/(\d+)$/, 'People', (req, m) => ({ action: 'Withdrew an invitation', target: `invitation ${m[1]}` })],
  // settings
  ['PUT', /^\/rest\/setup\/1\.0\/settings$/, 'Settings', (req) => ({ action: 'Changed server settings', details: keysOf(req.body) })],
  ['POST', /^\/rest\/setup\/1\.0$/, 'Settings', (req, m, res) => ({ action: 'Set the server up', target: req.body?.admin?.email, actorFrom: res.locals.auditBody?.user })],
  [/^(PUT|DELETE)$/, /^\/rest\/trackr\/1\.0\/sign-in\/(.+)$/, 'Settings', (req, m) => ({ action: `Changed sign-in settings (${m[1].split('/')[0]})`, target: m[1], details: keysOf(req.body) })],
  [/^(POST|PUT|DELETE)$/, /^\/rest\/trackr\/1\.0\/incoming-email(?:\/(.+))?$/, 'Settings', (req, m) => (m[1] === 'check' ? null : { action: `Changed incoming email (${m[1] ?? 'settings'})`, target: decodeURIComponent(m[1] ?? ''), details: keysOf(req.body) })],
  // tokens and webhooks
  ['POST', /^\/rest\/api\/2\/myself\/tokens$/, 'Tokens', (req) => ({ action: 'Made an API token', target: req.body?.label ?? req.body?.name ?? '' })],
  ['DELETE', /^\/rest\/api\/2\/myself\/tokens\/(\d+)$/, 'Tokens', (req, m) => ({ action: 'Revoked an API token', target: `token ${m[1]}` })],
  [/^(POST|DELETE)$/, /^\/rest\/trackr\/1\.0\/scim-tokens(?:\/(\d+))?$/, 'Tokens', (req, m) => ({ action: req.method === 'POST' ? 'Made a SCIM token' : 'Revoked a SCIM token', target: req.body?.name ?? (m[1] ? `token ${m[1]}` : '') })],
  ['POST', /^\/rest\/docs\/1\.0\/feed-token$/, 'Tokens', () => ({ action: 'Made a new feed address' })],
  [/^(POST|PUT|DELETE)$/, /^\/rest\/webhooks\/1\.0\/webhook(?:\/(\d+))?$/, 'Tokens', (req, m) => ({ action: `${{ POST: 'Added', PUT: 'Changed', DELETE: 'Deleted' }[req.method]} a webhook`, target: req.body?.url ?? req.body?.name ?? (m[1] ? `webhook ${m[1]}` : '') })],
  // deletions and imports
  ['POST', /^\/rest\/trackr\/1\.0\/bulk$/, 'Issues', (req, m, res) => {
    const r = res.locals.auditBody;
    if (!r || !r.changed) return null;
    const verb = { edit: 'Changed', transition: 'Moved through the workflow', move: `Moved to ${req.body?.project}`, delete: 'Deleted', watch: 'Watched', unwatch: 'Stopped watching' }[r.action] ?? r.action;
    return { action: `${verb}: ${r.changed} issue${r.changed === 1 ? '' : 's'} in bulk`, target: r.results.filter((x) => x.ok && !x.skipped).map((x) => (x.newKey ? `${x.key} → ${x.newKey}` : x.key)).join(', '),
      details: [r.action === 'edit' ? `fields: ${Object.keys(req.body?.fields ?? {}).join(', ')}` : '', r.action === 'transition' ? `to ${req.body?.status}` : '', r.failed ? `${r.failed} not changed` : ''].filter(Boolean).join('; ') };
  }],
  ['DELETE', new RegExp(`^/rest/api/${P}/issue/([A-Za-z][A-Za-z0-9_]*-\\d+)$`), 'Issues', (req, m) => ({ action: 'Deleted an issue', target: `${m[1].toUpperCase()}: ${m.name ?? ''}`, project: m[1].split('-')[0] }), (req, m) => ({ name: db.prepare('SELECT summary FROM issues WHERE key = ? COLLATE NOCASE').get(m[1])?.summary })],
  [/^POST$/, /^\/rest\/(?:import\/1\.0|sparkytc\/1\.0\/import|cobord\/1\.0\/import)(?:\/.*)?$/, 'Imports', (req) => (/preview|check|analy/i.test(req.path) ? null : { action: `Imported (${req.path.split('/').slice(2, 4).join(' ')})` })],
];

/** Express middleware: watches each request and writes a line for the ones in RULES. Put it before the routes. */
export function auditTrail(req, res, next) {
  const path = req.originalUrl.split('?')[0].replace(/(.)\/+$/, '$1');
  const rule = RULES.find(([method, pattern]) => (method instanceof RegExp ? method.test(req.method) : method === req.method) && pattern.test(path));
  if (!rule) return next();
  const m = path.match(rule[1]);
  try { if (rule[4]) Object.assign(m, rule[4](req, m) ?? {}); } catch { /* best effort */ }
  const json = res.json.bind(res);
  res.json = (body) => { res.locals.auditBody = body; return json(body); };
  res.on('finish', () => {
    try {
      const failedSignIn = rule[2] === 'Sign-in' && res.statusCode >= 400;
      if (res.statusCode >= 400 && !failedSignIn) return;
      const entry = rule[3](req, m, res);
      if (!entry) return;
      const actor = req.user ?? (entry.actorFrom?.accountId ? db.prepare('SELECT * FROM users WHERE id = ?').get(Number(entry.actorFrom.accountId)) : null);
      if (entry.scim) req.auditActor = 'SCIM provisioning';
      const project = projectBy(entry.project);
      audit(req, actor, { category: rule[2], action: entry.action, target: entry.target ?? '', projectId: project?.id ?? null, details: entry.details ?? '' });
    } catch (e) { console.error('[audit]', e.message); }
  });
  next();
}

/** Lines older than TRACKR_AUDIT_DAYS (default 400) go, once a day. */
export function pruneAudit() {
  const days = Number(process.env.TRACKR_AUDIT_DAYS) || 400;
  db.prepare('DELETE FROM audit_log WHERE at < ?').run(new Date(Date.now() - days * 864e5).toISOString());
}
let pruner = null;
export function startAuditPruning() {
  if (pruner || process.env.NODE_ENV === 'test') return;
  pruneAudit();
  pruner = setInterval(pruneAudit, 864e5);
  pruner.unref?.();
}

// ---------------- reading it: /rest/trackr/1.0/audit ----------------
export const auditApi = Router();
auditApi.use(authenticate);
const serialize = (r) => ({
  id: String(r.id), at: r.at, actor: r.actor_name, actorId: r.actor_id ? String(r.actor_id) : null, ip: r.ip, category: r.category,
  action: r.action, target: r.target, project: r.project_id ? db.prepare('SELECT key FROM projects WHERE id = ?').get(r.project_id)?.key ?? null : null, details: r.details,
});
/**
 * ?category, ?q (any text), ?actor (account id), ?from, ?to (dates), ?project (KEY: what project admins may see),
 * ?before (id, for the next page), ?limit, ?format=csv.
 */
auditApi.get('/', (req, res) => {
  const where = [];
  const args = [];
  if (req.query.project) {
    const p = projectBy(String(req.query.project));
    if (!p || !can(req.user, p, 'admin')) throw new HttpError(404, `No project could be found with key '${req.query.project}'.`);
    where.push('project_id = ?'); args.push(p.id);
  } else if (req.user.role !== 'admin') throw new HttpError(403, 'Only Trackr administrators see the whole audit log; project admins see their project\'s in its settings.');
  if (req.query.category) { where.push('category = ?'); args.push(String(req.query.category)); }
  if (req.query.actor) { where.push('actor_id = ?'); args.push(Number(req.query.actor)); }
  if (req.query.from) { where.push('at >= ?'); args.push(String(req.query.from)); }
  if (req.query.to) { where.push('at < ?'); args.push(new Date(Date.parse(String(req.query.to)) + 864e5).toISOString()); }
  if (req.query.q) {
    where.push("(action LIKE ? ESCAPE '\\' OR target LIKE ? ESCAPE '\\' OR actor_name LIKE ? ESCAPE '\\' OR details LIKE ? ESCAPE '\\' OR ip LIKE ? ESCAPE '\\')");
    const l = `%${String(req.query.q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    args.push(l, l, l, l, l);
  }
  if (req.query.before) { where.push('id < ?'); args.push(Number(req.query.before)); }
  const csv = req.query.format === 'csv';
  const limit = csv ? 50_000 : Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const rows = db.prepare(`SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`).all(...args, limit + 1);
  const more = rows.length > limit;
  const lines = rows.slice(0, limit).map(serialize);
  if (csv) {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    res.type('text/csv').set('content-disposition', `attachment; filename="trackr-audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(['When,Who,Address,Category,Action,Target,Project,Details', ...lines.map((l) => [l.at, l.actor, l.ip, l.category, l.action, l.target, l.project, l.details].map(q).join(','))].join('\n'));
  }
  res.json({ entries: lines, more, nextBefore: more ? lines.at(-1).id : null, categories: CATEGORIES });
});
