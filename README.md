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
| Reports | Sprint progress, velocity (committed vs completed), team workload |
| People | Admin and member roles, add/deactivate users, profile and password |
| REST API | `/rest/api/2/...` and `/rest/agile/1.0/...` with Jira-shaped JSON (`{ key, fields: {...} }`) and `{ errorMessages: [] }` errors |

## Quick start (Docker)

```bash
docker compose up -d
```

Open http://localhost:8080. The first account you create becomes the administrator. Data lives in the `trackr-data` volume (a single SQLite file). Back it up by copying `/data/trackr.db`.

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

Put it behind HTTPS (nginx, Caddy, or a cloud load balancer) before exposing it outside your network.

## Architecture

```
trackr/
├── server/                 Node.js + Express 5 + SQLite (node:sqlite)
│   ├── src/db.js           schema, migrations, transactions
│   ├── src/auth.js         scrypt passwords, session tokens, Basic auth for scripts
│   ├── src/issues.js       issue service: validation, hierarchy rules, changelog
│   ├── src/jql.js          JQL tokenizer → parser → SQL compiler
│   ├── src/routes/api.js   /rest/api/2: issues, projects, users, search, filters, comments
│   ├── src/routes/agile.js /rest/agile/1.0: boards, sprints, backlog, ranking, velocity
│   └── test/               node:test suite
└── client/                 React 18 + React Router + Vite
    └── src/
        ├── pages/          Your work, Projects, Board, Backlog, Issues/Search, Reports, People, Filters
        └── components/     Layout (top nav + project sidebar), IssueDetail, CreateIssueModal, UI kit
```

## Using the API

Scripts can authenticate with HTTP Basic (email and password), the same way Jira Server does:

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

Main endpoints: `GET/POST /rest/api/2/issue`, `GET/PUT/DELETE /issue/{key}`, `/issue/{key}/transitions`, `/issue/{key}/comment`, `/issue/{key}/changelog`, `/issue/{key}/watchers`, `GET/POST /search`, `/project`, `/user/search`, `/filter`, `/status`, `/priority`, `/issuetype`; `GET /rest/agile/1.0/board/{projectKey}/backlog|issue|sprint|epic|velocity`, `POST /sprint`, `POST /sprint/{id}` (start/complete), `POST /sprint/{id}/issue`, `POST /backlog/issue`, `PUT /issue/rank`.

## Not built yet

Compared with full Jira: a custom workflow editor (you can add statuses with `POST /rest/api/2/status`, and any status can move to any other), custom fields, attachments, email notifications, per-project permission schemes, issue links (blocks/relates), and burndown charts. The schema and service layer are set up so each of these can be added without restructuring.
