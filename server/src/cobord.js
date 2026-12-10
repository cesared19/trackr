// co-bord (whiteboards) inside Trackr. co-bord keeps its own server (Fastify, PostgreSQL, real-time Yjs);
// Trackr serves its client at /cobord/, forwards /api/* and the /collab WebSocket to it, and signs people in
// with a short-lived ticket signed with the secret both share:
//   co-bord's address   (COBORD_URL or System settings → Server), e.g. http://cobord:8080
//   sign-in secret      (COBORD_SSO_SECRET or the same screen), the same value as co-bord's TRACKR_SSO_SECRET
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import express, { Router } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { authenticate } from './auth.js';
import { HttpError } from './db.js';
import { getSetting } from './settings.js';

export const cobordUrl = () => (getSetting('cobordUrl') || '').replace(/\/$/, '');
export const cobordEnabled = () => Boolean(cobordUrl() && getSetting('cobordSsoSecret'));

/** The same format co-bord's routes/trackr.ts reads: base64url(JSON).base64url(HMAC-SHA256). */
export function makeTicket(secret, user, ttlMs = 60_000) {
  const payload = Buffer.from(JSON.stringify({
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
cobordApi.post('/session', authenticate, (req, res) => {
  if (!cobordEnabled()) throw new HttpError(404, 'Whiteboards (co-bord) is not set up on this server: an admin can connect it in System settings → Server.');
  const ticket = makeTicket(getSetting('cobordSsoSecret'), req.user);
  res.json({ url: `/api/auth/trackr?ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent(safeNext(req.body?.next))}` });
});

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
    if (!cobordUrl()) return res.status(503).json({ error: 'co-bord is not set up on this server.' });
    proxy(req, res, next);
  });
  return { upgrade: (req, socket, head) => (cobordUrl() ? proxy.upgrade(req, socket, head) : socket.destroy()) };
}
