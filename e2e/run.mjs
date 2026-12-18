#!/usr/bin/env node
// Trackr's browser end-to-end suites, against a server of their own.
//
//   npm run build                      # the web app the server serves
//   node e2e/run.mjs                   # every suite
//   node e2e/run.mjs perm docs         # some of them
//   node e2e/run.mjs --list            # what there is
//   node e2e/run.mjs --keep            # leave the data folder behind, to look at
//
// It starts Trackr on a fresh database in a temporary folder (port 8115, or E2E_PORT), with a stand-in for Google
// sign-in (port 8199) and for the Google Workspace directory, sets the server up through its setup API, adds the
// people and the project the suites expect, then runs each suite in turn. Screenshots and each suite's output go to
// e2e/out/<suite>/. Suites that use Tests or Stock need SparkyTC and SparkStock built (see the README).
//
// The suites need Playwright with Chromium: npm i --no-save playwright && npx playwright install chromium.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'out');
const PORT = Number(process.env.E2E_PORT ?? 8115);
const BASE = `http://localhost:${PORT}`;

// In the order they run: each suite makes what it needs, but some change sign-in settings, so those come last.
const SUITES = [
  ['crawl', 'every page opens without errors, in both themes'],
  ['select', 'Trackr dropdowns, links and fields in Create issue'],
  ['fields', 'field settings, Screens, project fields, components, versions, an issue with all of them'],
  ['screens', 'required and issue-only fields on the Create screen'],
  ['wf', 'workflow editor, board columns and transitions'],
  ['automation', 'automation rules: build one, see it act, run log'],
  ['timeline', 'the timeline: bars, drag, keys, dependencies, zoom'],
  ['bulk', 'bulk changes: edit, status, move, delete, refusals'],
  ['reports', 'reports: cumulative flow and control chart'],
  ['notify', 'notification settings per project and the daily digest'],
  ['photo', 'profile photos: upload, shown to others, remove'],
  ['profile', 'profile settings: sections, theme, password, signing out elsewhere, tokens'],
  ['docs', 'Docs: spaces, pages, templates, editor, issues, history, export'],
  ['space', 'Docs space access: private, limited, viewers'],
  ['blog', 'Docs blog posts and page and space analytics'],
  ['live', 'Docs live co-editing between two people'],
  ['wb-live', 'whiteboards edited by two people at once'],
  ['perm', 'project access levels and roles'],
  ['groups', 'organizations, teams and groups in project access'],
  ['security', 'issue security levels: who sees an issue'],
  ['permscheme', 'permission schemes: what each role may do'],
  ['ut', 'user types: what each kind of person sees'],
  ['sidebar', 'the project sidebar: customise it, project filters, dashboards, tools'],
  ['invite', 'inviting guests and members by email'],
  ['email-in', 'issues and comments from incoming email'],
  ['stock', 'Stock (SparkStock) inside Trackr'],
  ['lang', 'one language setting: Trackr, Stock and Insights in Spanish'],
  ['apps-nav', 'every menu page of Tests and Stock, and back to their home page'],
  ['search', 'the search palette: everything, as you type'],
  ['audit', 'the audit log: system-wide and per project, filters, CSV'],
  ['sso', 'Continue with Google'],
  ['apps-sso', 'Google sign-in from the desktop and mobile apps'],
  ['gsync', 'Google Workspace groups kept in step'],
  ['scim', 'SCIM provisioning tokens and users'],
];

const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const [name, about] of SUITES) console.log(`${name.padEnd(9)} ${about}`);
  process.exit(0);
}
const keep = args.includes('--keep');
const asked = args.filter((a) => !a.startsWith('--'));
const unknown = asked.filter((a) => !SUITES.some(([n]) => n === a));
if (unknown.length) { console.error(`No suite called ${unknown.join(', ')}. node e2e/run.mjs --list shows them.`); process.exit(2); }
const run = asked.length ? SUITES.filter(([n]) => asked.includes(n)) : SUITES;

try { createRequire(path.join(HERE, 'suites', 'x.mjs'))('playwright'); } catch {
  console.error('The suites need Playwright: npm i --no-save playwright && npx playwright install chromium');
  process.exit(2);
}
if (!fs.existsSync(path.join(ROOT, 'client', 'dist', 'index.html'))) {
  console.error('Build the web app first: npm run build');
  process.exit(2);
}

// ---------- stand-ins for Google ----------
const { startMockIdp } = await import(path.join(ROOT, 'server/test/support/mockIdp.js'));
const { startMockDirectory } = await import(path.join(ROOT, 'server/test/support/mockGoogleDirectory.js'));
const idp = await startMockIdp({ clientId: 'e2e-client.apps.example', clientSecret: 'e2e-secret', port: 8199 });
const dir = await startMockDirectory();
dir.state.allowedAdmin = 'ada@x.io';
dir.state.groups = [
  { id: 'gp', email: 'platform@x.io', name: 'Platform', description: 'Platform engineers', members: [{ email: 'bob@x.io' }, { email: 'newbie@x.io' }] },
  { id: 'gd', email: 'design@x.io', name: 'Design', members: [{ email: 'ada@x.io' }] },
];
fs.mkdirSync(OUT, { recursive: true });
const saKey = path.join(OUT, 'sa-key.json');
fs.writeFileSync(saKey, JSON.stringify(dir.keyFile)); // a throwaway key the stand-in directory accepts

// ---------- Trackr on a fresh database ----------
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'trackr-e2e-'));
fs.chmodSync(data, 0o755); // Tests' own Postgres runs as another user when Trackr runs as root, and must reach its folder
const serverLog = path.join(OUT, 'server.log');
const log = fs.openSync(serverLog, 'w');
const server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/index.js'], {
  cwd: path.join(ROOT, 'server'),
  detached: true, // its own process group, so Tests' and Stock's helpers stop with it
  stdio: ['ignore', log, log],
  env: {
    ...process.env, PORT: String(PORT), APP_URL: BASE,
    TRACKR_DB: path.join(data, 'trackr.db'), TRACKR_DATA_DIR: data, TRACKR_ATTACHMENTS_DIR: path.join(data, 'attachments'),
    SPARKYTC_DATA_DIR: path.join(data, 'sparkytc'),
    TRACKR_TEST_GOOGLE_ISSUER: idp.issuer, TRACKR_TEST_GOOGLE_DIRECTORY: dir.base,
  },
});
let stopped = false;
const stop = async () => {
  if (stopped) return;
  stopped = true;
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ }
  await new Promise((r) => setTimeout(r, 1500));
  try { process.kill(-server.pid, 'SIGKILL'); } catch { /* stopped */ }
  await idp.close?.(); await dir.close?.();
  if (!keep) fs.rmSync(data, { recursive: true, force: true });
  else console.log(`data kept in ${data}`);
};
process.on('SIGINT', async () => { await stop(); process.exit(130); });

const api = async (method, url, body, auth) => {
  // origin: like the browser on this machine that sets the server up (a request naming no page needs the setup code)
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', origin: BASE, ...(auth ? { authorization: auth } : {}) }, body: body && JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
};

let failed = 0;
try {
  for (let i = 0; ; i++) {
    if (server.exitCode != null) throw new Error(`the server stopped; see ${serverLog}`);
    try { await api('GET', '/rest/setup/1.0/status'); break; } catch { /* starting */ }
    if (i > 240) throw new Error(`the server didn't start in 2 minutes; see ${serverLog}`);
    await new Promise((r) => setTimeout(r, 500));
  }

  // ---------- what the suites expect: Ada (admin), Bob and Cy, and the SDCB project with some issues ----------
  const ADA = 'Basic ' + Buffer.from('ada@x.io:password1').toString('base64');
  await api('POST', '/rest/setup/1.0', { admin: { email: 'ada@x.io', displayName: 'Ada Admin', password: 'password1' }, settings: { appUrl: BASE }, project: { key: 'SDCB', name: 'SDCB Demo', type: 'scrum' } });
  await api('POST', '/rest/api/2/user', { emailAddress: 'bob@x.io', displayName: 'Bob Builder', password: 'password2' }, ADA);
  await api('POST', '/rest/api/2/user', { emailAddress: 'cy@x.io', displayName: 'Cy Member', password: 'password3' }, ADA);
  const issues = [
    ['Story', 'Sign in with Google'], ['Task', 'Set up the build server'], ['Bug', 'Board scrolls sideways on phones'],
    ['Story', 'Export reports as CSV'], ['Task', 'Write the release notes'], ['Bug', 'Typo on the settings page'],
    ['Bug', 'Fields E2E bug'], ['Story', 'Dark theme for Docs'],
  ];
  const keys = [];
  for (const [type, summary] of issues) keys.push((await api('POST', '/rest/api/2/issue', { fields: { project: { key: 'SDCB' }, issuetype: { name: type }, summary } }, ADA)).key);
  const sprint = (await api('GET', '/rest/agile/1.0/board/SDCB/sprint', null, ADA)).values[0];
  await api('POST', `/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: keys.slice(0, 5) }, ADA);
  await api('POST', `/rest/agile/1.0/sprint/${sprint.id}`, { state: 'active', startDate: new Date().toISOString(), endDate: new Date(Date.now() + 14 * 864e5).toISOString() }, ADA);
  await api('PUT', `/rest/api/2/issue/${keys[1]}`, { fields: { status: { name: 'In Progress' } } }, ADA);

  // ---------- the suites ----------
  console.log(`Trackr at ${BASE}, data in ${data}\n`);
  for (const [name] of run) {
    const out = path.join(OUT, name);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const started = Date.now();
    const { code, text } = await new Promise((resolve) => {
      let text = '';
      const c = spawn(process.execPath, [path.join(HERE, 'suites', `${name}.mjs`)], {
        cwd: ROOT, env: { ...process.env, E2E_BASE: BASE, E2E_OUT: out, E2E_SA_KEY: saKey, E2E_SERVER_LOG: serverLog },
      });
      c.stdout.on('data', (d) => { text += d; });
      c.stderr.on('data', (d) => { text += d; });
      const t = setTimeout(() => c.kill('SIGKILL'), 10 * 60_000);
      c.on('close', (code) => { clearTimeout(t); resolve({ code, text }); });
    });
    fs.writeFileSync(path.join(out, 'output.txt'), text);
    // a suite fails by its exit code, or by saying so: the older ones report FAIL lines and page errors
    const bad = code !== 0 || /^FAIL\b|\bFAILED\b|^page errors:|PAGEERROR|^errors:? \[\s*['"{]|^errors: (?!none|\[\])\S/m.test(text);
    if (bad) failed++;
    console.log(`${bad ? 'FAIL' : 'ok  '} ${name.padEnd(9)} ${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s${bad ? `   see e2e/out/${name}/output.txt` : ''}`);
    if (bad) console.log(text.split('\n').filter((l) => /FAIL|ERROR|Error|errors/.test(l)).slice(0, 6).map((l) => `       ${l.slice(0, 200)}`).join('\n'));
  }
  console.log(`\n${run.length - failed} of ${run.length} suites passed`);
} catch (e) {
  failed++;
  console.error(e.message);
} finally {
  await stop();
}
process.exit(failed ? 1 : 0);
