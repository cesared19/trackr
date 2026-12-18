import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { api } from './routes/api.js';
import { filters } from './routes/filters.js';
import { agile } from './routes/agile.js';
import { session } from './routes/session.js';
import { attachments } from './routes/attachments.js';
import { integrations } from './routes/integrations.js';
import { dashboards } from './routes/dashboards.js';
import { v3 } from './routes/v3.js';
import { fieldsApi } from './routes/fieldsApi.js';
import { avatars } from './routes/avatars.js';
import { setup } from './routes/setup.js';
import { importer } from './routes/importer.js';
import { insights } from './insights/router.js';
import { docsApi } from './routes/docs.js';
import { wikiV1, wikiV2, wikiDownloads, wikiErrors } from './routes/wiki.js';
import { cobordApi, mountCobord } from './cobord.js';
import { sparkyApi, mountSparky } from './sparky.js';
import { stockApi, mountStock } from './stock.js';
import { sparkyImportApi } from './sparkyImport.js';
import { userTypesApi } from './userTypes.js';
import { authenticate } from './auth.js';
import { viewerScope } from './viewer.js';
import { enforceProjectAccess, accessApi } from './permissions.js';
import { groupsApi, jiraGroupsApi } from './groups.js';
import { ssoAuth, ssoCallback, ssoAppStart, signInAdmin } from './sso.js';
import { directoryApi } from './directory.js';
import { scimApi, scimTokensApi } from './scim.js';
import { invitationsApi, invitePublicApi } from './invitations.js';
import { sprintReport } from './reports.js';
import { wireNotifications } from './notify.js';
import { workflowApi } from './workflows.js';
import { securityApi, jiraSecurityApi } from './securityLevels.js';
import { inboundWebhook, inboundAdmin } from './inboundEmail.js';
import { automationApi, wireAutomation } from './automation.js';
import { auditTrail, auditApi } from './audit.js';
import { timelineApi } from './timeline.js';
import { bulkApi } from './bulk.js';
import { flowApi } from './flowReports.js';
import { notificationSchemeApi } from './notificationScheme.js';
import { projectSidebarApi } from './projectSidebar.js';
import { myAccount } from './myAccount.js';
import { searchApi } from './search.js';
import { publicUrl } from './issues.js';

/** Headers every answer carries. Routes that serve files set a stricter Content-Security-Policy of their own. */
function securityHeaders(_req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // nobody else may put Trackr in a frame (clickjacking); its own pages may (Whiteboards, Tests)
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  });
  // once Trackr is reached over HTTPS, browsers keep using HTTPS for it
  if (publicUrl().startsWith('https://')) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
}

export function createApp() {
  wireNotifications();
  wireAutomation();
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy on the same machine or network (Caddy in docker-compose, nginx…), the client's address
  // comes from X-Forwarded-For; a proxy anywhere else isn't believed.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(securityHeaders);
  app.use(auditTrail); // the audit log: watches admin changes and sign-ins (audit.js)
  // co-bord's API and real-time socket go straight through (before the body is parsed)
  app.cobordProxy = mountCobord(app);
  mountSparky(app); // SparkyTC's web client at /sparkytc, likewise
  mountStock(app);  // SparkStock's web client at /sparkstock, likewise
  app.use('/rest/import/1.0', importer); // Jira CSV import (its own, larger body limit)
  app.use('/rest/trackr/1.0/inbound-email', inboundWebhook); // mail services post raw messages here (inboundEmail.js)
  // strict: false accepts bare JSON strings, which some Jira endpoints take (e.g. POST .../watchers)
  app.use(express.json({ limit: '2mb', strict: false }));
  app.use(viewerScope);
  app.use('/rest', enforceProjectAccess); // per-project permissions for every issue, project, board and sprint path

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use(avatars);
  app.use('/rest/auth/1', invitePublicApi); // opening and accepting an invitation (no account yet)
  app.use('/rest/auth/1', ssoAuth);  // single sign-on: start, and swap the one-time code for a session
  app.use('/rest/auth/1', session);
  app.use('/rest/setup/1.0', setup); // first-run setup and server settings
  app.use('/rest/api/2', attachments);
  app.use('/rest/api/2', fieldsApi);
  app.use('/rest/api/2', filters);
  app.use('/rest/api/2', jiraGroupsApi);
  app.use('/rest/api/2', jiraSecurityApi); // GET /project/{key}/securitylevel
  app.use('/rest/api/2', api);
  app.use('/rest/api/3', attachments);
  app.use('/rest/api/3', fieldsApi);
  app.use('/rest/api/3', filters);
  app.use('/rest/api/3', jiraGroupsApi);
  app.use('/rest/api/3', jiraSecurityApi);
  app.use('/rest/api/3', v3);
  app.use('/rest', integrations);
  app.use('/rest', dashboards);
  // Jira's internal sprint-report path, kept for scripts that already call it
  app.get('/rest/greenhopper/1.0/rapid/charts/sprintreport', authenticate, (req, res) => res.json(sprintReport(req.query.sprintId)));
  app.use('/rest/api/latest', fieldsApi);
  app.use('/rest/api/latest', filters);
  app.use('/rest/api/latest', jiraGroupsApi);
  app.use('/rest/api/latest', jiraSecurityApi);
  app.use('/rest/api/latest', api);
  app.use('/rest/agile/1.0', agile);
  app.use('/rest/insights/1.0', insights); // ProDash, built in
  app.use('/rest/cobord/1.0', cobordApi);   // co-bord sign-in
  app.use('/rest/sparkytc/1.0/import', sparkyImportApi);
  app.use('/rest/sparkstock/1.0', stockApi); // Stock (SparkStock) sign-in
  app.use('/rest/sparkytc/1.0', sparkyApi); // SparkyTC (test management) sign-in and import
  app.use('/rest/trackr/1.0/sign-in', signInAdmin); // System settings → Sign-in
  app.use('/rest/trackr/1.0/invitations', invitationsApi); // inviting members and guests by email
  app.use('/rest/trackr/1.0/scim-tokens', scimTokensApi); // System settings → Sign-in → Provisioning
  app.use('/rest/trackr/1.0/directory', directoryApi); // Google Workspace groups kept in step with Trackr groups
  app.use('/rest/trackr/1.0/groups', groupsApi); // orgs, teams and groups of people
  app.use('/rest/trackr/1.0/incoming-email', inboundAdmin); // System settings → Incoming email
  app.use('/rest/trackr/1.0/audit', auditApi); // System settings → Audit log, and a project's own
  app.use('/rest/trackr/1.0/search', searchApi); // one search box for everything
  app.use('/rest/trackr/1.0/bulk', bulkApi); // changing many issues at once
  app.use('/rest/trackr/1.0', myAccount); // Profile → Security: password, sign-ins, signing out elsewhere
  app.use('/rest/trackr/1.0', projectSidebarApi); // the project sidebar: features, shortcuts, linked Whiteboards and Tests
  app.use('/rest/trackr/1.0', notificationSchemeApi); // who hears about what, per project
  app.use('/rest/trackr/1.0', flowApi); // cumulative flow and control chart
  app.use('/rest/trackr/1.0', timelineApi); // a project's epics and issues on a time bar
  app.use('/rest/trackr/1.0', automationApi); // project automation rules
  app.use('/rest/trackr/1.0', securityApi); // issue security levels
  app.use('/rest/trackr/1.0', workflowApi); // project workflows: statuses and transitions
  app.use('/rest/trackr/1.0', accessApi); // project access level and members
  app.use('/rest/trackr/1.0/user-types', userTypesApi); // which parts of Trackr each kind of person sees
  app.use('/rest/docs/1.0', docsApi);      // Docs (Trackr's Confluence)
  // Confluence's own REST API on the same data, at Confluence Cloud's paths, with Confluence's error shapes
  app.use('/wiki/rest/api', wikiV1, (_req, res) => res.status(404).json({ statusCode: 404, message: 'Not found' }), wikiErrors(1));
  app.use('/wiki/api/v2', wikiV2, (_req, res) => res.status(404).json({ errors: [{ status: 404, code: 'NOT_FOUND', title: 'Not found' }] }), wikiErrors(2));
  app.use('/wiki', wikiDownloads);
  app.use('/rest', (_req, res) => res.status(404).json({ errorMessages: ['Not found'] }));
  // where Google (or another provider) sends people back after they sign in
  app.get('/auth/callback/:provider', ssoCallback);
  app.use('/scim/v2', scimApi); // SCIM 2.0: Okta, Microsoft Entra… create, update and deactivate people and groups
  app.get('/auth/sso/:provider/app', ssoAppStart); // the apps start signing in here, in the system browser

  // Serve the built web client in production
  const dist = path.resolve(import.meta.dirname, '../../client/dist');
  if (fs.existsSync(dist)) {
    // Trackr's own pages run only Trackr's scripts: its files, and the inline ones of index.html by their hash (read
    // from the build, so it follows every rebuild). Should something ever slip a script into a page, it won't run.
    const page = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    const hashes = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
    const ownPolicy = `frame-ancestors 'self'; object-src 'none'; base-uri 'self'; script-src 'self' ${hashes.join(' ')}`.trim();
    const own = (_req, res, next) => { res.set('Content-Security-Policy', ownPolicy); next(); };
    app.use(own, express.static(dist));
    app.get('/{*splat}', own, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  // Errors use Jira's `{ errorMessages: [...] }` envelope
  app.use((err, _req, res, _next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({
      errorMessages: status >= 500 ? ['Internal server error'] : err.errors && !err.message ? [] : [err.message],
      errors: (status < 500 && err.errors) || {},
    });
  });
  return app;
}
