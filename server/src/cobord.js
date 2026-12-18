// co-bord (whiteboards) inside Trackr. Normally co-bord runs in this same process (builtinCobord.js) on a
// private local port. Trackr serves its client at /cobord/, forwards /api/* and the /collab WebSocket to it,
// and signs people in with a short-lived ticket signed with a secret both share.
// A separate co-bord server can be used instead (COBORD_URL, or System settings → Server when not built in):
//   co-bord's address   e.g. http://cobord:8080
//   sign-in secret      (COBORD_SSO_SECRET), the same value as co-bord's TRACKR_SSO_SECRET
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import express, { Router } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { authenticate, requireAdmin, trustActAs } from './auth.js';
import { requireFeature } from './userTypes.js';
import { db, DATA_DIR, HttpError } from './db.js';
import { getSetting } from './settings.js';
import { builtinCobord } from './builtinCobord.js';

export const cobordUrl = () => builtinCobord()?.url ?? (getSetting('cobordUrl') || '').replace(/\/$/, '');
const ssoSecret = () => builtinCobord()?.secret ?? getSetting('cobordSsoSecret');
// the built-in whiteboards call Trackr as the person using them (auth.js); a co-bord elsewhere uses its own accounts
trustActAs(() => builtinCobord()?.secret ?? null);
export const cobordSecret = ssoSecret;
export const cobordEnabled = () => Boolean(cobordUrl() && ssoSecret());

/** The same format co-bord's routes/trackr.ts reads: base64url(JSON).base64url(HMAC-SHA256). */
export function makeTicket(secret, user, ttlMs = 60_000, extra = {}) {
  const payload = Buffer.from(JSON.stringify({
    ...extra,
    sub: String(user.id), email: user.email, name: user.display_name, admin: user.role === 'admin',
    exp: Date.now() + ttlMs, nonce: crypto.randomBytes(12).toString('base64url'),
  })).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

const safeNext = (next) => (typeof next === 'string' && next.startsWith('/cobord/') && !next.includes('\\') ? next : '/cobord/');

export const cobordApi = Router();
cobordApi.get('/config', authenticate, (_req, res) => res.json({ enabled: cobordEnabled() }));
// The web app opens the returned address (in the Whiteboards frame) to sign in to co-bord
cobordApi.post('/session', authenticate, requireFeature('whiteboards'), (req, res) => {
  if (!cobordEnabled()) throw new HttpError(404, 'Whiteboards (co-bord) is not set up on this server: an admin can connect it in System settings → Server.');
  const ticket = makeTicket(ssoSecret(), req.user);
  res.json({ url: `/api/auth/trackr?ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent(safeNext(req.body?.next))}` });
});

// ---- Copying boards from another co-bord into the built-in one (System settings → Import from co-bord) ----
// The co-bord that ran beside Trackr before Whiteboards were built in (kept by docker-compose.yml's
// "previous-whiteboards" profile until its boards are copied): reached with the sign-in secret it shared.
const previous = () => (process.env.PREVIOUS_COBORD_URL && process.env.PREVIOUS_COBORD_SSO_SECRET
  ? { url: process.env.PREVIOUS_COBORD_URL.replace(/\/+$/, ''), ticketSecret: process.env.PREVIOUS_COBORD_SSO_SECRET } : null);
const previousDone = () => path.join(DATA_DIR, 'cobord', 'previous-imported');
let job = null; // { state: running|done|failed, source, progress, error, startedAt, finishedAt }
const person = (u) => ({ sub: String(u.id), email: u.email, name: u.display_name, admin: u.role === 'admin' });

cobordApi.get('/import', authenticate, requireAdmin, async (_req, res) => {
  const p = previous();
  let previousReachable = false;
  if (p && builtinCobord()) {
    previousReachable = await fetch(`${p.url}/api/health`, { signal: AbortSignal.timeout(2500) }).then((r) => r.ok, () => false);
  }
  res.json({
    builtin: !!builtinCobord(),
    previous: p ? { reachable: previousReachable, imported: fs.existsSync(previousDone()) } : null,
    job,
  });
});

cobordApi.post('/import', authenticate, requireAdmin, (req, res) => {
  const cobord = builtinCobord();
  if (!cobord) throw new HttpError(400, "Whiteboards aren't built in on this server, so there's nothing to copy boards into.");
  if (job?.state === 'running') throw new HttpError(409, 'Boards are being copied already.');
  const b = req.body ?? {};
  let source;
  if (b.source === 'previous') {
    source = previous();
    if (!source) throw new HttpError(400, 'There are no boards from a previous version on this server.');
  } else {
    const errors = {};
    if (!/^https?:\/\/[^\s/?#]+\/?$/i.test(String(b.url ?? '').trim())) errors.url = 'Use the address you open co-bord at, like https://boards.example.com.';
    if (!b.username) errors.username = 'Enter the username of an admin on that co-bord.';
    if (!b.password) errors.password = 'Enter the password.';
    if (Object.keys(errors).length) throw new HttpError(400, '', errors);
    source = { url: String(b.url).trim(), username: String(b.username), password: String(b.password) };
  }
  const people = db.prepare("SELECT * FROM users WHERE kind = 'person'").all().map(person);
  job = { state: 'running', source: b.source === 'previous' ? 'previous' : source.url, progress: null, error: null, startedAt: new Date().toISOString() };
  const current = job;
  cobord.importBoards(source, { actor: person(req.user), people, onProgress: (p) => { current.progress = p; } })
    .then((p) => {
      Object.assign(current, { state: 'done', progress: p, finishedAt: new Date().toISOString() });
      if (b.source === 'previous') fs.writeFileSync(previousDone(), new Date().toISOString());
    })
    .catch((e) => {
      if (!(e?.constructor?.name === 'SourceError')) console.error('Copying boards failed:', e);
      Object.assign(current, { state: 'failed', error: e?.constructor?.name === 'SourceError' ? e.message : `Copying stopped: ${e.message}`, finishedAt: new Date().toISOString() });
    });
  res.status(202).json({ job });
});

/**
 * co-bord's own account paths, never reached through Trackr's address: its first-run setup (which would make whoever
 * calls it an admin while co-bord has no users), and, for the built-in co-bord, where everyone signs in with Trackr,
 * its password sign-in, password changes and accounts made by hand. co-bord refuses them too inside Trackr.
 */
function closedThroughTrackr(req) {
  const p = req.url.split('?')[0].replace(/\/+$/, '');
  if (p === '/api/setup' && req.method !== 'GET') return true;
  if (!builtinCobord()) return false;
  return (p === '/api/auth/login' || p === '/api/account/password' || /^\/api\/users\/[^/]+\/password$/.test(p) || (p === '/api/users' && req.method === 'POST'));
}

/** Mounts the proxy (before body parsing, so request bodies stream through) and co-bord's client. */
export function mountCobord(app) {
  const dist = path.resolve(import.meta.dirname, '../../cobord/client/dist');
  // links co-bord writes (Jira issues, notifications, guest links) without the /cobord prefix
  app.get('/boards/{*rest}', (req, res) => res.redirect(302, `/whiteboards${req.originalUrl}`)); // inside Trackr's shell
  app.get('/g/{*rest}', (req, res) => res.redirect(302, `/cobord${req.originalUrl}`)); // guests: co-bord alone
  if (fs.existsSync(dist)) {
    app.use('/cobord', express.static(dist, { index: false, maxAge: '1h' }));
    app.get(['/cobord', '/cobord/{*rest}'], (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  const forCobord = (p) => p.startsWith('/api/') || p === '/collab' || p.startsWith('/collab?');
  // co-bord's address is read on every request, so connecting it in the setup screen needs no restart
  const proxy = createProxyMiddleware({
    target: 'http://127.0.0.1',
    router: () => cobordUrl(),
    ws: true,
    changeOrigin: false, // co-bord checks that a socket's Origin matches its Host
    xfwd: true,
    on: { error: (_err, _req, res) => { if (res.writeHead && !res.headersSent) { res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: "co-bord's server can't be reached." })); } } },
  });
  app.use((req, res, next) => {
    if (!forCobord(req.url)) return next();
    if (closedThroughTrackr(req)) return res.status(404).json({ error: 'Not found' });
    if (!cobordUrl()) return res.status(503).json({ error: 'co-bord is not set up on this server.' });
    proxy(req, res, next);
  });
  return { upgrade: (req, socket, head) => (cobordUrl() ? proxy.upgrade(req, socket, head) : socket.destroy()) };
}
