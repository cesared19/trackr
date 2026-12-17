import http from 'node:http';
import { createApp } from './app.js';
import { startDirectorySchedule } from './directory.js';
import { startOutboxWorker, smtpConfigured } from './notify.js';
import { currentSetupCode } from './routes/setup.js';
import { startBuiltinCobord, stopBuiltinCobord } from './builtinCobord.js';
import { createDocsCollab } from './docsCollab.js';
import { startMailboxPoller } from './inboundEmail.js';
import { startAutomationSchedule } from './automation.js';
import { startAuditPruning } from './audit.js';
import { startDigest } from './notify.js';
import { startBuiltinSparky, stopBuiltinSparky } from './builtinSparky.js';

// Whiteboards start first, so the first request already finds them
// built-in co-bord reaches Trackr's Jira and Confluence APIs here, and writes links to it as relative ones
process.env.COBORD_TRACKR_INTERNAL_URL ??= `http://127.0.0.1:${Number(process.env.PORT) || 8080}`;
await startBuiltinCobord().catch((e) => console.error('Whiteboards (co-bord) could not start:', e));

const port = Number(process.env.PORT) || 8080;
const app = createApp();
startDirectorySchedule(); // Google groups: synced daily when turned on
const server = app.listen(port, () => {
  console.log(`Trackr API listening on http://localhost:${port}`);
  // test management (SparkyTC) starts in the background: Java takes a while, Trackr doesn't wait for it
  startBuiltinSparky({ port });
  startMailboxPoller(); // incoming email, when a mailbox is set
  startAutomationSchedule(); // scheduled automation rules
  startDigest(); // daily digest emails
  startAuditPruning(); // the audit log keeps TRACKR_AUDIT_DAYS (400) days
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
// real-time sockets: co-bord's (/collab, forwarded to its server) and Docs' live editing
const docsCollab = createDocsCollab();
server.on('upgrade', (req, socket, head) => {
  // anything but a WebSocket (Java's HTTP client asks plain-HTTP servers to switch to HTTP/2, "h2c") is answered as
  // the ordinary HTTP/1.1 request it also is
  if (String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    // Node has already ended this request's stream, without its body: read the Content-Length bytes and hand the
    // app a fresh request that carries them
    const res = new http.ServerResponse(req);
    res.shouldKeepAlive = false;
    res.assignSocket(socket);
    res.on('finish', () => { res.detachSocket(socket); socket.destroySoon(); });
    if (/chunked/i.test(req.headers['transfer-encoding'] || '')) {
      res.statusCode = 411;
      res.end('A request body must have a Content-Length');
      return;
    }
    const length = Number(req.headers['content-length']) || 0;
    let body = head?.length ? Buffer.from(head) : Buffer.alloc(0);
    const handle = () => {
      socket.removeListener('data', onData);
      const plain = new http.IncomingMessage(socket);
      Object.assign(plain, {
        method: req.method, url: req.url, headers: req.headers, rawHeaders: req.rawHeaders,
        httpVersion: req.httpVersion, httpVersionMajor: req.httpVersionMajor, httpVersionMinor: req.httpVersionMinor,
      });
      if (length) plain.push(body.subarray(0, length));
      plain.push(null);
      plain.complete = true;
      res.req = plain;
      app(plain, res);
    };
    const onData = (chunk) => {
      body = Buffer.concat([body, chunk]);
      if (body.length >= length) handle();
    };
    if (body.length >= length) handle();
    else socket.on('data', onData);
    return;
  }
  if (req.url.startsWith('/collab')) app.cobordProxy.upgrade(req, socket, head);
  else if (req.url.startsWith('/rest/docs/1.0/collab')) docsCollab.upgrade(req, socket, head);
  else socket.destroy();
});
startOutboxWorker();

// Docker stops the container with SIGTERM: boards being edited are saved before the process ends
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    server.close();
    await stopBuiltinSparky().catch((e) => console.error('Stopping SparkyTC failed:', e));
    await docsCollab.close().catch((e) => console.error('Saving pages being edited failed:', e));
    await stopBuiltinCobord().catch((e) => console.error('Saving whiteboards failed:', e));
    process.exit(0);
  });
}
