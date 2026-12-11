// Moving to Trackr from a SparkyTC server that ran on its own: admins copy its database into the built-in SparkyTC,
// either straight from that server's PostgreSQL or from one of its backups (deploy/backup makes them with
// pg_dump --format=custom). Everything is in the database, images and videos included. The copy replaces the data
// the built-in SparkyTC has; the data it replaces is kept aside as "sparkytc_previous" until the next copy.
import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { authenticate, requireAdmin } from './auth.js';
import { db, HttpError, DATA_DIR } from './db.js';
import { sparkyState, replaceDatabase, sparkyCounts, pgTool } from './builtinSparky.js';

export const sparkyImportApi = Router();
sparkyImportApi.use(authenticate, requireAdmin);

const workDir = () => {
  const dir = path.join(process.env.SPARKYTC_DATA_DIR || path.join(DATA_DIR, 'sparkytc'), 'import');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
};
let job = null; // { state: running|done|failed, source, step, error, counts, startedAt, finishedAt }

/** Trackr people whose email starts with a SparkyTC username sign in as that SparkyTC user (and keep its history). */
function withMatches(counts) {
  if (!counts) return counts;
  const locals = new Map(db.prepare("SELECT email, display_name FROM users WHERE kind = 'person' AND active = 1").all()
    .map((u) => [u.email.split('@')[0].toLowerCase(), u.display_name]));
  const unlinked = counts.unlinkedUsernames.map((username) => ({ username, trackrName: locals.get(username.toLowerCase()) ?? null }));
  return { ...counts, unlinkedUsernames: undefined, unlinked };
}

sparkyImportApi.get('/', async (_req, res) => {
  const s = sparkyState();
  const counts = s.status === 'ready' ? await sparkyCounts().catch(() => null) : null;
  res.json({ status: s.status, reason: s.reason, error: s.error, job, current: withMatches(counts) });
});

function ensureCanStart() {
  const s = sparkyState();
  if (job?.state === 'running') throw new HttpError(409, 'A copy is running already.');
  if (s.status === 'off') throw new HttpError(400, s.reason || 'Test management (SparkyTC) is not part of this server.');
  if (s.status === 'starting') throw new HttpError(409, 'Test management is still starting; try again in a moment.');
}

function run(source, getDump) {
  job = { state: 'running', source, step: 'Starting', error: null, counts: null, startedAt: new Date().toISOString() };
  const current = job;
  const step = (s) => { current.step = s; };
  let file = null;
  (async () => {
    file = await getDump(step);
    step('Checking the copy');
    await pgTool('pg_restore', ['--list', file]).catch(() => { throw new Error("That file isn't a SparkyTC backup: use one of the .dump files SparkyTC's backups write (pg_dump --format=custom)."); });
    const { counts } = await replaceDatabase(file, step);
    Object.assign(current, { state: 'done', step: null, counts: withMatches(counts), finishedAt: new Date().toISOString() });
    console.log(`SparkyTC data copied from ${source}: ${counts.projects} projects, ${counts.testCases} test cases, ${counts.testRuns} test runs`);
  })().catch((e) => {
    console.error('Copying SparkyTC data failed:', e.message);
    Object.assign(current, { state: 'failed', error: e.message, finishedAt: new Date().toISOString() });
  }).finally(() => { if (file) fs.rmSync(file, { force: true }); });
}

// straight from the old server's database
sparkyImportApi.post('/', (req, res) => {
  ensureCanStart();
  const b = req.body ?? {};
  const errors = {};
  const host = String(b.host ?? '').trim();
  const port = Number(b.port || 5432);
  if (!/^[a-z0-9.\-_:[\]]+$/i.test(host)) errors.host = 'Enter the host name or IP address of the old SparkyTC database.';
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.port = 'Enter a port number (PostgreSQL uses 5432).';
  if (!b.database) errors.database = 'Enter the database name (DATABASE_URL ends with it, often sparkytc).';
  if (!b.username) errors.username = 'Enter the database user (DATABASE_USERNAME).';
  if (Object.keys(errors).length) throw new HttpError(400, '', errors);
  const database = String(b.database);
  const username = String(b.username);
  const password = String(b.password ?? '');
  run(`${host}:${port}/${database}`, async (step) => {
    step('Copying the database from the old server');
    const file = path.join(workDir(), `server-${crypto.randomBytes(6).toString('hex')}.dump`);
    await pgTool('pg_dump', ['-h', host, '-p', String(port), '-U', username, '-d', database, '--format=custom', '--no-owner', '--no-privileges', '-f', file],
      { password, env: { PGCONNECT_TIMEOUT: '10' } }).catch((e) => {
      fs.rmSync(file, { force: true });
      const m = e.message;
      if (/server version mismatch/i.test(m)) throw new Error(`The old database runs a newer PostgreSQL than this server can copy from. Make a backup there with SparkyTC's backup script and upload it instead. (${m})`);
      if (/password authentication failed|no password supplied/i.test(m)) throw new Error('The old database refused the user name or password.');
      if (/could not connect|timeout expired|Connection refused|could not translate host/i.test(m)) throw new Error(`Couldn't reach the old database at ${host}:${port}. Check the address, and that it accepts connections from this server. (${m.split('\n')[0]})`);
      throw new Error(`Copying the old database failed: ${m}`);
    });
    return file;
  });
  res.status(202).json({ job });
});

// from a backup file
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, workDir()),
    filename: (_req, _file, cb) => cb(null, `upload-${crypto.randomBytes(6).toString('hex')}.dump`),
  }),
  limits: { fileSize: 50 * 1024 ** 3, files: 1 },
});
sparkyImportApi.post('/file', (req, res, next) => {
  try { ensureCanStart(); } catch (e) { return next(e); }
  upload.single('backup')(req, res, (err) => {
    if (err) return next(new HttpError(400, err.message));
    if (!req.file) return next(new HttpError(400, 'Choose a SparkyTC backup file.'));
    const file = req.file.path;
    try { ensureCanStart(); } catch (e) { fs.rmSync(file, { force: true }); return next(e); }
    run(req.file.originalname, async () => file);
    res.status(202).json({ job });
  });
});
