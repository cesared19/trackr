// co-bord (whiteboards) inside Trackr. co-bord keeps its own server (Fastify, PostgreSQL, real-time Yjs);
// Trackr serves its client at /cobord/, forwards /api/* and the /collab WebSocket to it, and signs people in
// with a short-lived ticket signed with the secret both share:
//   COBORD_URL=http://cobord:8080      where Trackr's server reaches co-bord's server
//   COBORD_SSO_SECRET=<long random>    the same value as co-bord's TRACKR_SSO_SECRET
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import express, { Router } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { authenticate } from './auth.js';
import { HttpError } from './db.js';

const cobordUrl = () => (process.env.COBORD_URL || '').replace(/\/$/, '');
export const cobordEnabled = () => Boolean(cobordUrl() && process.env.COBORD_SSO_SECRET);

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
  if (!cobordEnabled()) throw new HttpError(404, 'co-bord is not set up on this server (COBORD_URL and COBORD_SSO_SECRET).');
  const ticket = makeTicket(process.env.COBORD_SSO_SECRET, req.user);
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
  if (!cobordUrl()) {
    app.use(['/api', '/collab'], (_req, res) => res.status(503).json({ error: 'co-bord is not set up on this server.' }));
    return null;
  }
  const proxy = createProxyMiddleware({
    target: cobordUrl(),
    ws: true,
    changeOrigin: false, // co-bord checks that a socket's Origin matches its Host
    xfwd: true,
    pathFilter: (p) => p.startsWith('/api/') || p === '/collab' || p.startsWith('/collab?'),
    on: { error: (_err, _req, res) => { if (res.writeHead && !res.headersSent) { res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: "co-bord's server can't be reached." })); } } },
  });
  app.use(proxy);
  return proxy;
}
