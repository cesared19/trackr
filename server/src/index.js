import { createApp } from './app.js';
import { startOutboxWorker, smtpConfigured } from './notify.js';

const port = Number(process.env.PORT) || 8080;
createApp().listen(port, () => {
  console.log(`Trackr API listening on http://localhost:${port}`);
  if (!smtpConfigured()) console.log('Email: SMTP_URL not set; notification emails will be logged instead of sent.');
});
startOutboxWorker();
