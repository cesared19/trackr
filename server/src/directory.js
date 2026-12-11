// Keeps chosen Google Workspace groups in step with Trackr groups: their names and who is in them. Projects that give
// such a group a role then follow Google: someone added to the Google group gets access at the next sync, someone
// removed loses it. Uses the Admin SDK Directory API with a service account that a Workspace super-admin allows
// (domain-wide delegation) to read groups, acting as one of the domain's admins. Runs daily and on demand.
import crypto from 'node:crypto';
import { Router } from 'express';
import { db, tx, HttpError } from './db.js';
import { authenticate, requireAdmin, pickColor } from './auth.js';
import { seal, open } from './secretBox.js';
import { providerConfig } from './sso.js';

const SCOPE = 'https://www.googleapis.com/auth/admin.directory.group.readonly';
// TRACKR_TEST_GOOGLE_DIRECTORY points at a stand-in for Google's API, for Trackr's own tests only
const API = () => (process.env.TRACKR_TEST_GOOGLE_DIRECTORY || 'https://admin.googleapis.com').replace(/\/$/, '');
const DAY = 24 * 3600 * 1000;

function row() {
  const r = db.prepare("SELECT * FROM directory_sync WHERE id = 'google'").get();
  return { config: { enabled: false, adminEmail: '', customer: 'my_customer', ...(r ? JSON.parse(r.config) : {}) }, keyEnc: r?.key_enc ?? null,
    lastSyncAt: r?.last_sync_at ?? null, lastResult: r?.last_result ? JSON.parse(r.last_result) : null };
}
const key = () => { const k = row().keyEnc; return k ? JSON.parse(open(k)) : null; };
function save(patch) {
  const cur = row();
  const config = { ...cur.config, ...(patch.config ?? {}) };
  db.prepare(`INSERT INTO directory_sync (id, config, key_enc, last_sync_at, last_result) VALUES ('google', ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET config = excluded.config, key_enc = excluded.key_enc, last_sync_at = excluded.last_sync_at, last_result = excluded.last_result`)
    .run(JSON.stringify(config), patch.keyEnc !== undefined ? patch.keyEnc : cur.keyEnc,
      patch.lastSyncAt !== undefined ? patch.lastSyncAt : cur.lastSyncAt,
      patch.lastResult !== undefined ? JSON.stringify(patch.lastResult) : (cur.lastResult ? JSON.stringify(cur.lastResult) : null));
}

/** Checks a pasted service account key and keeps only what's needed. */
function parseKey(text) {
  let k;
  try { k = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new HttpError(400, '', { key: 'That isn\'t a JSON key file.' }); }
  if (k?.type !== 'service_account' || !k.client_email || !k.private_key) throw new HttpError(400, '', { key: 'Use the JSON key of a service account (it has "type": "service_account").' });
  try { crypto.createPrivateKey(k.private_key); } catch { throw new HttpError(400, '', { key: 'The key\'s private_key can\'t be read.' }); }
  return { client_email: k.client_email, private_key: k.private_key, client_id: k.client_id ?? null, token_uri: k.token_uri || 'https://oauth2.googleapis.com/token' };
}

/** An access token for the Directory API, acting as the configured admin (domain-wide delegation). */
async function accessToken(k, adminEmail) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: k.client_email, sub: adminEmail, scope: SCOPE, aud: k.token_uri, iat: now, exp: now + 3600 })}`;
  const assertion = `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), k.private_key).toString('base64url')}`;
  const res = await fetch(k.token_uri, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const hint = body.error === 'unauthorized_client'
      ? ' Check that a super-admin allowed this service account\'s client ID for the group read-only scope (Security → API controls → Domain-wide delegation).'
      : '';
    throw new Error(`Google refused the service account: ${String(body.error_description || body.error || res.status).replace(/\.$/, '')}.${hint}`);
  }
  return body.access_token;
}
async function* pages(token, path, params, listKey) {
  let pageToken;
  do {
    const u = new URL(`${API()}/admin/directory/v1/${path}`);
    for (const [k, v] of Object.entries({ ...params, maxResults: 200, ...(pageToken ? { pageToken } : {}) })) u.searchParams.set(k, v);
    const res = await fetch(u, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Google's Directory API answered ${res.status}: ${body.error?.message ?? 'no details'}`);
    for (const item of body[listKey] ?? []) yield item;
    pageToken = body.nextPageToken;
  } while (pageToken);
}
async function connect() {
  const { config } = row();
  const k = key();
  if (!k) throw new HttpError(400, '', { key: 'Add the service account key first.' });
  if (!config.adminEmail) throw new HttpError(400, '', { adminEmail: 'Name an administrator of your Google Workspace for Trackr to act as.' });
  return { token: await accessToken(k, config.adminEmail), config };
}
export async function listGoogleGroups() {
  const { token, config } = await connect();
  const out = [];
  for await (const g of pages(token, 'groups', { customer: config.customer || 'my_customer' }, 'groups')) {
    out.push({ id: g.id, email: g.email, name: g.name, description: g.description ?? '', directMembersCount: Number(g.directMembersCount ?? 0) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Runs one sync of every linked group. Returns a summary (also kept for the settings page). */
export async function syncGoogleGroups({ trigger = 'manual' } = {}) {
  const started = new Date().toISOString();
  const linked = db.prepare("SELECT * FROM groups WHERE source = 'google'").all();
  const result = { at: started, trigger, ok: true, groups: 0, added: 0, removed: 0, created: 0, notInTrackr: [], unlinked: [], error: null };
  try {
    if (!linked.length) throw new Error('No Google groups are linked yet.');
    const { token } = await connect();
    const google = new Map((await listGoogleGroups()).map((g) => [g.id, g]));
    const sso = providerConfig('google'); // "create accounts" and the user type for new people come from Google sign-in
    const missing = new Set();
    for (const g of linked) {
      const gg = google.get(g.source_id);
      if (!gg) { // gone from Google: keep the Trackr group (projects use it), but stop managing it
        db.prepare('UPDATE groups SET source = NULL, source_id = NULL WHERE id = ?').run(g.id);
        result.unlinked.push(g.name);
        continue;
      }
      // everyone in the group, through groups inside it too; people only, active
      const emails = new Set();
      for await (const m of pages(token, `groups/${encodeURIComponent(g.source_id)}/members`, { includeDerivedMembership: 'true' }, 'members')) {
        if (m.type === 'USER' && (m.status ?? 'ACTIVE') === 'ACTIVE' && m.email) emails.add(m.email.toLowerCase());
      }
      tx(() => {
        const want = new Set();
        for (const email of emails) {
          let u = db.prepare("SELECT * FROM users WHERE lower(email) = ? AND kind = 'person'").get(email)
            ?? db.prepare("SELECT u.* FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = 'google' AND lower(i.email) = ?").get(email);
          const domain = email.split('@')[1];
          if (!u && sso.autoCreate && sso.allowedDomains.includes(domain)) {
            const type = sso.userTypeId && db.prepare('SELECT 1 FROM user_types WHERE id = ?').get(Number(sso.userTypeId)) ? Number(sso.userTypeId) : null;
            const id = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role, avatar_color, user_type_id) VALUES (?, ?, '', 'member', ?, ?)")
              .run(email, email.split('@')[0], pickColor(email), type).lastInsertRowid);
            u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
            result.created++;
          }
          if (u) want.add(u.id); else missing.add(email);
        }
        const have = new Set(db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(g.id).map((r) => r.user_id));
        for (const id of want) if (!have.has(id)) { db.prepare('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)').run(g.id, id); result.added++; }
        for (const id of have) if (!want.has(id)) { db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(g.id, id); result.removed++; }
        // the name and description follow Google; a clash with a sibling's name keeps the old name
        const clash = db.prepare('SELECT 1 FROM groups WHERE name = ? COLLATE NOCASE AND parent_id IS ? AND id != ?').get(gg.name, g.parent_id, g.id);
        db.prepare('UPDATE groups SET name = ?, description = ?, source_email = ? WHERE id = ?').run(clash ? g.name : gg.name, gg.description ?? '', gg.email, g.id);
      });
      result.groups++;
    }
    result.notInTrackr = [...missing].sort().slice(0, 200);
  } catch (e) {
    result.ok = false;
    result.error = e.message || String(e);
  }
  save({ lastSyncAt: started, lastResult: result });
  return result;
}

// ---------------- System settings → Sign-in → Google groups (admins) ----------------
function describe() {
  const r = row();
  const k = r.keyEnc ? key() : null;
  return {
    ...r.config,
    serviceAccount: k ? { email: k.client_email, clientId: k.client_id } : null,
    scope: SCOPE,
    lastSyncAt: r.lastSyncAt, lastResult: r.lastResult,
    linked: db.prepare("SELECT * FROM groups WHERE source = 'google' ORDER BY name COLLATE NOCASE").all()
      .map((g) => ({ id: String(g.id), name: g.name, kind: g.kind, sourceId: g.source_id, email: g.source_email,
        members: db.prepare('SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?').get(g.id).n })),
  };
}
export const directoryApi = Router();
directoryApi.use(authenticate, requireAdmin);
directoryApi.get('/', (_req, res) => res.json(describe()));
directoryApi.put('/', (req, res) => {
  const b = req.body ?? {};
  const patch = { config: {} };
  if (b.key !== undefined && b.key !== '') patch.keyEnc = seal(JSON.stringify(parseKey(b.key)));
  if (b.removeKey) patch.keyEnc = null;
  if (b.adminEmail !== undefined) {
    const e = String(b.adminEmail).trim();
    if (e && !/^\S+@\S+\.\S+$/.test(e)) throw new HttpError(400, '', { adminEmail: 'Use an email address.' });
    patch.config.adminEmail = e;
  }
  if (b.customer !== undefined) patch.config.customer = String(b.customer).trim() || 'my_customer';
  if (b.enabled !== undefined) patch.config.enabled = !!b.enabled;
  save(patch);
  res.json(describe());
});
// the groups in Google, to choose from (also checks the connection)
directoryApi.get('/google-groups', async (_req, res) => {
  try { res.json({ groups: await listGoogleGroups() }); } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, e.message); // a setup problem to fix in Google, shown to the admin as is
  }
});
// link Google groups: to an existing Trackr group, or as a new one (kind and where it sits)
directoryApi.post('/links', (req, res) => {
  const links = Array.isArray(req.body?.links) ? req.body.links : [];
  tx(() => {
    for (const l of links) {
      if (!l.sourceId || !l.email) throw new HttpError(400, 'Each link needs the Google group.');
      if (db.prepare("SELECT 1 FROM groups WHERE source = 'google' AND source_id = ?").get(String(l.sourceId))) continue;
      if (l.groupId) {
        const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(Number(l.groupId));
        if (!g) throw new HttpError(404, 'Group not found.');
        db.prepare("UPDATE groups SET source = 'google', source_id = ?, source_email = ? WHERE id = ?").run(String(l.sourceId), String(l.email), g.id);
      } else {
        const kind = ['org', 'team', 'group'].includes(l.kind) ? l.kind : 'group';
        const parent = l.parentId ? db.prepare('SELECT * FROM groups WHERE id = ?').get(Number(l.parentId)) : null;
        if (parent && ({ org: 0, team: 1, group: 2 })[parent.kind] >= ({ org: 0, team: 1, group: 2 })[kind]) throw new HttpError(400, `A ${kind} can't sit in a ${parent.kind}.`);
        let name = String(l.name || l.email).slice(0, 120);
        for (let i = 2; db.prepare('SELECT 1 FROM groups WHERE name = ? COLLATE NOCASE AND parent_id IS ?').get(name, parent?.id ?? null); i++) name = `${String(l.name || l.email).slice(0, 110)} (${i})`;
        db.prepare("INSERT INTO groups (name, kind, parent_id, description, source, source_id, source_email) VALUES (?, ?, ?, '', 'google', ?, ?)")
          .run(name, kind, parent?.id ?? null, String(l.sourceId), String(l.email));
      }
    }
  });
  res.json(describe());
});
// stop syncing a group: it stays, with its people, as a hand-made group
directoryApi.delete('/links/:groupId', (req, res) => {
  db.prepare("UPDATE groups SET source = NULL, source_id = NULL WHERE id = ? AND source = 'google'").run(Number(req.params.groupId));
  res.json(describe());
});
directoryApi.post('/sync', async (_req, res) => {
  const result = await syncGoogleGroups({ trigger: 'manual' });
  res.json({ ...describe(), result }); // a failed run is reported in result (ok: false, error)
});

/** Daily sync, checked every hour (only when turned on). */
export function startDirectorySchedule() {
  const tick = () => {
    const r = row();
    if (!r.config.enabled || !r.keyEnc) return;
    if (r.lastSyncAt && Date.now() - Date.parse(r.lastSyncAt) < DAY) return;
    syncGoogleGroups({ trigger: 'daily' }).catch((e) => console.error('Google groups sync failed:', e));
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 3600_000).unref();
}
