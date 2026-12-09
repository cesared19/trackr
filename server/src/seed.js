// Seeds a demo workspace: 12 users (more than the 10-seat free tier), 2 projects, epics, sprints and issues.
// Usage: npm run seed            (refuses if data exists)
//        npm run seed -- --force (adds demo data anyway)
import { db, tx } from './db.js';
import { hashPassword, pickColor } from './auth.js';
import { createIssue, updateIssue } from './issues.js';

if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0 && !process.argv.includes('--force')) {
  console.log('Database already has users; skipping seed. Pass --force to add demo data anyway.');
  process.exit(0);
}

const PASSWORD = 'password123';
const people = [
  ['admin@example.com', 'Alex Admin', 'admin'], ['sam@example.com', 'Sam Rivera'], ['priya@example.com', 'Priya Shah'],
  ['jordan@example.com', 'Jordan Lee'], ['mei@example.com', 'Mei Chen'], ['omar@example.com', 'Omar Haddad'],
  ['lucia@example.com', 'Lucía Gómez'], ['ken@example.com', 'Ken Watanabe'], ['ava@example.com', 'Ava Brooks'],
  ['noah@example.com', 'Noah Fischer'], ['zoe@example.com', 'Zoe Martin'], ['ravi@example.com', 'Ravi Kumar'],
];

tx(() => {
  const hash = hashPassword(PASSWORD);
  const ins = db.prepare('INSERT OR IGNORE INTO users (email, display_name, password_hash, role, avatar_color) VALUES (?,?,?,?,?)');
  for (const [e, n, r = 'member'] of people) ins.run(e, n, hash, r, pickColor(e));
});
const uid = (email) => db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
const U = Object.fromEntries(people.map(([e]) => [e.split('@')[0], uid(e)]));

function project(key, name, type, lead, description) {
  if (db.prepare('SELECT 1 FROM projects WHERE key = ?').get(key)) return null;
  const id = Number(db.prepare('INSERT INTO projects (key, name, description, type, lead_id) VALUES (?,?,?,?,?)').run(key, name, description, type, lead).lastInsertRowid);
  return id;
}
const sprint = (pid, name, state, goal = '', daysAgo = 0) => {
  const start = state === 'future' ? null : new Date(Date.now() - daysAgo * 864e5).toISOString();
  const end = start ? new Date(Date.parse(start) + 14 * 864e5).toISOString() : null;
  return Number(db.prepare('INSERT INTO sprints (project_id, name, goal, state, start_date, end_date, completed_at) VALUES (?,?,?,?,?,?,?)')
    .run(pid, name, goal, state, start, end, state === 'closed' ? end : null).lastInsertRowid);
};

const web = project('WEB', 'Web Platform', 'scrum', U.sam, 'Customer-facing web app and APIs.');
if (web) {
  const s1 = sprint(web, 'WEB Sprint 1', 'closed', 'Ship sign-up flow', 30);
  const s2 = sprint(web, 'WEB Sprint 2', 'closed', 'Billing MVP', 16);
  const s3 = sprint(web, 'WEB Sprint 3', 'active', 'Dashboards & performance', 3);
  const s4 = sprint(web, 'WEB Sprint 4', 'future', 'Notifications');

  const mk = (f, reporter = U.sam) => createIssue({ project: 'WEB', ...f }, reporter);
  const eAuth = mk({ issuetype: 'Epic', summary: 'Authentication & onboarding', description: 'Everything needed for users to sign up and get started.', priority: 'High' });
  const eBill = mk({ issuetype: 'Epic', summary: 'Billing', description: 'Plans, invoices and payment methods.' });
  const eDash = mk({ issuetype: 'Epic', summary: 'Analytics dashboards', priority: 'High' });
  const eNotif = mk({ issuetype: 'Epic', summary: 'Notifications' });

  const rows = [
    // [type, summary, epic, sprint, status, assignee, points, priority, labels]
    ['Story', 'As a visitor I can sign up with email', eAuth, s1, 'Done', U.priya, 5, 'High', ['frontend']],
    ['Story', 'Email verification link', eAuth, s1, 'Done', U.jordan, 3, 'Medium', ['backend']],
    ['Bug', 'Password reset email not sent for uppercase emails', eAuth, s1, 'Done', U.jordan, 2, 'Highest', ['backend']],
    ['Story', 'Onboarding checklist on first login', eAuth, s2, 'Done', U.mei, 5, 'Medium', ['frontend', 'ux']],
    ['Story', 'Choose a plan during checkout', eBill, s2, 'Done', U.omar, 8, 'High', ['backend', 'payments']],
    ['Task', 'Set up payment provider webhooks', eBill, s2, 'Done', U.omar, 3, 'Medium', ['backend', 'payments']],
    ['Story', 'Download invoices as PDF', eBill, s3, 'In Review', U.lucia, 5, 'Medium', ['backend']],
    ['Story', 'Team usage dashboard', eDash, s3, 'In Progress', U.priya, 8, 'High', ['frontend']],
    ['Story', 'Export dashboard data to CSV', eDash, s3, 'To Do', U.ken, 3, 'Low', ['frontend']],
    ['Bug', 'Dashboard chart flickers on resize', eDash, s3, 'In Progress', U.mei, 2, 'High', ['frontend', 'bug-bash']],
    ['Task', 'Add caching layer for metrics queries', eDash, s3, 'To Do', U.jordan, 5, 'Medium', ['backend', 'performance']],
    ['Bug', 'Slow page load on /projects for large teams', null, s3, 'To Do', null, 3, 'Highest', ['performance']],
    ['Story', 'In-app notification centre', eNotif, s4, 'To Do', U.ava, 8, 'Medium', ['frontend']],
    ['Story', 'Email digest of weekly activity', eNotif, s4, 'To Do', U.noah, 5, 'Low', ['backend']],
    ['Story', 'Slack integration for issue updates', eNotif, null, 'To Do', null, 8, 'Medium', ['integrations']],
    ['Task', 'Upgrade frontend build tooling', null, null, 'To Do', U.zoe, 2, 'Low', ['tech-debt']],
    ['Bug', 'Typo on pricing page', null, null, 'To Do', null, 1, 'Lowest', ['copy']],
    ['Story', 'Dark mode', null, null, 'To Do', null, 13, 'Low', ['frontend', 'ux']],
  ];
  const created = rows.map(([type, summary, epic, sp, status, assignee, points, priority, labels]) =>
    mk({ issuetype: type, summary, parent: epic?.key, sprint: sp, status, assignee, storyPoints: points, priority, labels,
      description: `Acceptance criteria:\n- ${summary.toLowerCase()} works end to end\n- covered by tests` }));
  const team = created.find((i) => i.summary === 'Team usage dashboard');
  createIssue({ project: 'WEB', issuetype: 'Subtask', summary: 'Design chart components', parent: team.key, assignee: U.mei, status: 'Done' }, U.priya);
  createIssue({ project: 'WEB', issuetype: 'Subtask', summary: 'Wire up metrics API', parent: team.key, assignee: U.priya, status: 'In Progress' }, U.priya);
  createIssue({ project: 'WEB', issuetype: 'Subtask', summary: 'Write e2e test', parent: team.key }, U.priya);
  // Some history
  updateIssue(team.key, { status: 'In Progress' }, U.priya);
  db.prepare('INSERT INTO comments (issue_id, author_id, body) VALUES (?,?,?)').run(team.id, U.sam, 'Can we include per-member breakdown in v1?');
  db.prepare('INSERT INTO comments (issue_id, author_id, body) VALUES (?,?,?)').run(team.id, U.priya, 'Yes — added as a sub-task. Should land this sprint.');

  // ---- Backfill a realistic timeline so sprint reports, burndowns and dashboards have data ----
  const iso = (t) => new Date(t).toISOString();
  const st = Object.fromEntries(db.prepare('SELECT id, name FROM statuses').all().map((s) => [s.name, s.id]));
  const log = db.prepare('INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, from_id, to_id, created_at) VALUES (?,?,?,?,?,?,?,?)');
  const base = Date.now() - 40 * 864e5;
  db.prepare('SELECT id FROM issues WHERE project_id = ?').all(web).forEach(({ id }, n) =>
    db.prepare('UPDATE issues SET created_at = ?, updated_at = ? WHERE id = ?').run(iso(base + n * 36e5), iso(base + n * 36e5), id));
  for (const sp of db.prepare('SELECT * FROM sprints WHERE project_id = ? AND start_date IS NOT NULL').all(web)) {
    const t0 = Date.parse(sp.start_date);
    const tEnd = Math.min(Date.parse(sp.completed_at ?? sp.end_date), Date.now() - 36e5);
    db.prepare('UPDATE sprints SET activated_at = start_date WHERE id = ?').run(sp.id);
    const issues = db.prepare("SELECT i.*, s.name AS status_name FROM issues i JOIN statuses s ON s.id = i.status_id WHERE i.sprint_id = ? AND i.type != 'Subtask' ORDER BY i.id").all(sp.id);
    issues.forEach((i, n) => {
      if (i.status_name === 'To Do') return;
      const span = tEnd - t0;
      const startedAt = t0 + span * (0.1 + 0.08 * (n % 4));
      log.run(i.id, i.assignee_id, 'status', 'To Do', 'In Progress', String(st['To Do']), String(st['In Progress']), iso(startedAt));
      if (i.status_name === 'In Review') log.run(i.id, i.assignee_id, 'status', 'In Progress', 'In Review', String(st['In Progress']), String(st['In Review']), iso(startedAt + span * 0.2));
      if (i.status_name === 'Done') {
        const doneAt = startedAt + span * (0.25 + 0.1 * (n % 5));
        log.run(i.id, i.assignee_id, 'status', 'In Progress', 'Done', String(st['In Progress']), String(st.Done), iso(doneAt));
        log.run(i.id, i.assignee_id, 'resolution', null, 'Done', null, null, iso(doneAt));
        db.prepare('UPDATE issues SET resolved_at = ?, updated_at = ? WHERE id = ?').run(iso(doneAt), iso(doneAt), i.id);
      }
    });
    if (sp.state === 'closed')
      db.prepare('UPDATE sprints SET completion_snapshot = ? WHERE id = ?').run(JSON.stringify(issues.map((i) => ({ id: i.id, key: i.key, points: i.story_points, done: i.status_name === 'Done' }))), sp.id);
  }
  // Sprint 3 scope change: the perf bug was pulled in on day 1, and the dashboard story was re-estimated 5 -> 8
  const s3row = db.prepare('SELECT * FROM sprints WHERE id = ?').get(s3);
  const day1 = iso(Date.parse(s3row.start_date) + 864e5);
  const perf = created.find((i) => i.summary.startsWith('Slow page load'));
  log.run(perf.id, U.sam, 'Sprint', null, s3row.name, null, String(s3), day1);
  log.run(team.id, U.priya, 'Story Points', '5', '8', '5', '8', day1);
}

const ops = project('OPS', 'Infrastructure', 'kanban', U.ravi, 'Infra, CI/CD and on-call work.');
if (ops) {
  const mk = (f) => createIssue({ project: 'OPS', ...f }, U.ravi);
  [
    ['Task', 'Rotate database credentials', 'In Progress', U.ravi, 'High', ['security']],
    ['Task', 'Move CI runners to larger instances', 'To Do', U.noah, 'Medium', ['ci']],
    ['Bug', 'Nightly backup job failing intermittently', 'In Review', U.ken, 'Highest', ['backups']],
    ['Task', 'Set up uptime alerts for API', 'Done', U.zoe, 'High', ['monitoring']],
    ['Task', 'Document on-call runbook', 'To Do', null, 'Low', ['docs']],
    ['Task', 'Upgrade Postgres to latest minor', 'To Do', U.ravi, 'Medium', ['database']],
  ].forEach(([type, summary, status, assignee, priority, labels]) => mk({ issuetype: type, summary, status, assignee, priority, labels }));
}

db.prepare("INSERT INTO filters (owner_id, name, jql, shared) VALUES (?, 'Open bugs', 'type = Bug AND resolution = Unresolved ORDER BY priority DESC', 1)").run(U.admin);
db.prepare("INSERT INTO filters (owner_id, name, jql, shared) VALUES (?, 'Unassigned in current sprint', 'sprint in openSprints() AND assignee is EMPTY', 1)").run(U.admin);

console.log(`Seeded demo workspace. Log in as admin@example.com (or any *@example.com user) with password "${PASSWORD}".`);
