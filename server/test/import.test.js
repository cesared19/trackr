import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { parseCsv, parseJiraDate, wikiToText, splitComment } = await import('../src/jiraImport.js');

const csv = fs.readFileSync(new URL('./fixtures/jira-export.csv', import.meta.url), 'utf8');
let server, base, admin, member, adaId;
const call = async (method, path, body, token = admin) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
before(() => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  adaId = add('ada@x.io', 'Ada Admin', 'admin');
  const memberId = add('maria@x.io', 'Maria L.', 'member');
  admin = createSession(adaId); member = createSession(memberId);
  // SHOP already exists in Trackr, with SHOP-1 taken by an earlier test import
  db.prepare("INSERT INTO projects (key, name, type, lead_id, issue_counter) VALUES ('SHOP','Shop (Trackr)','scrum',?,0)").run(adaId);
  server = createApp().listen(0); base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

test('CSV parsing and Jira value formats', () => {
  assert.deepEqual(parseCsv('a,"b ""q"", c",d\r\n1,"two\nlines",3\n'), [['a', 'b "q", c', 'd'], ['1', 'two\nlines', '3']]);
  assert.deepEqual(parseCsv('﻿x;y\n1;2'), [['x', 'y'], ['1', '2']]);
  assert.equal(parseJiraDate('10/Nov/26 3:04 PM'), new Date(2026, 10, 10, 15, 4).toISOString());
  assert.equal(parseJiraDate('10/Nov/2026 15:04'), new Date(2026, 10, 10, 15, 4).toISOString());
  assert.equal(parseJiraDate('2026-09-01 08:00'), new Date(2026, 8, 1, 8, 0).toISOString());
  assert.equal(parseJiraDate('nonsense'), null);
  assert.equal(wikiToText('h2. Goals\n* *fast* and [docs|https://x.io]\n{code:js}a()\n{code}'), '## Goals\n- **fast** and docs (https://x.io)\n    a()');
  assert.deepEqual(splitComment('10/Oct/26 11:00 AM;acc-ana;Looks good; ship it').body, 'Looks good; ship it');
});

test('only admins can import', async () => {
  const r = await call('POST', '/rest/import/1.0/jira/preview', { csv }, member);
  assert.equal(r.status, 403);
  assert.equal((await call('POST', '/rest/import/1.0/jira/preview', { csv: 'hello,world\n1,2' })).status, 400);
});

test('preview shows what will happen without changing anything', async () => {
  const before = db.prepare('SELECT COUNT(*) n FROM issues').get().n;
  const { status, body: p } = await call('POST', '/rest/import/1.0/jira/preview', { csv });
  assert.equal(status, 200);
  assert.equal(p.rows, 7);
  assert.equal(p.issues, 6);
  assert.equal(p.problemCount, 1); // the row without a summary
  assert.deepEqual(p.projects.map((x) => [x.key, x.exists, x.issues, x.type]), [['SHOP', true, 5, 'scrum'], ['MKT', false, 1, 'kanban']]);
  assert.equal(p.statuses.find((s) => s.name === 'Code Review').category, 'inprogress');
  assert.equal(p.statuses.find((s) => s.name === 'Backlog').exists, false);
  assert.equal(p.types.find((t) => t.name === 'Spike').becomes, 'Task');
  assert.equal(p.people.find((x) => x.name === 'ada@x.io').match.displayName, 'Ada Admin');
  assert.equal(p.people.find((x) => x.name === 'Ben Ortiz').match, null);
  assert.equal(p.comments, 2);
  assert.equal(p.sprints, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM issues').get().n, before);
});

test('import keeps keys, people, sprints, comments and hierarchy', async () => {
  const mariaId = db.prepare("SELECT id FROM users WHERE email = 'maria@x.io'").get().id;
  const { status, body: r } = await call('POST', '/rest/import/1.0/jira', { csv, people: { 'Maria Lopez': String(mariaId), 'Ana Ruiz': 'create' }, projects: { MKT: { name: 'Growth', type: 'kanban' } } });
  assert.equal(status, 200, JSON.stringify(r));
  assert.equal(r.issues, 6);
  assert.deepEqual(r.projectsCreated, ['MKT']);
  assert.deepEqual(r.usersCreated.sort(), ['Ana Ruiz', 'Ben Ortiz']);
  assert.equal(r.skipped.length, 1);

  const get = async (key) => (await call('GET', `/rest/api/2/issue/${key}?expand=renderedFields`)).body;
  const epic = await get('SHOP-1');
  assert.equal(epic.fields.issuetype.name, 'Epic');
  assert.equal(epic.fields.assignee.displayName, 'Maria L.');
  assert.match(epic.fields.description, /\*\*checkout\*\* flow\.\n## Goals\n- faster/);
  const story = await get('SHOP-2');
  assert.equal(story.fields.parent.key, 'SHOP-1');
  assert.equal(story.fields.status.name, 'Done');
  assert.equal(story.fields.priority.name, 'Medium'); // Major
  assert.deepEqual(story.fields.labels, ['payments', 'frontend']);
  assert.equal(story.fields.created, new Date(2026, 9, 2, 10, 15).toISOString());
  const { comments } = (await call('GET', '/rest/api/2/issue/SHOP-2/comment')).body;
  assert.equal(comments.length, 2);
  assert.equal(comments[0].body, 'Looks good; ship it');
  assert.equal(comments[0].author.displayName, 'Ana Ruiz');
  assert.equal(comments[0].created, new Date(2026, 9, 10, 11, 0).toISOString());
  assert.equal(comments[1].author.displayName, 'Maria L.');
  const bug = await get('SHOP-3');
  assert.equal(bug.fields.priority.name, 'Highest');
  assert.equal(bug.fields.status.name, 'Code Review');
  assert.equal(bug.fields.duedate, '2026-12-20');
  const sub = await get('SHOP-4');
  assert.equal(sub.fields.parent.key, 'SHOP-3');
  assert.equal(sub.fields.issuetype.name, 'Subtask');
  assert.equal((await get('SHOP-7')).fields.issuetype.name, 'Task');
  const mkt = await get('MKT-12');
  assert.equal(mkt.fields.assignee.displayName, 'Ada Admin');
  assert.equal(mkt.fields.resolution.name, "Won't Do");

  // Sprint 1 was carried over into Sprint 2, so it's closed; Sprint 2 still has open work, so it's the active one
  const sprints = db.prepare("SELECT s.name, s.state FROM sprints s JOIN projects p ON p.id = s.project_id WHERE p.key = 'SHOP' ORDER BY s.name").all();
  assert.deepEqual(sprints.map((s) => [s.name, s.state]), [['SHOP Sprint 1', 'closed'], ['SHOP Sprint 2', 'active']]);
  assert.equal(sub.fields.sprint?.name ?? db.prepare("SELECT s.name FROM issues i JOIN sprints s ON s.id = i.sprint_id WHERE i.key = 'SHOP-4'").get().name, 'SHOP Sprint 2');
  // new numbers continue after Jira's
  const created = await call('POST', '/rest/api/2/issue', { fields: { project: { key: 'SHOP' }, summary: 'After import', issuetype: { name: 'Task' } } });
  assert.equal(created.body.key, 'SHOP-8');
  assert.equal(db.prepare("SELECT name FROM projects WHERE key = 'MKT'").get().name, 'Growth');
  // placeholders can't sign in until an admin gives them an email and password
  const ben = db.prepare("SELECT * FROM users WHERE display_name = 'Ben Ortiz'").get();
  assert.equal(ben.active, 0);
  const login = await fetch(`${base}/rest/auth/1/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: ben.email, password: 'x' }) });
  assert.equal(login.status, 401);
  const upd = await call('PUT', `/rest/api/2/user/${ben.id}`, { emailAddress: 'ben@x.io', password: 'password2', active: true });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.emailAddress, 'ben@x.io');
  // the attachment became a link back to Jira
  const links = (await call('GET', '/rest/api/3/issue/SHOP-2/remotelink')).body;
  assert.match(links[0].object.title, /mock\.png/);
});

test('importing the same file again skips what is already there', async () => {
  const r = await call('POST', '/rest/import/1.0/jira', { csv });
  assert.equal(r.status, 400);
  assert.match(r.body.errorMessages[0], /every issue in this file was skipped/);
});
