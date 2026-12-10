import { createApp } from './app.js';
import { startOutboxWorker, smtpConfigured } from './notify.js';

const port = Number(process.env.PORT) || 8080;
const app = createApp();
const server = app.listen(port, () => {
  console.log(`Trackr API listening on http://localhost:${port}`);
  if (!smtpConfigured()) console.log('Email: SMTP_URL not set; notification emails will be logged instead of sent.');
});
// co-bord's real-time socket (/collab) is upgraded here and forwarded to its server
if (app.cobordProxy) server.on('upgrade', (req, socket, head) => {
  if (req.url.startsWith('/collab')) app.cobordProxy.upgrade(req, socket, head);
});
startOutboxWorker();
