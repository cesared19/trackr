# Trackr

A self-hosted issue and project tracker for software teams. It works the way Jira does, so anyone who has used Jira can find their way around: same concepts, same screens, same URLs, same query language, same REST API layout. **There is no seat limit.**

## What's included

| Jira concept | In Trackr |
|---|---|
| Projects with keys | `WEB`, `OPS`… issues are numbered `WEB-1`, `WEB-2`… |
| Issue types | Epic → Story / Task / Bug → Sub-task (same hierarchy rules) |
| Workflow | To Do → In Progress → In Review → Done (status categories To Do / In Progress / Done; resolution set automatically) |
| Fields | Summary, description, assignee, reporter, priority (Highest…Lowest), labels, story points, sprint, parent/epic, due date, watchers |
| Scrum board | **Backlog** (drag issues between sprints, rank, inline create, epic panel) and **Active sprint** board (drag across columns, quick filters, avatar filters, swimlanes by assignee/epic) |
| Sprints | Create, start (duration/goal), complete (open issues move to backlog or next sprint) |
| Kanban board | Continuous-flow board for non-sprint projects |
| Issue view | `/browse/WEB-12` or the `?selectedIssue=` modal on boards, with inline editing, sub-tasks/child issues, comments, History tab |
| JQL | Advanced search with `AND/OR/NOT`, `=, !=, ~, IN, IS EMPTY, >, <`, `ORDER BY`, `currentUser()`, `openSprints()`, `startOfWeek()`, relative dates (`-7d`)… plus a Basic mode |
| Filters | Saved filters (private or shared), CSV export |
| Your work | Assigned to me / Worked on / Watching |
| Attachments | Drag-and-drop files onto any issue, image thumbnails and preview, download, delete (25 MB default limit) |
| Email notifications | Assignee, reporter and watchers are emailed on create, edit, transition, assign, comment and attachment. @mention by email (`@sam@example.com`) notifies and adds a watcher. Users can opt out. |
| Sprint report | Same sections as Jira: burndown with guideline (story points or issue count), completed, not completed, completed outside the sprint, removed, `*` for issues added after start, estimate changes shown as `3 → 5`, full event log |
| Dashboards | Multiple dashboards per user, 5 layouts, share or copy. Gadgets: Filter results, Assigned to me, Watched issues, Activity stream, Pie chart, Issue statistics, Two-dimensional filter statistics, Created vs. resolved, Recently created, Average age, Resolution time, Sprint burndown, Sprint health, Days remaining, Text |
| Reports | Sprint report, velocity (committed vs completed), sprint progress, team workload |
| Integrations | Outgoing webhooks (signed with HMAC-SHA256, event and JQL filters, retries with backoff, delivery log) and personal API tokens for scripts |
| People | Admin and member roles, add/deactivate users, profile and password |
| REST API | `/rest/api/2/...` and `/rest/agile/1.0/...` with Jira-shaped JSON (`{ key, fields: {...} }`) and `{ errorMessages: [] }` errors |

## Quick start (Docker)

```bash
docker compose up -d
```

Open http://localhost:8080. The first account you create becomes the administrator. Data lives in the `trackr-data` volume (a single SQLite file). Back it up by copying `/data/trackr.db` and the `/data/attachments` folder.

## Local development

Requires Node.js 22.13 or newer. There are no native dependencies; it uses Node's built-in SQLite.

```bash
npm install
npm run seed      # optional demo data: 12 users, 2 projects, sprints, issues
npm run dev       # API on :8080, web UI with hot reload on :5173
npm test          # API + JQL tests
```

Demo login after seeding: `admin@example.com` / `password123` (every `*@example.com` user has the same password).

Production without Docker:

```bash
npm run build && npm start   # serves UI + API on :8080
```

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `TRACKR_DB` | `./data/trackr.db` | SQLite database path |
| `ALLOW_SIGNUP` | `true` | Set to `false` to make admins the only ones who can add accounts. The first user can always sign up. |
| `SMTP_URL` | none | e.g. `smtps://user:pass@smtp.example.com:465`. Without it, emails are queued and logged but not sent. |
| `MAIL_FROM` | `Trackr <no-reply@localhost>` | Sender address for notification emails |
| `APP_URL` | `http://localhost:PORT` | Public URL, used for links in emails |
| `MAX_ATTACHMENT_MB` | `25` | Upload size limit per file |
| `TRACKR_ATTACHMENTS_DIR` | `<db folder>/attachments` | Where uploaded files are stored. Back this up along with the database. |

Put it behind HTTPS (nginx, Caddy, or a cloud load balancer) before exposing it outside your network.

## Architecture

```
trackr/
├── server/                 Node.js + Express 5 + SQLite (node:sqlite)
│   ├── src/db.js           schema, migrations, transactions
│   ├── src/auth.js         scrypt passwords, session tokens, Basic auth for scripts
│   ├── src/issues.js       issue service: validation, hierarchy rules, changelog
│   ├── src/jql.js          JQL tokenizer → parser → SQL compiler
│   ├── src/notify.js       email + webhook outbox, delivery worker with retries
│   ├── src/reports.js      sprint report & burndown rebuilt from the changelog
│   ├── src/routes/attachments.js, dashboards.js (+ gadget data), integrations.js (webhooks, tokens)
│   ├── src/routes/api.js   /rest/api/2: issues, projects, users, search, filters, comments
│   ├── src/routes/agile.js /rest/agile/1.0: boards, sprints, backlog, ranking, velocity
│   └── test/               node:test suite
└── client/                 React 18 + React Router + Vite
    └── src/
        ├── pages/          Your work, Projects, Board, Backlog, Issues/Search, Reports, People, Filters
        └── components/     Layout (top nav + project sidebar), IssueDetail, CreateIssueModal, UI kit
```

## Connecting other tools

**Webhooks** (Settings ⚙ → Webhooks): choose events (`issue_created`, `issue_updated`, `issue_deleted`, `comment_*`, `attachment_*`, `sprint_created/started/closed`) and optionally a JQL filter. Trackr POSTs JSON in a Jira-like shape (`webhookEvent`, `user`, `issue`, `changelog`, `comment`, `sprint`). Each request is signed, so the receiver can verify it came from Trackr:

```js
const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex');
if (req.headers['x-trackr-signature'] !== expected) return res.status(401).end();
```

**API tokens** (avatar → Profile): create a token and use it as the password in HTTP Basic auth. Tokens can be revoked at any time and record when they were last used.

## Using the API

Scripts authenticate with HTTP Basic: email plus an API token (recommended) or password, the same way Jira does:

```bash
curl -u admin@example.com:password123 http://localhost:8080/rest/api/2/search \
  -H 'content-type: application/json' \
  -d '{"jql": "project = WEB AND sprint in openSprints() ORDER BY rank"}'

curl -u admin@example.com:password123 http://localhost:8080/rest/api/2/issue \
  -H 'content-type: application/json' \
  -d '{"fields": {"project": {"key": "WEB"}, "issuetype": {"name": "Bug"}, "summary": "Login button misaligned", "priority": {"name": "High"}}}'

curl -u admin@example.com:password123 -X POST http://localhost:8080/rest/api/2/issue/WEB-5/transitions \
  -H 'content-type: application/json' -d '{"transition": {"id": "4"}}'
```

Also: `POST /rest/api/2/issue/{key}/attachments` (multipart field `file`), `GET /rest/api/2/attachment/content/{id}`, `GET /rest/agile/1.0/sprint/{id}/report` (alias `/rest/greenhopper/1.0/rapid/charts/sprintreport?sprintId=`), `/rest/api/2/dashboard`, `/rest/gadget/1.0/{stats,twodimensional,createdvsresolved,timeseries,activity}`, `/rest/webhooks/1.0/webhook`.

Main endpoints: `GET/POST /rest/api/2/issue`, `GET/PUT/DELETE /issue/{key}`, `/issue/{key}/transitions`, `/issue/{key}/comment`, `/issue/{key}/changelog`, `/issue/{key}/watchers`, `GET/POST /search`, `/project`, `/user/search`, `/filter`, `/status`, `/priority`, `/issuetype`; `GET /rest/agile/1.0/board/{projectKey}/backlog|issue|sprint|epic|velocity`, `POST /sprint`, `POST /sprint/{id}` (start/complete), `POST /sprint/{id}/issue`, `POST /backlog/issue`, `PUT /issue/rank`.

## Not built yet

Compared with full Jira: a custom workflow editor (you can add statuses with `POST /rest/api/2/status`, and any status can move to any other), custom fields, per-project permission schemes, issue links (blocks/relates), and inbound email (creating issues by email). The schema and service layer are set up so each of these can be added without restructuring.
