// Whiteboards built in: co-bord runs inside this process, with its database embedded (PGlite) and kept in
// DATA_DIR/cobord next to Trackr's own. Nothing to install, connect or keep in step.
// Set COBORD_URL to use a separate co-bord server instead, or TRACKR_COBORD=off to turn Whiteboards off.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DATA_DIR } from './db.js';
import { getSetting } from './settings.js';

const ENTRY = path.resolve(import.meta.dirname, '../../cobord/server/dist/embedded.js');
let running = null;

/** The built-in co-bord while it runs: { url, secret, unsavedBoards }. */
export const builtinCobord = () => running;
/** Whether this server can run co-bord itself (it was built with it). */
export const builtinAvailable = () => fs.existsSync(ENTRY) && process.env.TRACKR_COBORD !== 'off';

export async function startBuiltinCobord() {
  if (process.env.COBORD_URL || !builtinAvailable()) return null;
  const dataDir = path.join(DATA_DIR, 'cobord');
  fs.mkdirSync(dataDir, { recursive: true });
  // the ticket secret never leaves this server; made once and kept with co-bord's data
  const keyFile = path.join(dataDir, 'trackr-sso.key');
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const secret = fs.readFileSync(keyFile, 'utf8').trim();
  const { startEmbedded } = await import(pathToFileURL(ENTRY).href);
  const started = Date.now();
  const cobord = await startEmbedded({
    dataDir,
    trackrSsoSecret: secret,
    publicUrl: getSetting('appUrl') || undefined,
    // over HTTPS (APP_URL or System settings → Server), co-bord's sign-in cookie is only ever sent encrypted
    cookieSecure: process.env.COOKIE_SECURE === 'true' || (process.env.COOKIE_SECURE !== 'false' && String(getSetting('appUrl') ?? '').startsWith('https://')),
    encryptionKey: process.env.ENCRYPTION_KEY || undefined,
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
    maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 500,
  });
  running = { url: cobord.url, secret, unsavedBoards: cobord.unsavedBoards, importBoards: cobord.importBoards, close: cobord.close };
  console.log(`Whiteboards (co-bord) built in, data in ${dataDir} (ready in ${Date.now() - started} ms)`);
  return running;
}

/** Saves open boards and closes co-bord's database; call before the process exits. */
export async function stopBuiltinCobord() {
  const r = running;
  running = null;
  if (r) await r.close();
}
