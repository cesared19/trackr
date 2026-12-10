# Trackr

A self-hosted issue and project tracker for software teams. It works the way Jira does, so anyone who has used Jira can find their way around: same concepts, same screens, same URLs, same query language, same REST API layout. **There is no seat limit.**

co-bord (**Whiteboards**) and ProDash (**Insights**) are built in. Tools written for Jira Cloud, such as SparkyTC, co-bord's Jira features and ProDash, connect to Trackr the same way they connect to Jira. The interface follows co-bord's look and feel on Trackr's indigo palette, with light, dark and system themes. Trackr runs in the browser as an installable web app, and as Android, iOS, macOS and Windows apps.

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
| Whiteboards (co-bord) | co-bord's real-time boards inside Trackr at `/whiteboards`: one sign-in (Trackr signs people into co-bord), same theme, and co-bord's Jira features (Kanban block, cards that create issues, dailies) pointed at this Trackr with one click (**Use this Trackr**) |
| Insights (ProDash) | ProDash's dashboard at `/insights` and in every project's sidebar: open/closed, forecast to close everything, open by status, stuck tickets, epics, bug report, saved views, PNG export |
| Jira Cloud REST v3 | `/rest/api/3` with ADF descriptions and comments, `accountId`s, `search/jql` with `nextPageToken`, `createmeta`, `mypermissions`, remote links, `customfield_10016` (story points) and `customfield_10020` (sprint), and the Agile API paging co-bord and ProDash use |
| People | Admin and member roles, add/deactivate users, profile and password |
| Moving from Jira | ⚙ → **System settings → Import from Jira**: upload Jira's CSV export, check the preview, import. Keeps issue keys, epics and sub-tasks, sprints, comments with authors and dates, labels, story points, watchers and dates |
| REST API | `/rest/api/2/...` and `/rest/agile/1.0/...` with Jira-shaped JSON (`{ key, fields: {...} }`) and `{ errorMessages: [] }` errors |

## Run it on a Mac (Mac mini) with no terminal

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Apple Silicon or Intel, to match the Mac) and open it once.
2. Get this repository onto the Mac: GitHub Desktop, or `git clone`, or **Code → Download ZIP** on GitHub.
3. In Finder, open the `mac` folder and double-click **Start Trackr**.
   If macOS says it's from an unidentified developer (it does this for downloaded ZIPs), right-click it, choose **Open**, then **Open** again.

The first time, it creates this server's secrets in `.env`, builds and starts everything (a few minutes), and opens the setup screen in your browser with the setup code already filled in. Teammates on the same network use `http://<this-mac's-name>.local:8080`. The Terminal window shows the exact address.

To keep it running:

- In Docker Desktop's Settings → General, turn on **Start Docker Desktop when you sign in**. Trackr starts with it.
- In macOS System Settings → Energy, turn on **Prevent automatic sleeping when the display is off**.

The `mac` folder also has:

- **Stop Trackr**: stops it. Your data is kept.
- **Back Up Trackr**: saves all data (issues, attachments, whiteboards) to a folder on your Desktop.

After updating the code (`git pull` or a new ZIP), double-click **Start Trackr** again to rebuild.

## Moving from Jira

1. In Jira, search for the issues you want to move, for example `project in (ABC, XYZ) ORDER BY key`, then choose **Export → Export CSV (all fields)**. Jira Cloud exports up to 1,000 issues per file, so split bigger projects by key range (`key >= ABC-1000`) and import each file.
2. In Trackr: ⚙ → **System settings → Import from Jira**, choose the file and check the preview:
   - projects: new ones are created, and you can rename them or choose Scrum or Kanban;
   - people: match each Jira name to a Trackr user, or add them as deactivated users;
   - statuses and issue types.
3. Click **Import**.

What comes over:

- Issue keys and numbers (`ABC-123` stays `ABC-123`; new issues continue from the highest number).
- Type, status, priority, resolution, assignee, reporter, labels, story points, due date, and created, updated and resolved dates.
- Epics and their issues, parents and sub-tasks, watchers.
- Comments, with author and date.
- Sprints: a sprint that work moved on from, or whose work is all done, is closed. The first sprint with open work becomes the active one.
- Descriptions, converted from Jira's markup to plain text.

Jira statuses that Trackr doesn't have (for example *Code Review*) are created in the matching column. Types Trackr doesn't have (*Spike*, *Improvement*) become Tasks. Priorities map Blocker → Highest, Critical → High, Major → Medium, Minor → Low, Trivial → Lowest.

People who aren't matched are added as deactivated users, so their names stay on their issues. Give them an email and password in **People → Invite** when they're ready to sign in.

Attachments stay in Jira. Each issue gets a link to its files, so download anything you need before switching Jira off.

Issues already in Trackr are skipped, so re-importing a file is safe. Nobody is emailed about imported issues. Jira's change history isn't in its CSV export, so Insights cycle times and sprint burndowns for imported work start at the import.

## Quick start (Docker)

```bash
cp .env.example .env    # set SSO_SECRET, DB_PASSWORD and ENCRYPTION_KEY (openssl rand -hex 32), and APP_URL
```

```bash
docker compose up -d --build
```

Open http://localhost:8080 (or your `APP_URL`). The **setup screen** walks you through:

- the admin account
- the site name, public address, time zone and whether people can sign up
- email (with a test email)
- Whiteboards (with a connection check)
- a first project

Everything except the admin account can be changed later in ⚙ → **Server settings**.

From another computer, the setup screen asks for the **setup code** printed in the server's log. This keeps someone else on the network from taking over a new server:

```bash
docker compose logs trackr | grep "Setup code"
```

A browser on the server itself doesn't need it. `TRACKR_SETUP_CODE` sets your own code instead.

The compose file runs three containers:

- `trackr`: the API, the web app and co-bord's web client at `/cobord`.
- `cobord`: co-bord's server. Trackr proxies `/api` and the `/collab` WebSocket to it.
- `db`: Postgres for co-bord.

Back up the `trackr-data` volume (`trackr.db`, `attachments/`, Insights `views.json`), the `cobord-data` volume (board files) and the `db-data` volume (or `pg_dump`).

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

The site name, public address, sign-up, email, time zone and Whiteboards connection are set in the web UI (setup screen, then ⚙ → Server settings). The variables below override them; a setting fixed by a variable shows a lock in the UI.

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
| `TRACKR_DATA_DIR` | the database's folder | Where Insights keeps its saved views (`views.json`) |
| `COBORD_URL` | none | Where Trackr's server reaches co-bord's server, e.g. `http://cobord:8080`. Without it, Whiteboards says it isn't set up. |
| `COBORD_SSO_SECRET` | none | Signs the sign-in tickets for co-bord. Must equal co-bord's `TRACKR_SSO_SECRET`. |
| `TIMEZONE` | `America/Mexico_City` | Time zone of the Insights bug report |

co-bord itself needs `DATABASE_URL`, `TRACKR_SSO_SECRET` (the same secret), and `PUBLIC_URL` set to Trackr's address, which it uses for links. See `cobord/README.md` for its other settings.

To run Whiteboards without Docker, start co-bord's server (`cobord/server`, see its README). Build its client for Trackr with `cd cobord/client && npm ci && COBORD_BASE=/cobord/ npm run build`. Then set `COBORD_URL` and `COBORD_SSO_SECRET` for Trackr.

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
│   ├── src/routes/v3.js    /rest/api/3 (Jira Cloud shape), with adf.js and jira3.js
│   ├── src/insights/       ProDash's metrics, forecast, stuck and bug report, on an in-process Jira client
│   ├── src/cobord.js       Whiteboards: sign-in tickets, /cobord client, proxy for /api and /collab
│   └── test/               node:test suite (Trackr, Jira v3 clients, ProDash)
├── client/                 React 18 + React Router + Vite, co-bord look (Google Sans Flex, lucide icons)
│   └── src/
│       ├── pages/          Your work, Projects, Board, Backlog, Issues/Search, Reports, Dashboards,
│       │                   Whiteboards, Insights, People, Filters
│       ├── insights/       ProDash's dashboard UI
│       └── components/     Layout (header + project sidebar), IssueDetail, CreateIssueModal, UI kit
├── cobord/                 co-bord (server: Fastify + Postgres + Yjs; client built for /cobord/)
└── apps/
    ├── shared/connect.html "Connect to your team's Trackr" page used by every app
    ├── mobile/             Capacitor: android/ and ios/ projects
    └── desktop/            Electron: macOS and Windows
```

## Apps: web, Android, iOS, macOS, Windows

All apps open your team's Trackr server, so they always have the current version, with Whiteboards and Insights included. On first launch they ask for the server address (or use the one built in with `TRACKR_URL`). **Change server** is in the account menu.

- **Web app:** any browser. It is installable (manifest and icons), which works best over HTTPS. Chrome, Edge and Android offer **Install**; on iOS use Safari → Share → **Add to Home Screen**.
- **Android APK and iOS app:** Capacitor 8 project in `apps/mobile`. It allows plain `http://` servers too.

  ```bash
  cd apps/mobile && npm install
  ```

  For Android you need the Android SDK (Android Studio) and JDK 21. Then build the APK; `TRACKR_URL` is optional:

  ```bash
  TRACKR_URL=https://trackr.example.com npm run android:debug
  ```

  The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. For a signed release, add `android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`), then run `npm run android:apk`.

  **On a Mac, the quickest way to build both the macOS and iOS apps** is one script. It builds the macOS `.dmg`, checks that the iOS project compiles, and opens it in Xcode:

  ```bash
  git clone https://github.com/cesared19/trackr && cd trackr && ./apps/build-mac.sh
  ```

  In Xcode, choose your team under **Signing & Capabilities**, connect your iPhone, and press ⌘R. Use **Product → Archive** for TestFlight. Add `TRACKR_URL=https://your-server` before the script to build your server's address into the apps; `--mac-only` and `--ios-only` build just one.

  To do the iOS steps by hand instead (in `apps/mobile`), run the following, then choose your team under Signing and run or Archive:

  ```bash
  npm run ios:open
  ```

  Icons and splash screens come from `apps/mobile/assets`. To regenerate them:

  ```bash
  npm run icons
  ```

- **macOS and Windows:** Electron project in `apps/desktop`. It has a Go menu (⌘/Ctrl 1–6), remembers the window size, and opens links to other sites in your browser.

  ```bash
  cd apps/desktop && npm install
  ```

  Try it:

  ```bash
  npm start
  ```

  On a Mac, this builds a universal `.dmg` and `.zip` in `release/`:

  ```bash
  npm run dist:mac
  ```

  On Windows, this builds an installer (NSIS), a portable `.exe` and a `.zip`. On Linux without Wine, use `npx electron-builder --win portable zip` instead; it skips the installer and the `.exe` icon.

  ```bash
  npm run dist:win
  ```

  The builds are unsigned. macOS asks people to right-click → **Open** the first time, and Windows SmartScreen asks them to confirm. Add your certificates to electron-builder to sign them.

## Connecting other tools

**SparkyTC, co-bord, ProDash and other Jira Cloud clients:** use Trackr exactly as if it were Jira Cloud:

- **Jira URL:** Trackr's address, e.g. `https://trackr.example.com`, with no `/rest` suffix.
- **Email:** your Trackr email.
- **API token:** create one under avatar → Profile → API tokens. Tokens start with `trk_`.

Trackr serves the Jira Cloud endpoints those tools call. For SparkyTC: `issue` (ADF description, reporter), `user/search`, `user/assignable/search`, `mypermissions`, transitions, assignee, comments, `remotelink`, `project/search`, `createmeta` and `search/jql`. co-bord also uses the Agile boards, sprints and board configuration endpoints, and ProDash uses `search/jql` with changelogs, labels and components. Issue links in those tools point to `/browse/KEY` as they would in Jira.

Inside Whiteboards, co-bord's project settings offer **Use this Trackr**, which connects co-bord's Jira features to this server in one click.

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
