// SparkyTC (test management) inside Trackr: its web client is forwarded at /sparkytc (builtinSparky.js runs it),
// people are signed in with a one-minute ticket (the same format as Whiteboards'), and admins can copy in the data
// of a SparkyTC server that ran on its own (sparkyImport.js).
import { Router } from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { authenticate } from './auth.js';
import { requireFeature } from './userTypes.js';
import { HttpError, db } from './db.js';
import { can } from './permissions.js';
import { makeTicket } from './cobord.js';
import { builtinSparky, sparkyState } from './builtinSparky.js';

const safeNext = (next) => (typeof next === 'string' && next.startsWith('/sparkytc/') && !next.includes('\\') && !next.startsWith('/sparkytc/sso') ? next : '/sparkytc/');

export const sparkyApi = Router();
sparkyApi.get('/config', authenticate, (_req, res) => {
  const s = sparkyState();
  res.json({ status: s.status, enabled: s.status === 'ready', reason: s.reason, error: s.error });
});
// The web app opens the returned address (in the Tests frame) to sign in to SparkyTC
sparkyApi.post('/session', authenticate, requireFeature('tests'), (req, res) => {
  const r = builtinSparky();
  if (!r) throw new HttpError(503, sparkyState().status === 'starting' ? 'Test management is starting, try again in a moment.' : 'Test management (SparkyTC) is not running on this server.');
  if (req.user.kind === 'app') throw new HttpError(403, 'App accounts cannot sign in to SparkyTC.');
  const ticket = makeTicket(r.secret, req.user, undefined, { projects: testsAccess(req.user) });
  res.json({ url: `/sparkytc/sso?ticket=${encodeURIComponent(ticket)}&next=${encodeURIComponent(safeNext(req.body?.next))}` });
});

/**
 * The Tests projects someone may open, from Trackr's projects linked to one: everyone who can see the project reads its
 * test cases and runs tests; editing test cases takes the project's "Create, edit and delete test cases" permission.
 * Tests replaces their projects with these each time they open it, so it has no users or access of its own to manage.
 */
export function testsAccess(user) {
  return db.prepare('SELECT * FROM projects WHERE tests_project_code IS NOT NULL').all()
    .filter((p) => can(user, p, 'browse'))
    .map((p) => ({ code: p.tests_project_code, canEditTestCases: can(user, p, 'manageTestCases') }));
}

const STARTING = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Starting…</title>
<meta http-equiv="refresh" content="4"><body style="font:15px system-ui;display:grid;place-items:center;height:90vh;color:#50536a">
<p>Test management is starting. This page reloads by itself.</p>`;

export function mountSparky(app) {
  const proxy = createProxyMiddleware({
    target: 'http://127.0.0.1',
    router: () => builtinSparky()?.clientUrl,
    changeOrigin: false,
    xfwd: true,
    on: { error: (_err, _req, res) => { if (res.writeHead && !res.headersSent) { res.writeHead(502, { 'content-type': 'text/plain' }); res.end("SparkyTC's web client can't be reached."); } } },
  });
  app.use((req, res, next) => {
    if (req.url !== '/sparkytc' && !req.url.startsWith('/sparkytc/') && !req.url.startsWith('/sparkytc?')) return next();
    if (!builtinSparky()) {
      const s = sparkyState();
      if (s.status === 'starting' || s.status === 'importing') return res.status(503).set('retry-after', '5').type('html').send(STARTING);
      return res.status(404).type('text').send(s.error ? `Test management (SparkyTC) could not start: ${s.error}` : 'Test management (SparkyTC) is not part of this server.');
    }
    if (req.url === '/sparkytc') req.url = '/sparkytc/';
    return proxy(req, res, next);
  });
}
