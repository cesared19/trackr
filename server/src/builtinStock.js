// SparkStock (device stock: VR headsets lent to testers, laptops assigned to people) built in, as "Stock". It belongs
// with SparkyTC (Tests): people sign in with SparkyTC accounts, so it runs only when SparkyTC does, and its database
// is a second database in SparkyTC's PostgreSQL. Trackr starts two more child processes:
//   backend      SparkStock's Spring Boot service (java -jar), on 127.0.0.1 only
//   web client   SparkStock's React Router server, built for /sparkstock/, which Trackr forwards /sparkstock to
// SparkyTC and SparkStock know each other (a shared token): SparkyTC records the device a result ran on, and
// SparkStock sends its reminders to SparkyTC's bell and reads results for its coverage matrix.
// TRACKR_SPARKSTOCK=off turns it off.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { getSetting } from './settings.js';
import { answers, freePort, hasJava, javaOpts, keep, localSql, pipe, waitFor } from './builtinSparky.js';

const ROOT = path.resolve(import.meta.dirname, '../../sparkstock');
let running = null; // { clientUrl, backendUrl } once both answer
let state = { status: 'off' };
let children = [];

export const builtinStock = () => running;
export const stockState = () => state;
/** Stock never starts when Tests doesn't: record why, and say so once. */
/** Called as Tests starts: Stock will start after it, so it says "starting" (and stays in the menu) meanwhile. */
export function stockStartingWithTests() {
  if (state.status === 'off' && stockAvailability().available) state = { status: 'starting' };
}
export function stockOffWith(reason) {
  state = { status: 'off', reason };
  if (process.env.NODE_ENV !== 'test') console.log(`Stock (SparkStock) is off: ${reason}`);
}

function findJar() {
  if (process.env.SPARKSTOCK_JAR) return process.env.SPARKSTOCK_JAR;
  for (const dir of [ROOT, path.join(ROOT, 'service/build/libs')]) {
    if (!fs.existsSync(dir)) continue;
    const jar = fs.readdirSync(dir).filter((f) => /^(app|sparkstock-service-[\d.]+)\.jar$/.test(f)).sort().pop();
    if (jar) return path.join(dir, jar);
  }
  return null;
}
const clientEntry = () => path.join(ROOT, 'client/build/server/index.js');

/** Whether this server can run SparkStock (it also needs SparkyTC). */
export function stockAvailability() {
  if (process.env.TRACKR_SPARKSTOCK === 'off') return { available: false, reason: 'Turned off (TRACKR_SPARKSTOCK=off).' };
  const missing = [];
  if (!findJar()) missing.push("SparkStock's backend (sparkstock/service: ./gradlew bootJar)");
  if (!fs.existsSync(clientEntry())) missing.push("SparkStock's web client (sparkstock/client: SPARKSTOCK_BASE=/sparkstock/ npm run build)");
  if (!hasJava()) missing.push('Java 21');
  return missing.length ? { available: false, reason: `Not built into this server: needs ${missing.join(', ')}. The Docker image has all of it.` } : { available: true };
}

/** The address and token SparkyTC uses to reach SparkStock, decided before SparkyTC starts (null when it won't run). */
export async function prepareStock(dataDir) {
  if (!stockAvailability().available) return null;
  return {
    port: await freePort(),
    token: keep(dataDir, 'stock-integration.key', () => crypto.randomBytes(32).toString('hex')),
  };
}

/** Starts SparkStock once SparkyTC is up (in the background: Tests doesn't wait for it). */
export async function startBuiltinStock({ dataDir, pg, sparky, prepared }) {
  const avail = stockAvailability();
  if (!avail.available || !prepared) {
    state = { status: 'off', reason: avail.reason ?? 'it keeps its data in Test management (SparkyTC), which is not running.' };
    if (process.env.NODE_ENV !== 'test') console.log(`Stock (SparkStock) is off: ${state.reason}`);
    return null;
  }
  state = { status: 'starting' };
  const started = Date.now();
  try {
    running = await boot({ dataDir, pg, sparky, prepared });
    state = { status: 'ready' };
    console.log(`Stock (SparkStock) built in, data in SparkyTC's PostgreSQL (ready in ${Math.round((Date.now() - started) / 1000)} s)`);
    return running;
  } catch (e) {
    console.error('Stock (SparkStock) could not start:', e.message);
    await stopBuiltinStock();
    state = { status: 'failed', error: e.message };
    return null;
  }
}

async function boot({ dataDir, pg, sparky, prepared }) {
  // its own database, next to SparkyTC's (made once)
  const exists = (await localSql(pg, "SELECT 1 FROM pg_database WHERE datname = 'sparkstock'")).trim();
  if (exists !== '1') await localSql(pg, 'CREATE DATABASE sparkstock');
  const publicUrl = (getSetting('appUrl') || '').replace(/\/+$/, '');
  const backendUrl = `http://127.0.0.1:${prepared.port}`;
  const stockOpts = (process.env.SPARKSTOCK_JAVA_OPTS || '-Xms48m -Xmx256m -XX:+UseSerialGC -XX:TieredStopAtLevel=1').split(/\s+/).filter(Boolean);
  const backend = spawn('java', [...stockOpts, '-jar', findJar(), `--server.port=${prepared.port}`, '--server.address=127.0.0.1',
    '--spring.main.banner-mode=off', '--logging.level.root=WARN', '--logging.level.com.sparkstock=INFO'], {
    env: {
      ...process.env,
      JAVA_TOOL_OPTIONS: '',
      DATABASE_URL: `jdbc:postgresql://127.0.0.1:${pg.port}/sparkstock`,
      DATABASE_USERNAME: 'sparkytc',
      DATABASE_PASSWORD: pg.password,
      SPARKYTC_API_URL: sparky.backendUrl,
      SPARKYTC_PUBLIC_URL: publicUrl ? `${publicUrl}/tests` : '',
      PUBLIC_URL: publicUrl ? `${publicUrl}/sparkstock` : '',
      STOCK_INTEGRATION_TOKEN: prepared.token,
      TZ: process.env.TZ || getSetting('timezone') || 'UTC',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pipe(backend, 'sparkstock');
  children.push({ name: 'backend', process: backend });
  await waitFor(() => answers(`${backendUrl}/api/v1/auth/me`), 180_000, "SparkStock's backend", backend);

  const clientPort = await freePort();
  const client = spawn(process.execPath, [path.join(ROOT, 'client/node_modules/@react-router/serve/bin.js'), clientEntry()], {
    cwd: path.join(ROOT, 'client'),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(clientPort),
      HOST: '127.0.0.1',
      API_URL: backendUrl,
      PUBLIC_URL: publicUrl ? `${publicUrl}/sparkstock` : '',
      SESSION_SECRET: keep(dataDir, 'stock-session.key', () => crypto.randomBytes(32).toString('hex')),
      // signing in with Trackr: the ticket is checked here, and SparkyTC's backend makes the session
      TRACKR_SSO_SECRET: sparky.secret,
      SPARKYTC_TRACKR_URL: sparky.backendUrl,
      COOKIE_SECURE: process.env.COOKIE_SECURE === 'true' || (process.env.COOKIE_SECURE !== 'false' && publicUrl.startsWith('https://')) ? 'true' : 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pipe(client, 'sparkstock web');
  children.push({ name: 'web', process: client });
  const clientUrl = `http://127.0.0.1:${clientPort}`;
  await waitFor(() => answers(`${clientUrl}/sparkstock/sso`), 60_000, "SparkStock's web client", client);
  return { clientUrl, backendUrl };
}

/** Stops SparkStock's web client and backend (before SparkyTC and its database). */
export async function stopBuiltinStock() {
  running = null;
  if (state.status !== 'failed') state = { status: 'off' };
  const list = children.reverse();
  children = [];
  for (const { process: p } of list) {
    if (p.exitCode != null || p.signalCode) continue;
    await new Promise((resolve) => {
      const t = setTimeout(() => { p.kill('SIGKILL'); resolve(); }, 10_000);
      p.once('exit', () => { clearTimeout(t); resolve(); });
      p.kill('SIGTERM');
    });
  }
}
process.once('exit', () => { for (const c of children) if (c.process.exitCode == null) c.process.kill('SIGTERM'); });
