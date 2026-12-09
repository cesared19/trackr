import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { api } from './routes/api.js';
import { agile } from './routes/agile.js';
import { session } from './routes/session.js';
import { attachments } from './routes/attachments.js';
import { integrations } from './routes/integrations.js';
import { dashboards } from './routes/dashboards.js';
import { authenticate } from './auth.js';
import { sprintReport } from './reports.js';
import { wireNotifications } from './notify.js';

export function createApp() {
  wireNotifications();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use('/rest/auth/1', session);
  app.use('/rest/api/2', attachments);
  app.use('/rest/api/2', api);
  app.use('/rest', integrations);
  app.use('/rest', dashboards);
  // Jira's internal sprint-report path, kept for scripts that already call it
  app.get('/rest/greenhopper/1.0/rapid/charts/sprintreport', authenticate, (req, res) => res.json(sprintReport(req.query.sprintId)));
  app.use('/rest/api/latest', api);
  app.use('/rest/agile/1.0', agile);
  app.use('/rest', (_req, res) => res.status(404).json({ errorMessages: ['Not found'] }));

  // Serve the built web client in production
  const dist = path.resolve(import.meta.dirname, '../../client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get('/{*splat}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  // Errors use Jira's `{ errorMessages: [...] }` envelope
  app.use((err, _req, res, _next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ errorMessages: [status >= 500 ? 'Internal server error' : err.message] });
  });
  return app;
}
