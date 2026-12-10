import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.TRACKR_DB = ':memory:';
const { createApp } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { hashPassword, createSession } = await import('../src/auth.js');
const { parseDuration, formatDuration } = await import('../src/fields.js');

let server, base, admin, member;
const call = async (method, path, body, token = admin) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const issue = async (key) => (await call('GET', `/rest/api/2/issue/${key}`)).body.fields;
const q = async (jql) => (await call('GET', `/rest/api/2/search?jql=${encodeURIComponent(jql)}`)).body;

before(async () => {
  const add = (email, name, role) => Number(db.prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?,?,?,?)').run(email, name, hashPassword('password1'), role).lastInsertRowid);
  admin = createSession(add('ada@x.io', 'Ada', 'admin'));
  member = createSession(add('bo@x.io', 'Bo', 'member'));
  server = createApp().listen(0); base = `http://localhost:${server.address().port}`;
  assert.equal((await call('POST', '/rest/api/2/project', { key: 'FLD', name: 'Fields' })).status, 201);
});
after(() => server.close());

test('durations use Jira units (1d = 8h, 1w = 5d)', () => {
  assert.equal(parseDuration('1w 2d 3h 30m'), (5 * 8 + 16 + 3) * 3600 + 1800);
  assert.equal(parseDuration('90'), 5400);
  assert.equal(parseDuration('1.5h'), 5400);
  assert.equal(formatDuration(5400), '1h 30m');
  assert.equal(formatDuration(9 * 3600), '1d 1h');
  assert.throws(() => parseDuration('soon'));
});

test('field settings: defaults, saving, only lead or admin', async () => {
  const cfg = (await call('GET', '/rest/api/2/project/FLD/fieldconfig')).body;
  const sev = cfg.fields.find((f) => f.id === 'severity');
  assert.deepEqual(sev.types, ['Bug']);
  assert.deepEqual(sev.options, ['Critical', 'Major', 'Minor', 'Trivial']);
  assert.ok(cfg.resolutions.includes("Won't Do"));
  assert.equal((await call('PUT', '/rest/api/2/project/FLD/fieldconfig', { fields: [{ id: 'severity', on: true, types: null }] }, member)).status, 403);
  const r = await call('PUT', '/rest/api/2/project/FLD/fieldconfig', { fields: [{ id: 'severity', on: true, types: ['Bug', 'Task'], required: true, options: ['S1', 'S2', 'S3'] }, { id: 'environment', on: false, types: null }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.fields.find((f) => f.id === 'severity').options, ['S1', 'S2', 'S3']);
  assert.equal(r.body.fields.find((f) => f.id === 'environment').on, false);
  assert.equal((await call('PUT', '/rest/api/2/project/FLD/fieldconfig', { fields: [{ id: 'nope', on: true }] })).status, 400);
  // createmeta follows the settings
  const meta = (await call('GET', '/rest/api/3/issue/createmeta/FLD/issuetypes/4')).body.fields.map((f) => f.fieldId);
  assert.ok(meta.includes('customfield_10200') && !meta.includes('environment'));
  const story = (await call('GET', '/rest/api/3/issue/createmeta/FLD/issuetypes/2')).body.fields.map((f) => f.fieldId);
  assert.ok(!story.includes('customfield_10200'));
});

test('components and versions: Jira paths, set on issues, JQL', async () => {
  assert.equal((await call('POST', '/rest/api/2/component', { project: 'FLD', name: 'API' })).status, 201);
  const ui = (await call('POST', '/rest/api/3/component', { project: 'FLD', name: 'UI', description: 'Web app' })).body;
  assert.equal((await call('POST', '/rest/api/2/component', { project: 'FLD', name: 'api' })).status, 400, 'names are unique per project');
  const v1 = (await call('POST', '/rest/api/2/version', { project: 'FLD', name: '1.0', releaseDate: '2026-12-01', released: true })).body;
  await call('POST', '/rest/api/2/version', { project: 'FLD', name: '1.1' });
  assert.deepEqual((await call('GET', '/rest/api/3/project/FLD/components')).body.map((c) => c.name), ['API', 'UI']);
  assert.equal((await call('GET', '/rest/api/3/project/FLD/versions')).body[0].released, true);

  const created = (await call('POST', '/rest/api/2/issue', { fields: { project: 'FLD', issuetype: 'Bug', summary: 'Crash on save',
    components: [{ name: 'UI' }, 'API'], fixVersions: [{ name: '1.1' }], versions: [{ id: v1.id }], severity: 'S1',
    environment: 'Safari 18', startDate: '2026-12-01', timetracking: { originalEstimate: '1d' }, flagged: true } })).body;
  const f = await issue(created.key);
  assert.deepEqual(f.components.map((c) => c.name), ['API', 'UI']);
  assert.deepEqual(f.fixVersions.map((v) => v.name), ['1.1']);
  assert.deepEqual(f.versions.map((v) => v.name), ['1.0']);
  assert.equal(f.severity, 'S1');
  assert.equal(f.environment, 'Safari 18');
  assert.equal(f.startDate, '2026-12-01');
  assert.equal(f.timetracking.originalEstimate, '1d');
  assert.equal(f.timetracking.remainingEstimate, '1d');
  assert.equal(f.flagged, true);
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: 'FLD', issuetype: 'Bug', summary: 'x', components: ['Nope'] } })).status, 400);
  assert.equal((await call('POST', '/rest/api/2/issue', { fields: { project: 'FLD', issuetype: 'Bug', summary: 'x', severity: 'Blocker' } })).status, 400);

  assert.equal((await q('component = UI')).total, 1);
  assert.equal((await q('component is EMPTY')).total, 0);
  assert.equal((await q('fixVersion = "1.1" AND affectedVersion in releasedVersions()')).total, 1);
  assert.equal((await q('severity = S1 AND flagged = Impediment')).total, 1);
  assert.equal((await q('environment ~ safari AND startDate >= 2026-11-30')).total, 1);
  assert.equal((await q('originalEstimate >= 4h')).total, 1);

  // removing a component takes it off issues; history records the change
  await call('PUT', `/rest/api/2/issue/${created.key}`, { fields: { components: ['API'] } });
  assert.deepEqual((await issue(created.key)).components.map((c) => c.name), ['API']);
  const hist = (await call('GET', `/rest/api/2/issue/${created.key}/changelog`)).body.values.map((h) => h.items[0]);
  assert.ok(hist.some((h) => h.field === 'Component' && h.fromString === 'API, UI' && h.toString === 'API'));
  assert.equal((await call('DELETE', `/rest/api/2/component/${ui.id}`)).status, 204);

  // v3: shapes and update verbs
  const v3 = (await call('GET', `/rest/api/3/issue/${created.key}`)).body.fields;
  assert.equal(v3.customfield_10200.value, 'S1');
  assert.equal(v3.customfield_10021[0].value, 'Impediment');
  assert.equal(v3.environment.type, 'doc');
  assert.equal(v3.timeoriginalestimate, 8 * 3600);
  assert.equal((await call('PUT', `/rest/api/3/issue/${created.key}`, { update: { fixVersions: [{ add: { name: '1.0' } }], components: [{ remove: { name: 'API' } }] }, fields: { customfield_10021: null } })).status, 204);
  const after = await issue(created.key);
  assert.deepEqual(after.fixVersions.map((v) => v.name), ['1.0', '1.1']);
  assert.deepEqual(after.components, []);
  assert.equal(after.flagged, false);
});

test('resolution, links and work log', async () => {
  const a = (await call('POST', '/rest/api/2/issue', { fields: { project: 'FLD', issuetype: 'Task', summary: 'Backend', timetracking: { originalEstimate: '4h' } } })).body.key;
  const b = (await call('POST', '/rest/api/2/issue', { fields: { project: 'FLD', issuetype: 'Task', summary: 'Frontend' } })).body.key;
  assert.equal((await call('PUT', `/rest/api/2/issue/${a}`, { fields: { resolution: "Won't Do" } })).status, 400, 'only done issues get a resolution');
  assert.equal((await call('POST', `/rest/api/2/issue/${b}/transitions`, { transition: { name: 'Done' }, fields: { resolution: { name: 'Duplicate' } } })).status, 204);
  assert.equal((await issue(b)).resolution.name, 'Duplicate');
  assert.equal((await q('resolution = Duplicate')).total, 1);

  // Jira: inwardIssue blocks outwardIssue
  assert.equal((await call('POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, inwardIssue: { key: a }, outwardIssue: { key: b } })).status, 201);
  const la = (await issue(a)).issuelinks;
  assert.equal(la[0].type.outward, 'blocks');
  assert.equal(la[0].outwardIssue.key, b);
  assert.equal((await issue(b)).issuelinks[0].inwardIssue.key, a);
  assert.deepEqual((await q(`issue in linkedIssues(${a}, "blocks")`)).issues.map((i) => i.key), [b]);
  assert.deepEqual((await q('issueLinkType = "is blocked by"')).issues.map((i) => i.key), [b]);
  assert.equal((await call('DELETE', `/rest/api/2/issueLink/${la[0].id}`)).status, 204);
  assert.equal((await issue(a)).issuelinks.length, 0);

  const w = await call('POST', `/rest/api/2/issue/${a}/worklog`, { timeSpent: '1h 30m', comment: 'Wiring' });
  assert.equal(w.status, 201);
  let t = (await issue(a)).timetracking;
  assert.equal(t.timeSpent, '1h 30m');
  assert.equal(t.remainingEstimate, '2h 30m');
  assert.equal((await call('DELETE', `/rest/api/2/issue/${a}/worklog/${w.body.id}`, null, member)).status, 403);
  assert.equal((await call('DELETE', `/rest/api/2/issue/${a}/worklog/${w.body.id}`)).status, 204);
  t = (await issue(a)).timetracking;
  assert.equal(t.timeSpent, undefined);
  assert.equal(t.remainingEstimate, '4h');
  assert.equal((await call('POST', `/rest/api/2/issue/${a}/worklog`, { timeSpent: '' })).status, 400);
});

test('custom fields: create, values, JQL, v3, delete', async () => {
  const bad = await call('POST', '/rest/api/2/project/FLD/customfield', { name: 'Team', type: 'select', options: [] });
  assert.equal(bad.status, 400);
  assert.equal((await call('POST', '/rest/api/2/project/FLD/customfield', { name: 'Severity', type: 'text' })).body.errors.name !== undefined, true);
  const team = (await call('POST', '/rest/api/2/project/FLD/customfield', { name: 'Team', type: 'select', options: ['Core', 'Growth'] })).body;
  const steps = (await call('POST', '/rest/api/2/project/FLD/customfield', { name: 'Steps to reproduce', type: 'paragraph', types: ['Bug'] })).body;
  const cost = (await call('POST', '/rest/api/2/project/FLD/customfield', { name: 'Cost', type: 'number' })).body;
  assert.equal(team.key, `customfield_${20000 + Number(team.id)}`);

  const k = (await call('POST', '/rest/api/2/issue', { fields: { project: 'FLD', issuetype: 'Bug', summary: 'Custom', [team.key]: 'core', custom: { [steps.key]: '1. Open\n2. Click', [cost.key]: '12.5' } } })).body.key;
  const f = await issue(k);
  assert.equal(f.custom[team.key], 'Core');
  assert.equal(f.custom[cost.key], 12.5);
  assert.equal((await call('PUT', `/rest/api/2/issue/${k}`, { fields: { [team.key]: 'Nope' } })).status, 400);
  assert.equal((await q('Team = Core')).total, 1);
  assert.equal((await q(`cf[${20000 + Number(cost.id)}] > 10`)).total, 1);
  assert.equal((await q('"Steps to reproduce" ~ click')).total, 1);
  assert.equal((await q('Team is EMPTY AND project = FLD')).total >= 1, true);

  const v3 = (await call('GET', `/rest/api/3/issue/${k}`)).body.fields;
  assert.deepEqual(v3[team.key], { value: 'Core', id: 'Core' });
  assert.equal(v3[steps.key].type, 'doc');
  assert.ok((await call('GET', '/rest/api/3/field')).body.some((x) => x.id === team.key && x.name === 'Team'));
  assert.equal((await call('PUT', `/rest/api/3/issue/${k}`, { fields: { [team.key]: { value: 'Growth' } } })).status, 204);
  assert.equal((await issue(k)).custom[team.key], 'Growth');

  assert.equal((await call('DELETE', `/rest/api/2/project/FLD/customfield/${team.id}`)).status, 204);
  assert.equal((await issue(k)).custom[team.key], undefined);
  assert.equal((await q('Team = Core')).status ?? 'error', 'error');
});

test('comments carry attachments', async () => {
  const k = (await call('POST', '/rest/api/2/issue', { fields: { project: 'FLD', issuetype: 'Task', summary: 'With files' } })).body.key;
  const fd = new FormData();
  fd.append('file', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
  const up = await (await fetch(`${base}/rest/api/2/issue/${k}/attachments`, { method: 'POST', headers: { authorization: `Bearer ${admin}` }, body: fd })).json();
  assert.equal((await call('POST', `/rest/api/2/issue/${k}/comment`, { body: '', attachmentIds: [up[0].id] }, member)).status, 403, "someone else's upload");
  const c = await call('POST', `/rest/api/2/issue/${k}/comment`, { body: '', attachmentIds: [up[0].id] });
  assert.equal(c.status, 201);
  assert.equal(c.body.attachments[0].filename, 'notes.txt');
  assert.equal((await call('POST', `/rest/api/2/issue/${k}/comment`, { body: 'again', attachmentIds: [up[0].id] })).status, 400, 'already used');
  const list = (await call('GET', `/rest/api/2/issue/${k}/attachments`)).body;
  assert.equal(list[0].commentId, c.body.id);
  assert.equal((await call('POST', `/rest/api/2/issue/${k}/comment`, { body: '  ' })).status, 400);
});

test('Jira CSV: components, versions, severity, estimates, work log, links, fill in existing', async () => {
  const csv = [
    'Summary,Issue key,Issue Type,Status,Project key,Component/s,Component/s,Fix Version/s,Affects Version/s,Environment,Custom field (Severity),Custom field (Flagged),Original Estimate,Remaining Estimate,Time Spent,Log Work,Outward issue link (Blocks),Inward issue link (Duplicate),Custom field (Start date)',
    'Login fails,CSV-1,Bug,To Do,CSV,Auth,UI,2.0,1.9,iOS 18,S0 - Blocker,Impediment,7200,3600,3600,"Debugging;10/Dec/26 3:04 PM;Ada;3600",CSV-2,,01/Dec/26',
    'Session expiry,CSV-2,Task,To Do,CSV,Auth,,2.0,,,,,,,,,,CSV-1,',
  ].join('\n');
  const prev = (await call('POST', '/rest/import/1.0/jira/preview', { csv })).body;
  assert.equal(prev.fields.components, 2);
  assert.equal(prev.fields.links, 2);
  const r = (await call('POST', '/rest/import/1.0/jira', { csv })).body;
  assert.equal(r.issues, 2);
  assert.equal(r.issueLinks, 2);
  assert.equal(r.worklogs, 1);
  const f = await issue('CSV-1');
  assert.deepEqual(f.components.map((c) => c.name), ['Auth', 'UI']);
  assert.deepEqual(f.fixVersions.map((v) => v.name), ['2.0']);
  assert.deepEqual(f.versions.map((v) => v.name), ['1.9']);
  assert.equal(f.severity, 'S0 - Blocker');
  assert.equal(f.environment, 'iOS 18');
  assert.equal(f.flagged, true);
  assert.equal(f.startDate, '2026-12-01');
  assert.equal(f.timetracking.originalEstimate, '2h');
  assert.equal(f.timetracking.timeSpent, '1h');
  assert.ok(r.warnings.some((w) => /S0 - Blocker/.test(w.reason)), 'new severity added to the options');
  assert.deepEqual(f.issuelinks.map((l) => [l.type.name, l.outwardIssue?.key ?? l.inwardIssue?.key]).sort(), [['Blocks', 'CSV-2'], ['Duplicate', 'CSV-2']]);
  assert.equal((await call('GET', '/rest/api/2/issue/CSV-2/worklog')).body.total, 0);
  assert.equal((await call('GET', '/rest/api/2/issue/CSV-1/worklog')).body.worklogs[0].timeSpent, '1h');

  // An earlier import that didn't bring these fields: fill them in without touching what's set
  db.prepare("UPDATE issues SET environment = 'edited in Trackr', severity = NULL WHERE key = 'CSV-1'").run();
  db.prepare("DELETE FROM issue_components WHERE issue_id = (SELECT id FROM issues WHERE key = 'CSV-1')").run();
  assert.equal((await call('POST', '/rest/import/1.0/jira', { csv })).status, 400, 'nothing new without the option');
  const again = (await call('POST', '/rest/import/1.0/jira', { csv, updateExisting: true })).body;
  assert.equal(again.issues, 0);
  assert.equal(again.updated, 1);
  const g = await issue('CSV-1');
  assert.equal(g.environment, 'edited in Trackr');
  assert.equal(g.severity, 'S0 - Blocker');
  assert.deepEqual(g.components.map((c) => c.name), ['Auth', 'UI']);
  assert.equal(g.issuelinks.length, 2, 'links not doubled');
});
