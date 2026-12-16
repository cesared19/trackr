// SparkyTC (test management) built in: Trackr starts its three parts as child processes and keeps their data in
// DATA_DIR/sparkytc next to Trackr's own:
//   PostgreSQL   its database, on 127.0.0.1 only (DATA_DIR/sparkytc/pg)
//   backend      SparkyTC's Spring Boot service (java -jar), on 127.0.0.1 only
//   web client   SparkyTC's React Router server, built for /sparkytc/, which Trackr forwards /sparkytc to
// People are signed in with their Trackr account (a one-minute ticket, like Whiteboards), and SparkyTC's Jira
// integration talks to this Trackr. Nothing to install on the server: the Docker image has Java and PostgreSQL.
// TRACKR_SPARKYTC=off turns it off; it is also off when this server wasn't built with it (no Java, say).
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { db, DATA_DIR } from './db.js';
import { getSetting } from './settings.js';
import { createApiToken, hashPassword } from './auth.js';
import { prepareStock, startBuiltinStock, stopBuiltinStock, stockOffWith, stockStartingWithTests } from './builtinStock.js';

const ROOT = path.resolve(import.meta.dirname, '../../sparkytc');
const BOT_EMAIL = 'sparkytc@trackr.app';
let running = null;     // { clientUrl, backendUrl, secret, pg, ... } once everything answers
let state = { status: 'off' }; // off | starting | ready | failed (+ error)

export const builtinSparky = () => running;
export const sparkyState = () => state;

function findJar() {
  if (process.env.SPARKYTC_JAR) return process.env.SPARKYTC_JAR;
  for (const dir of [ROOT, path.join(ROOT, 'service/build/libs')]) {
    if (!fs.existsSync(dir)) continue;
    const jar = fs.readdirSync(dir).filter((f) => /^(app|sparkytc-service-[\d.]+)\.jar$/.test(f)).sort().pop();
    if (jar) return path.join(dir, jar);
  }
  return null;
}
const clientEntry = () => path.join(ROOT, 'client/build/server/index.js');
function findPgBin() {
  // PostgreSQL 16 only: another major version can't open the data directory it made
  const candidates = [process.env.SPARKYTC_PG_BIN, '/usr/libexec/postgresql16', '/usr/lib/postgresql/16/bin'];
  return candidates.find((d) => d && fs.existsSync(path.join(d, 'initdb')) && fs.existsSync(path.join(d, 'postgres'))) ?? null;
}
export const hasJava = () => spawnSync('java', ['-version'], { stdio: 'ignore' }).status === 0;

/** What this server would need to run SparkyTC, and what's missing. */
export function sparkyAvailability() {
  if (process.env.TRACKR_SPARKYTC === 'off') return { available: false, reason: 'Turned off (TRACKR_SPARKYTC=off).' };
  const missing = [];
  if (!findJar()) missing.push("SparkyTC's backend (sparkytc/service: ./gradlew bootJar)");
  if (!fs.existsSync(clientEntry())) missing.push("SparkyTC's web client (sparkytc/client: SPARKYTC_BASE=/sparkytc/ npm run build)");
  if (!findPgBin()) missing.push('PostgreSQL 16');
  if (!hasJava()) missing.push('Java 21');
  return missing.length ? { available: false, reason: `Not built into this server: needs ${missing.join(', ')}. The Docker image has all of it.` } : { available: true };
}

export const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on('error', reject);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function waitFor(check, ms, what, child) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (child && child.exitCode != null) throw new Error(`${what} stopped (exit ${child.exitCode}); see the log above`);
    if (await check().catch(() => false)) return;
    await sleep(400);
  }
  throw new Error(`${what} didn't start in ${Math.round(ms / 1000)} s`);
}
export const answers = (url) => fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

// what Trackr's log leaves out: the JVM's options, Spring's banner, every request of the web client
const QUIET = /^Picked up _?JAVA_|^\s*(\.\s+____|\/\\\\|\( \(|\\\\\/|'  \||=+\|_\||:: Spring Boot)|^(GET|POST|PUT|PATCH|DELETE|HEAD) \/|No user accounts exist/;
/** Children log with a prefix, so Trackr's log says which part said what. */
export function pipe(child, name) {
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream?.on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      for (const l of lines) if (l.trim() && !QUIET.test(l)) console.log(`[${name}] ${l}`);
    });
  }
}

/** A key made once and kept with SparkyTC's data. */
export function keep(dir, file, make) {
  const f = path.join(dir, file);
  if (!fs.existsSync(f)) fs.writeFileSync(f, make(), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}

/**
 * PostgreSQL refuses to run as root, so (in the Docker image, which runs as root) it runs as the "postgres" user.
 */
function pgUser() {
  if (process.getuid?.() !== 0) return {};
  const r = spawnSync('id', ['-u', 'postgres'], { encoding: 'utf8' });
  const g = spawnSync('id', ['-g', 'postgres'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('PostgreSQL needs a "postgres" user to run as');
  return { uid: Number(r.stdout), gid: Number(g.stdout) };
}
function chownTree(dir, { uid, gid }) {
  if (uid == null) return;
  fs.chownSync(dir, uid, gid);
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) chownTree(p, { uid, gid }); else fs.chownSync(p, uid, gid);
  }
}

/** The database: made the first time, started every time. */
async function startPostgres(dataDir, bin) {
  const pgdata = path.join(dataDir, 'pg');
  const socketDir = path.join(dataDir, 'run');
  const user = pgUser();
  fs.mkdirSync(socketDir, { recursive: true });
  const password = keep(dataDir, 'db.password', () => crypto.randomBytes(18).toString('base64url'));
  if (!fs.existsSync(path.join(pgdata, 'PG_VERSION'))) {
    fs.mkdirSync(pgdata, { recursive: true, mode: 0o700 });
    const pwfile = path.join(dataDir, '.pwfile');
    fs.writeFileSync(pwfile, password, { mode: 0o600 });
    chownTree(dataDir, user);
    const r = spawnSync(path.join(bin, 'initdb'), ['-D', pgdata, '-U', 'sparkytc', '--pwfile', pwfile, '--auth', 'scram-sha-256', '-E', 'UTF8', '--locale', 'C'], { ...user, encoding: 'utf8' });
    fs.rmSync(pwfile, { force: true });
    if (r.status !== 0) throw new Error(`Setting up SparkyTC's database failed: ${r.stderr || r.stdout}`);
  }
  chownTree(socketDir, user);
  fs.rmSync(path.join(pgdata, 'postmaster.pid'), { force: true }); // left behind when the container was killed
  const port = await freePort();
  const pg = spawn(path.join(bin, 'postgres'), ['-D', pgdata, '-p', String(port), '-k', socketDir, '-c', 'listen_addresses=127.0.0.1',
    '-c', 'max_connections=40', '-c', 'shared_buffers=64MB'], { ...user, stdio: ['ignore', 'pipe', 'pipe'] });
  pipe(pg, 'sparkytc db');
  await waitFor(() => new Promise((res) => {
    const s = net.connect(port, '127.0.0.1', () => { s.end(); res(true); });
    s.on('error', () => res(false));
  }), 60_000, "SparkyTC's database", pg);
  // the database itself, the first time
  const psql = (sql) => spawnSync(path.join(bin, 'psql'), ['-h', '127.0.0.1', '-p', String(port), '-U', 'sparkytc', '-d', 'postgres', '-tAc', sql], { env: { ...process.env, PGPASSWORD: password }, encoding: 'utf8' });
  for (let i = 0; i < 20; i += 1) { // accepting connections a moment after the port opens
    const r = psql("SELECT 1 FROM pg_database WHERE datname = 'sparkytc'");
    if (r.status === 0) {
      if (!r.stdout.trim()) {
        const c = psql('CREATE DATABASE sparkytc');
        if (c.status !== 0) throw new Error(`Creating SparkyTC's database failed: ${c.stderr}`);
      }
      break;
    }
    await sleep(500);
  }
  return { process: pg, port, password, bin, url: `jdbc:postgresql://127.0.0.1:${port}/sparkytc` };
}

/** The account SparkyTC calls Trackr's Jira API with (hidden from people lists), and its API token. */
function botCredentials(dataDir) {
  let bot = db.prepare('SELECT * FROM users WHERE email = ?').get(BOT_EMAIL);
  if (!bot) {
    const id = db.prepare("INSERT INTO users (email, display_name, password_hash, role, kind, email_notifications) VALUES (?, 'SparkyTC', ?, 'member', 'app', 0)")
      .run(BOT_EMAIL, hashPassword(crypto.randomBytes(24).toString('hex'))).lastInsertRowid;
    bot = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  }
  const tokenFile = path.join(dataDir, 'trackr-api.token');
  let token = fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : '';
  const known = token && db.prepare('SELECT 1 FROM api_tokens WHERE user_id = ? AND token_hash = ?').get(bot.id, crypto.createHash('sha256').update(token).digest('hex'));
  if (!known) {
    token = createApiToken(bot.id, 'SparkyTC (built in)').token;
    fs.writeFileSync(tokenFile, token, { mode: 0o600 });
  }
  return { email: BOT_EMAIL, token };
}

function javaEnv(pg, extra) {
  return {
    ...process.env,
    APPLICATION_ENVIRONMENT: 'production',
    DATABASE_URL: pg.url,
    DATABASE_USERNAME: 'sparkytc',
    DATABASE_PASSWORD: pg.password,
    ...extra,
  };
}
const springArgs = ['--spring.main.banner-mode=off', '--logging.level.root=WARN', '--logging.level.com.sparkytc=INFO'];
export const javaOpts = () => (process.env.SPARKYTC_JAVA_OPTS || '-Xms64m -Xmx512m -XX:+UseSerialGC -XX:TieredStopAtLevel=1').split(/\s+/).filter(Boolean);

/** Brings SparkyTC's database up to this version (its own migrations), then exits. */
function migrate(jar, pg) {
  return new Promise((resolve, reject) => {
    const m = spawn('java', [...javaOpts(), '-jar', jar, '--server.port=0', '--server.address=127.0.0.1', ...springArgs], {
      env: javaEnv(pg, { DATABASE_MIGRATION_MODE: 'MIGRATE' }), stdio: ['ignore', 'pipe', 'pipe'],
    });
    pipe(m, 'sparkytc migrate');
    m.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`SparkyTC's database migration failed (exit ${code})`))));
  });
}

let children = [];
// if Trackr ends without stopping SparkyTC first, its processes don't outlive it (the database still shuts down cleanly)
process.once('exit', () => { for (const c of children) if (c.process.exitCode == null) c.process.kill(c.name === 'database' ? 'SIGINT' : 'SIGTERM'); });
let selfPort = 8080;

/** Starts SparkyTC in the background; Trackr carries on meanwhile (the Tests page says it's starting). */
export function startBuiltinSparky({ port, keepDatabase = false } = {}) {
  selfPort = port ?? selfPort;
  const avail = sparkyAvailability();
  if (!avail.available) {
    state = { status: 'off', reason: avail.reason };
    if (process.env.NODE_ENV !== 'test') console.log(`Test management (SparkyTC) is off: ${avail.reason}`); // said once, so a missing build isn't a silent mystery
    stockOffWith('it runs with Test management (SparkyTC), which is off.');
    return null;
  }
  state = { status: 'starting' };
  stockStartingWithTests(); // so Stock's menu entry is there while Tests (then Stock) starts
  const started = Date.now();
  return boot().then((r) => {
    running = r;
    state = { status: 'ready' };
    console.log(`Test management (SparkyTC) built in, data in ${r.dataDir} (ready in ${Math.round((Date.now() - started) / 1000)} s)`);
    // Stock starts now, in the background; Tests doesn't wait for it, and a problem with it leaves Tests running
    startBuiltinStock({ dataDir: r.dataDir, pg: r.pg, sparky: r, prepared: r.stock });
    return r;
  }, async (e) => {
    console.error('Test management (SparkyTC) could not start:', e.message);
    if (keepDatabase) await stopAppKeepDatabase(); else await stopBuiltinSparky();
    state = { status: 'failed', error: e.message };
    stockOffWith('it runs with Test management (SparkyTC), which could not start.');
    return null;
  });
}

async function boot() {
  const dataDir = process.env.SPARKYTC_DATA_DIR || path.join(DATA_DIR, 'sparkytc');
  fs.mkdirSync(dataDir, { recursive: true });
  const jar = findJar();
  // the database may still run (restarting after an import)
  let pg = children.find((c) => c.name === 'database' && c.process.exitCode == null)?.pg;
  if (!pg) {
    pg = await startPostgres(dataDir, findPgBin());
    children.push({ name: 'database', process: pg.process, pg });
  }
  await migrate(jar, pg);

  const secret = keep(dataDir, 'trackr-sso.key', () => crypto.randomBytes(32).toString('hex'));
  const sessionSecret = keep(dataDir, 'session.key', () => crypto.randomBytes(32).toString('hex'));
  const bot = botCredentials(dataDir);
  // Stock (SparkStock) runs next to SparkyTC; SparkyTC reads its devices (the device a result ran on)
  const stock = await prepareStock(dataDir);
  const backendPort = await freePort();
  const backend = spawn('java', [...javaOpts(), '-jar', jar, `--server.port=${backendPort}`, '--server.address=127.0.0.1', ...springArgs], {
    env: javaEnv(pg, {
      DATABASE_MIGRATION_MODE: 'NONE',
      TRACKR_SSO_SECRET: secret,
      // SparkyTC's Jira integration is this Trackr (its Jira-compatible API), as the SparkyTC app account
      JIRA_BASE_URL: process.env.SPARKYTC_JIRA_BASE_URL || `http://127.0.0.1:${selfPort}`,
      JIRA_EMAIL: process.env.SPARKYTC_JIRA_BASE_URL ? (process.env.SPARKYTC_JIRA_EMAIL || '') : bot.email,
      JIRA_API_TOKEN: process.env.SPARKYTC_JIRA_BASE_URL ? (process.env.SPARKYTC_JIRA_API_TOKEN || '') : bot.token,
      JIRA_PROJECT_KEY: process.env.SPARKYTC_JIRA_PROJECT_KEY || '',
      JIRA_ISSUE_TYPE: process.env.SPARKYTC_JIRA_ISSUE_TYPE || 'Bug',
      // SparkStock: the device each result ran on, its reminders in the bell, its coverage matrix (same token)
      STOCK_API_URL: stock ? `http://127.0.0.1:${stock.port}` : '',
      STOCK_INTEGRATION_TOKEN: stock?.token ?? '',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pipe(backend, 'sparkytc');
  children.push({ name: 'backend', process: backend });
  const backendUrl = `http://127.0.0.1:${backendPort}`;
  await waitFor(() => answers(`${backendUrl}/api/v1/auth/me`), 180_000, "SparkyTC's backend", backend);

  const clientPort = await freePort();
  const publicUrl = (getSetting('appUrl') || '').replace(/\/+$/, '');
  const client = spawn(process.execPath, [path.join(ROOT, 'client/node_modules/@react-router/serve/bin.js'), clientEntry()], {
    cwd: path.join(ROOT, 'client'),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(clientPort),
      HOST: '127.0.0.1',
      VITE_API_URL: backendUrl,
      SESSION_SECRET: sessionSecret,
      SPARKYTC_PUBLIC_URL: publicUrl ? `${publicUrl}/sparkytc` : '',
      TRACKR_SSO_SECRET: secret,
      COOKIE_SECURE: process.env.COOKIE_SECURE || 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  pipe(client, 'sparkytc web');
  children.push({ name: 'web', process: client });
  const clientUrl = `http://127.0.0.1:${clientPort}`;
  await waitFor(() => answers(`${clientUrl}/sparkytc/sso`), 60_000, "SparkyTC's web client", client);
  return { dataDir, pg, secret, backendUrl, clientUrl, jar, stock };
}

/** Stops SparkyTC (the web client and backend first, the database last); call before the process exits. */
export async function stopBuiltinSparky() {
  await stopBuiltinStock();
  running = null;
  if (state.status !== 'failed') state = { status: 'off' };
  // one at a time, in reverse: web, backend, database
  const list = children.reverse();
  children = [];
  for (const { process: p, name } of list) {
    if (p.exitCode != null || p.signalCode) continue;
    await new Promise((resolve) => {
      const t = setTimeout(() => { p.kill('SIGKILL'); resolve(); }, name === 'database' ? 20_000 : 10_000);
      p.once('exit', () => { clearTimeout(t); resolve(); });
      p.kill(name === 'database' ? 'SIGINT' : 'SIGTERM');
    });
  }
}

/** For the migration: stops the backend and web client, keeping the database (restarted afterwards with startBuiltinSparky). */
export async function stopAppKeepDatabase() {
  await stopBuiltinStock();
  const keepDb = children.filter((c) => c.name === 'database');
  const others = children.filter((c) => c.name !== 'database').reverse();
  children = keepDb;
  running = null;
  state = { status: 'importing' };
  for (const { process: p } of others) {
    if (p.exitCode != null) continue;
    await new Promise((resolve) => { const t = setTimeout(() => { p.kill('SIGKILL'); resolve(); }, 10_000); p.once('exit', () => { clearTimeout(t); resolve(); }); p.kill('SIGTERM'); });
  }
  return keepDb[0]?.pg ?? null;
}

// ---- migration from a SparkyTC server that ran on its own (sparkyImport.js) ----

/** Runs one of PostgreSQL's client programs (pg_dump, pg_restore, psql) and resolves with its output. */
export function pgTool(name, args, { password, env = {} } = {}) {
  const bin = findPgBin();
  if (!bin) return Promise.reject(new Error('PostgreSQL is not installed on this server.'));
  return new Promise((resolve, reject) => {
    const p = spawn(path.join(bin, name), args, { env: { ...process.env, ...env, ...(password != null ? { PGPASSWORD: password } : {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; if (out.length > 4_000_000) out = out.slice(-2_000_000); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 200_000) err = err.slice(-100_000); });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve(out) : reject(Object.assign(new Error(err.trim() || `${name} failed (exit ${code})`), { stderr: err }))));
  });
}

const localArgs = (pg, db) => ['-h', '127.0.0.1', '-p', String(pg.port), '-U', 'sparkytc', '-d', db];
export const localSql = (pg, sql, db = 'postgres') => pgTool('psql', [...localArgs(pg, db), '-v', 'ON_ERROR_STOP=1', '-tAc', sql], { password: pg.password });

/**
 * Replaces SparkyTC's data with a pg_dump file (custom format): SparkyTC stops, the current database is kept as
 * "sparkytc_previous" (one step back), the dump is restored, and SparkyTC starts again, which brings the copied data
 * up to this version with its own migrations. Anything failing puts the previous data back.
 */
export async function replaceDatabase(dumpFile, onStep = () => {}) {
  if (!['ready', 'failed'].includes(state.status)) throw new Error(`Test management is ${state.status === 'starting' ? 'still starting' : state.status}; try again when it's ready.`);
  onStep('Stopping test management');
  let pg = await stopAppKeepDatabase();
  if (!pg) { // it failed before (or after) its database started
    const dataDir = process.env.SPARKYTC_DATA_DIR || path.join(DATA_DIR, 'sparkytc');
    pg = await startPostgres(dataDir, findPgBin());
    children.push({ name: 'database', process: pg.process, pg });
  }
  const swap = async (from, to) => {
    await localSql(pg, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${from}', '${to}') AND pid <> pg_backend_pid()`);
    await localSql(pg, `DROP DATABASE IF EXISTS ${to}`);
    await localSql(pg, `ALTER DATABASE ${from} RENAME TO ${to}`);
  };
  const rollback = async () => {
    await localSql(pg, "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'sparkytc' AND pid <> pg_backend_pid()").catch(() => {});
    await localSql(pg, 'DROP DATABASE IF EXISTS sparkytc');
    await localSql(pg, 'ALTER DATABASE sparkytc_previous RENAME TO sparkytc');
  };
  try {
    onStep('Keeping the current data aside');
    await swap('sparkytc', 'sparkytc_previous');
    await localSql(pg, 'CREATE DATABASE sparkytc');
    onStep('Restoring the copy');
    await pgTool('pg_restore', [...localArgs(pg, 'sparkytc'), '--no-owner', '--no-privileges', '--exit-on-error', dumpFile], { password: pg.password });
    await localSql(pg, "SELECT 1 FROM schema_version LIMIT 1", 'sparkytc').catch(() => { throw new Error("The copy has no SparkyTC data in it (no schema_version table)."); });
  } catch (e) {
    await rollback().catch((r) => console.error('Putting the previous SparkyTC data back failed:', r));
    startBuiltinSparky();
    throw e;
  }
  onStep('Upgrading the copied data and starting test management');
  const r = await startBuiltinSparky({ keepDatabase: true });
  if (r) return { counts: await sparkyCounts(pg) };
  const error = state.error;
  await rollback().catch((x) => console.error('Putting the previous SparkyTC data back failed:', x));
  await startBuiltinSparky();
  throw new Error(`SparkyTC could not start with the copied data, so the previous data is back: ${error}`);
}

/** What's in SparkyTC's database: a few totals, and the usernames (people sign in when username = the part of their Trackr email before @). */
export async function sparkyCounts(pg = running?.pg) {
  if (!pg) return null;
  const n = async (table) => Number((await localSql(pg, `SELECT count(*) FROM ${table}`, 'sparkytc')).trim());
  const users = (await localSql(pg, "SELECT username FROM users WHERE trackr_account_id IS NULL ORDER BY username", 'sparkytc')).split('\n').map((s) => s.trim()).filter(Boolean);
  return {
    projects: await n('workspace_projects'), testCases: await n('test_cases'), testRuns: await n('test_runs'),
    results: await n('test_case_results'), users: await n('users'), unlinkedUsernames: users,
  };
}
