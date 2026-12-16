// One search box (search.js): issues through their full-text index, Docs pages and spaces, projects, people and
// filters, each only as far as the person searching may see.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { ftsQuery } = await import('../src/search.js');

let server, base;
const T = {}, ID = {};
const call = async (method, path, body, who = 'ada') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${T[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const search = async (q, who = 'ada') => (await call('GET', `/rest/trackr/1.0/search?q=${encodeURIComponent(q)}`, null, who)).body;

before(async () => {
  for (const [k, role] of [['ada', 'admin'], ['out', 'member']]) {
    ID[k] = Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(`${k}@acme.com`, k === 'ada' ? 'Ada Lovelace' : 'Otto Outsider', hashPassword('password1'), role).lastInsertRowid);
    T[k] = createSession(ID[k]);
  }
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
  await call('POST', '/rest/api/2/project', { key: 'PAY', name: 'Payments', access: 'open' });
  await call('POST', '/rest/api/2/project', { key: 'SEC', name: 'Secret deployments', access: 'private' });
  await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PAY' }, summary: 'Refunds fail after deployment', description: 'The café checkout crashes on Safari.', issuetype: { name: 'Bug' }, labels: ['checkout'] } });
  await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'PAY' }, summary: 'Export invoices', issuetype: { name: 'Task' } } });
  await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SEC' }, summary: 'Rotate deployment keys', issuetype: { name: 'Task' } } });
  await call('POST', '/rest/docs/1.0/spaces', { key: 'ENG', name: 'Engineering' });
  await call('POST', '/rest/docs/1.0/pages', { spaceKey: 'ENG', title: 'Deployment runbook', body: '<p>How we deploy payments.</p>' });
  await call('POST', '/rest/api/2/filter', { name: 'Deployment bugs', jql: 'text ~ deployment', shared: true });
});
after(() => server.close());

test('words become prefix matches; nothing to search for is nothing', () => {
  assert.equal(ftsQuery('Deplo  "keys"'), '"deplo"* "keys"*');
  assert.equal(ftsQuery('  !! '), null);
});

test('one query finds issues, pages, projects, spaces, people and filters', async () => {
  const r = await search('deploy');
  assert.deepEqual(r.issues.map((i) => i.key).sort(), ['PAY-1', 'SEC-1'], 'prefix: deploy → deployment');
  assert.ok(r.pages.some((p) => p.title === 'Deployment runbook'));
  assert.deepEqual(r.projects.map((p) => p.key), ['SEC']);
  assert.deepEqual(r.filters.map((f) => f.name), ['Deployment bugs']);
  assert.ok(typeof r.took === 'number');
  // accents ignored, text inside the description, a highlighted snippet
  const cafe = await search('cafe');
  assert.equal(cafe.issues[0].key, 'PAY-1');
  assert.match(cafe.issues[0].snippet, /\[\[café\]\]/i);
  // labels count; keys go straight to the issue
  assert.equal((await search('checkout')).issues[0].key, 'PAY-1');
  assert.equal((await search('pay-2')).issues[0].key, 'PAY-2');
  assert.equal((await search('Engin')).spaces[0].key, 'ENG');
  assert.equal((await search('lovelace')).people[0].displayName, 'Ada Lovelace');
});

test('only what the person may see', async () => {
  const r = await search('deploy', 'out');
  assert.deepEqual(r.issues.map((i) => i.key), ['PAY-1'], 'not the private project\'s issue');
  assert.deepEqual(r.projects, []);
  // and the index follows edits and deletes
  await call('PUT', '/rest/api/2/issue/PAY-2', { fields: { summary: 'Export receipts as PDF' } });
  assert.equal((await search('receipts')).issues[0].key, 'PAY-2');
  assert.equal((await search('invoices')).issues.length, 0);
  await call('DELETE', '/rest/api/2/issue/PAY-2');
  assert.equal((await search('receipts')).issues.length, 0);
});

test('issues that existed before the index are indexed when the server starts', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trackr-fts-'));
  const file = path.join(dir, 'old.db');
  // a database written by a Trackr without the index: an issue, no issues_fts
  const { execFileSync } = await import('node:child_process');
  const script = `process.env.TRACKR_DB = ${JSON.stringify(file)};
    const { db } = await import(${JSON.stringify(new URL('../src/db.js', import.meta.url).href)});
    const u = db.prepare("INSERT INTO users (email, display_name, password_hash, role) VALUES ('o@x.io','o','x','admin')").run().lastInsertRowid;
    const p = db.prepare("INSERT INTO projects (key, name, type, lead_id) VALUES ('OLD','Old','kanban',?)").run(u).lastInsertRowid;
    const s = db.prepare('SELECT id FROM statuses LIMIT 1').get().id;
    db.prepare("INSERT INTO issues (project_id, number, key, type, summary, status_id) VALUES (?, 1, 'OLD-1', 'Task', 'Quarterly zanzibar report', ?)").run(p, s);`;
  execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script]);
  const out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `process.env.TRACKR_DB = ${JSON.stringify(file)};
    await import(${JSON.stringify(new URL('../src/search.js', import.meta.url).href)});
    const { db } = await import(${JSON.stringify(new URL('../src/db.js', import.meta.url).href)});
    console.log(db.prepare("SELECT COUNT(*) n FROM issues_fts WHERE issues_fts MATCH 'zanzibar*'").get().n);`]).toString().trim();
  assert.equal(out.split('\n').at(-1), '1');
  const raw = new DatabaseSync(file);
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM issues_fts_docsize').get().n, 1);
  raw.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
