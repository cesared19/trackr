// Stock (SparkStock) inside Trackr: its web client is forwarded at /sparkstock (builtinStock.js runs it), and people
// are signed in with a one-minute ticket, as for Tests. Who sees it is a part of user types ("Stock").
import { Router } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { authenticate } from './auth.js';
import { requireFeature } from './userTypes.js';
import { HttpError } from './db.js';
import { makeTicket } from './cobord.js';
import { builtinSparky } from './builtinSparky.js';
import { builtinStock, stockState } from './builtinStock.js';

const safeNext = (next) => (typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') && !next.startsWith('/sso') ? next : '/');

export const stockApi = Router();
stockApi.get('/config', authenticate, (_req, res) => {
  const s = stockState();
  res.json({ status: s.status, enabled: s.status === 'ready', reason: s.reason, error: s.error });
});
// The web app opens the returned address (in the Stock frame) to sign in to SparkStock
stockApi.post('/session', authenticate, requireFeature('stock'), (req, res) => {
  const sparky = builtinSparky();
  if (!builtinStock() || !sparky) throw new HttpError(503, stockState().status === 'starting' ? 'Stock is starting, try again in a moment.' : 'Stock (SparkStock) is not running on this server.');
  if (req.user.kind === 'app') throw new HttpError(403, 'App accounts cannot sign in to Stock.');
  const ticket = makeTicket(sparky.secret, req.user);
  res.json({ url: `/sparkstock/sso?ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent(safeNext(req.body?.next))}` });
});

const STARTING = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Starting…</title>
<meta http-equiv="refresh" content="4"><body style="font:15px system-ui;display:grid;place-items:center;height:90vh;color:#50536a">
<p>Stock is starting. This page reloads by itself.</p>`;

export function mountStock(app) {
  const proxy = createProxyMiddleware({
    target: 'http://127.0.0.1',
    router: () => builtinStock()?.clientUrl,
    changeOrigin: false,
    xfwd: true,
    on: { error: (_err, _req, res) => { if (res.writeHead && !res.headersSent) { res.writeHead(502, { 'content-type': 'text/plain' }); res.end("SparkStock's web client can't be reached."); } } },
  });
  app.use((req, res, next) => {
    // /sparkstock.data is where its React Router app loads the data of its home page
    if (req.url !== '/sparkstock' && !req.url.startsWith('/sparkstock/') && !req.url.startsWith('/sparkstock?') && !/^\/sparkstock\.data(\?|$)/.test(req.url)) return next();
    if (!builtinStock()) {
      const s = stockState();
      if (s.status === 'starting') return res.status(503).set('retry-after', '5').type('html').send(STARTING);
      return res.status(404).type('text').send(s.error ? `Stock (SparkStock) could not start: ${s.error}` : 'Stock (SparkStock) is not part of this server.');
    }
    if (req.url === '/sparkstock') req.url = '/sparkstock/';
    // its React Router app asks for the home page's data at /sparkstock.data but only matches it as /sparkstock/.data
    else if (req.url.startsWith('/sparkstock.data')) req.url = `/sparkstock/.data${req.url.slice('/sparkstock.data'.length)}`;
    return proxy(req, res, next);
  });
}
