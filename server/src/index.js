import { createApp } from './app.js';
import { startOutboxWorker, smtpConfigured } from './notify.js';
import { currentSetupCode } from './routes/setup.js';
import { startBuiltinCobord, stopBuiltinCobord } from './builtinCobord.js';

// Whiteboards start first, so the first request already finds them
await startBuiltinCobord().catch((e) => console.error('Whiteboards (co-bord) could not start:', e));

const port = Number(process.env.PORT) || 8080;
const app = createApp();
const server = app.listen(port, () => {
  console.log(`Trackr API listening on http://localhost:${port}`);
  if (!smtpConfigured()) console.log('Email: no mail server set; notification emails will be logged instead of sent.');
  const code = currentSetupCode();
  if (code) {
    console.log('');
    console.log('  Trackr is not set up yet. Open it in your browser to finish setup (/setup).');
    console.log(`  Setup code: ${code}`);
    console.log('  (Not needed in a browser on this same machine.)');
    console.log('');
  }
});
// co-bord's real-time socket (/collab) is upgraded here and forwarded to its server
server.on('upgrade', (req, socket, head) => {
  if (req.url.startsWith('/collab')) app.cobordProxy.upgrade(req, socket, head);
});
startOutboxWorker();

// Docker stops the container with SIGTERM: boards being edited are saved before the process ends
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    server.close();
    await stopBuiltinCobord().catch((e) => console.error('Saving whiteboards failed:', e));
    process.exit(0);
  });
}
