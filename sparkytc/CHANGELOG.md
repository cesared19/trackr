# Changelog

Notable changes to SparkyTC, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). Each pull request adds its line under **Unreleased**; a release pull request turns that section into the new version (see [CONTRIBUTING.md](./CONTRIBUTING.md)).

When a version changes the database, its entry says so under **Upgrading**. Since 2.5.0, `docker compose up` backs up the database and migrates it on its own; earlier versions ran the backend once with `DATABASE_MIGRATION_MODE=MIGRATE`, then set it back to `NONE`.

## [Unreleased]

### Added

- **Copy a project from another SparkyTC server.** Test Cases → **Import** → *From another SparkyTC*: sign in to the other server with your own account there, pick the project and it's copied into this one: suites and sections, shared steps, properties, test cases with their steps, labels, files and Jira links, test plans, builds and test runs with every result (notes, step results, evidence, device and time), keeping their numbers when free, their dates and who did what. People are matched by username (when you're an admin there) or by name; anyone not found gets an inactive account with their name, which becomes theirs when they sign in with that username. Copying again only adds what's new. For people who may edit the project's test cases. `POST /api/v1/workspace/projects/{code}/import/connect`, `POST` and `GET /api/v1/workspace/projects/{code}/import`.
- Each project membership says whether that person may create, edit and delete test cases, sections and shared steps (`canEditTestCases` in the project list); without it they read and run tests, the server answers 403 to changes and the app hides those buttons. Inside Trackr it follows Trackr's project permissions.

### Security

- Inside Trackr (`TRACKR_SSO_SECRET` set), `POST /api/v1/auth/login` refuses every password: people sign in only through Trackr. `POST /api/trackr/v1/deactivate` (with the shared secret) deactivates the account Trackr deactivated and ends its sessions.
- Copying from another server refuses this machine's own addresses and link-local ones, allows at most 10 tries in 10 minutes per person, and only the servers in `SPARKYTC_IMPORT_HOSTS` when it's set.

### Changed

- Inside Trackr: there's no **Users** page (people and their projects come from Trackr), and in a Trackr project Tests shows only the project's tabs, without its own top bar, project list and title.

### Upgrading

- The database goes to schema 0.0.30: 0.0.29 adds `project_members.can_edit_test_cases` (true for everyone), 0.0.30 the `imported_items` table.

## [2.11.0] - 2026-11-30

### Added
- The backups look after the disk. A backup only starts when there's room for it (the size of the database plus `BACKUP_MIN_FREE_GB`, 5 GB by default): if not, the oldest copies are deleted first, never the newest of each kind, and if that isn't enough it fails with a message that says how much space is missing, without deleting anything. All the copies together stay under `BACKUP_MAX_GB` (10 by default), and the `database-backup` health check shows *unhealthy* when the disk is running out. `docker compose run --rm database-backup prune` applies the retention right away, and `report` shows what the backups and the database use.
- `deploy/maintenance/disk-report.sh` shows what uses the server's disk (disk, Docker, container logs, backups, and the database's largest tables and attachments), and `deploy/maintenance/cleanup.sh` removes the images and build cache that earlier builds left behind, never volumes. The README has a *Disk space* section, with a cron example and what to do when the disk is full.
- Test cases, sections and suites can be moved by dragging them in the **Suites and sections** sidebar. Drag a test case by the grip on its row onto a section or suite (in Select mode, dragging one of the chosen test cases moves all of them), a section or a whole suite onto another section or suite, with everything inside, or a section onto the "Drop here to make it a suite" zone to make it a suite. It works with a mouse and a finger; the target shows if the drop is valid, a collapsed section opens when the drag stays over it, and a message says what moved. A section can't be dropped inside itself or its own sections. The *Move* actions stay for the keyboard.

### Changed
- The backups keep fewer copies by default: 7 daily, 4 weekly and 5 before migrating (it was 14, 8 and 10), and the 5 newest manual ones (they were all kept). A weekly copy is a second name of the daily file, so it doesn't use the space twice. The new limits apply to the copies that already exist at the next start, so the first run deletes the older ones: set `BACKUP_KEEP_*` and `BACKUP_MAX_GB` in `.env` to keep more.
- The containers' logs are rotated (3 files of 10 MB each), so they can't fill the disk.

### Upgrading
- No database changes. Run `docker compose up -d --build`; the containers are recreated to rotate their logs. Check the new retention against your disk (`BACKUP_MAX_GB`, `BACKUP_KEEP_*`) and run `deploy/maintenance/cleanup.sh` once to remove the old images.

## [2.10.0] - 2026-11-26

### Changed
- The client now runs on React Router 7, the continuation of Remix 2, and its lint on ESLint 9. Both were updates of tools that no longer got new versions. Nothing changes in how the app looks or works: the same pages, links and sessions.

### Upgrading
- No database changes. Run `docker compose up -d --build`: the backup and migration steps run as usual and find nothing to migrate, and the client image is rebuilt on React Router 7. Check that the login and a few pages open.

## [2.9.0] - 2026-11-26

### Added
- Results can say which device they were recorded on, from [SparkStock](https://github.com/cesared19/SparkStock), the suite's device stock (#65). A new **Devices** setting per project chooses *Off* (the default), *Optional* or *Required*. When recording a result, the **Device** picker lists the devices the tester has checked out in SparkStock, can search all of them, and starts with the last device used in the run. The result keeps a copy of the device's name, model and version, shown with the result, in the history, the run report, the exported results (*Device* and *Device version*) and the bugs created in Jira. If SparkStock can't be reached, the tester types the asset tag from the device's label.
- Other apps of the suite can put notifications in a user's bell (#66), e.g. SparkStock reminding a tester to return a VR headset. They show the app's name and open that app in a new tab. Each user can turn them off in **Account → Notifications**. For apps on the same server: `POST /api/system/v1/notifications` with the shared `STOCK_INTEGRATION_TOKEN`; the same `sourceRef` sent twice keeps one notification.
- SparkStock can read, for its device coverage matrix, every project with its builds (`GET /api/system/v1/projects`) and how the test cases went on each device and version in a build (`GET /api/system/v1/projects/{code}/device-results?build=`, the current build by default), with the shared `STOCK_INTEGRATION_TOKEN` (#67).
- The integration API accepts an optional `deviceRef` (a SparkStock asset tag) when recording a result in an automated test run, and returns the `device` in a test case's history.

### Upgrading
- Database schemas **0.0.26** (the device of each result, and the project setting) and **0.0.27** (notifications from other apps, and the preference), migrated by `docker compose up -d --build` as usual.
- To use SparkStock, set `STOCK_API_URL` (e.g. `http://stock-backend:8080`, SparkStock's backend on SparkyTC's docker network) and `STOCK_INTEGRATION_TOKEN` (the same secret as in SparkStock's `.env`) in `.env`. Without them the setting still works, and testers type the asset tag.

## [2.8.0] - 2026-11-24

### Added
- The project list on the left can be hidden on desktop and tablet widths, to give its room to the page: an arrow button in the list's header hides it, and a button next to the project title shows it again. The choice is remembered in the browser, so it can differ between screens. On phones nothing changes.
- Each user can reorder the project list on the left. **Reorder** turns on the reordering mode: projects are dragged with the mouse or a finger, or moved with their up and down arrows (which also work with the keyboard and screen readers), and **Reset to A-Z** goes back to title order. The order is personal and is kept on the server, so it follows the user to other devices; new projects, and ones the user is given access to, appear at the end.

### Upgrading
- Database schema **0.0.25** (the order each user chose), migrated by `docker compose up -d --build` as usual: the backup runs first, then the migration, then the app starts.
- Hiding the project list needs nothing from the server: each browser remembers its own choice.

## [2.7.0] - 2026-11-23

### Added
- Apps can update the test cases they generated when their source changes a little: `POST /api/integration/v1/test-cases` with `"updateExisting": true` and a `sourceRef` that already has a test case updates its title, description, test instructions, format and steps when they differ, and says so with `"updated"`. The test case keeps its number, results and history, and test runs keep the steps they started with.

### Upgrading
- No database changes. Run `docker compose up -d --build`; the backup and migration steps run as usual and find nothing to migrate.
- co-bord 0.16.0 uses `updateExisting` to update the test cases of a flow when its steps are renamed.

## [2.6.0] - 2026-11-20

### Added
- Apps can tidy up the test cases they generated: `GET /api/integration/v1/test-cases?sourceRefPrefix=` lists the test cases created with a reference that starts with the prefix (for example every path co-bord generated from one board), and `POST /api/integration/v1/test-cases/archive` with a Read and write token archives the ones that no longer apply. Only test cases created through the API are archived, never deleted: test runs keep their results and the history stays. The others are skipped with the reason.

### Upgrading
- No database changes. Run `docker compose up -d --build`; the backup and migration steps run as usual and find nothing to migrate.
- co-bord 0.15.0 uses the new endpoints to archive the test cases of flow paths that changed.

## [2.5.0] - 2026-11-11

### Added
- Issue forms for bugs and feature requests, a pull request checklist, this changelog, and the contributing and security guides.
- Daily database backups on the server, keeping 14 daily and 8 weekly ones, with commands to list them, check one by restoring it into a new database, and restore one. The README explains how to restore and how to roll back an upgrade.
- Test runs record whether they were created in the app (manual) or through the integration API (automated). Automated runs show an **Automated** badge in the run list and on the run page, with the API token as their author, and the run list can show all runs, only manual or only automated ones (kept in the address with the sort order). The dashboard and the Builds tab count both.
- Test runs through the integration API: `POST /api/integration/v1/test-runs` with a Read and write token creates an automated test run for a registered build, with test cases by number and/or a test plan's. An unknown build or test case gets a 400 naming it, and a `sourceRef` returns the run already created with it instead of a duplicate. These runs track time.
- Results through the integration API: `POST /api/integration/v1/test-runs/{number}/results` with a Read and write token records Pass, Fail, Blocked or Skip for a test case of an automated test run, like the app does, with notes, the time it took and a report (for example, a replay's screenshot comparison and performance). The run completes with the same rule as in the app, and the token shows as who executed it.
- Evidence through the integration API: `POST /api/integration/v1/test-runs/{number}/results/{resultID}/attachments` attaches images, videos and `.zip` files (for example a replay's whole report) to a result of an automated test run. A `.zip` shows with a **Download** link and is never opened in SparkyTC.
- A result that came with a replay's report shows it on the test case's page in the run and in its history: the findings, each screenshot compared with the recording (with links to its recording, replay and diff images), and the performance of the recording next to the replay's, with metrics more than 20% worse highlighted. The results export adds the replay's result and p95 frame time when a run has them.

### Changed
- The integration API can be reached on the app's port: `http://<server>:3000/api/integration/v1/...` is forwarded to the backend, so apps on other machines (like re-Play on a tester's PC) can use it with their token. Only the integration API is forwarded.
- `docker compose up` backs up the database, migrates it if the new version needs it, and only then starts the backend. If the backup or the migration fails, the backend doesn't start. `DATABASE_MIGRATION_MODE` is no longer set by hand.

### Security
- Attachments that aren't images the browser shows safely or videos, such as SVG files (which can contain scripts), are now downloaded instead of opened in the browser, and every attachment is sent with `X-Content-Type-Options: nosniff`.

### Upgrading
- Remove `DATABASE_MIGRATION_MODE` from `.env` and run `docker compose up -d --build`: it backs up the database, migrates it and starts the backend. Backups are written to `backups/` next to `docker-compose.yml` (`BACKUP_DIR` changes it); the README lists the other settings.
- Database schema **0.0.24**, migrated by the step above: existing test runs are marked as manual, test runs can keep the reference of the app that created them, and results and evidence can be recorded by an API token, results with a report.
- Apps on other machines (re-Play) use the app's address for the integration API, e.g. `http://<server>:3000`. Apps on the same server can keep calling the backend directly.

## [2.4.0] - 2026-11-06

### Added
- Test case history in the integration API: `GET /api/integration/v1/test-cases/{number}/history?limit=` returns a test case of the token's project (archived ones too) with its description, instructions and steps, and its results in every test run, newest first, with how each step went, the run's build, the number of evidence files and a link to the test case in that run. Any project API token can read it.

## [2.3.0] - 2026-11-03

### Added
- Read and write API tokens: when creating a token, admins choose **Read** or **Read and write**, and the list shows each token's permission.
- A Read and write token creates sections by path, test cases (text or steps) and test plans through the integration API. Nothing is edited or deleted through the API, and a Read token gets a 403.
- An optional `sourceRef` returns what was already created with it instead of a new one, so retries don't duplicate anything.
- `GET /project` returns the token's `permissions`.

### Changed
- What a token creates shows the token as its author, e.g. *co-bord (API token)*. Revoking a token now hides it instead of deleting it, so that stays.

### Upgrading
- Database schema **0.0.20**. Existing tokens keep reading only.

## [2.2.0] - 2026-11-03

### Added
- Project API tokens, created and revoked by admins in a project's Settings. A token is shown once and only a hash of it is stored.
- Read-only integration API at `/api/integration/v1`: the project and its builds, sections, test cases, test plans, and the latest results of chosen test cases, sections or plans in a build.

### Upgrading
- Database schema **0.0.19**. Apps in other Docker Compose projects reach the backend through SparkyTC's Docker network.

## [2.1.1] - 2026-10-29

### Added
- Drafts: what a tester marks and writes for a test case in a run is kept on the server until the result is saved.
- The result can be chosen next to **Save result**, which says what's missing; after saving, the next test case shows a notice of the result saved.
- The run's table and the exported results show how the steps went in the latest result.

### Upgrading
- Database schema **0.0.18**.

## [2.1.0] - 2026-10-29

### Added
- **Sort by** on the test run list (open runs first by default, newest, oldest, title or build), and a Build column.

### Fixed
- The test run list no longer changes order when runs are updated.
- Long pages no longer scroll as a whole past their content, leaving blank space, mostly on iPhone.

## [2.0.1] - 2026-10-23

First release since 1.0.0; versions 1.1.0 to 2.0.0 weren't published on their own and are included here.

### Added
- Suites and nested sections, free labels, test cases written as steps and a shared steps library (1.7.0).
- Test plans, CSV and Excel export, and bulk edit of test cases and of assignments in a run (2.0.0).
- Blocked result, several results per test case with their own evidence, history across runs and re-runs of failed tests (1.6.0).
- Builds per project, build results on the dashboard and a Builds tab, time tracking and a test run report (1.1.0 to 1.5.0).
- Jira: choosing the space and issue type, reporting in each user's name, and closing or reopening linked issues from a result (1.1.0 to 1.5.0).
- Super admin account, and support for phones and tablets (1.1.0 to 1.3.0).

### Changed
- Test cases used by runs are archived instead of failing to delete (1.3.1).
- Far fewer database queries on the main pages, and the client image runs on Node 22 (2.0.0).

### Removed
- The `PUT /test-cases/section` API endpoint, replaced by bulk edit.

### Upgrading
- Database schema **0.0.17**. Existing test cases are placed in a **Default** suite.

## [1.0.0] - 2026-10-15

First release as SparkyTC, based on [Cherry](https://github.com/bennettadam/cherry).

### Added
- User accounts with Tester and Admin roles, per-project visibility and a project dashboard.
- Test run assignments, in-app notifications and Jira Cloud integration.
- CSV import, images and videos in test cases, and light, dark and system themes.

### Upgrading
- Database schema 0.0.7. Signing in is now required.

[Unreleased]: https://github.com/cesared19/SparkyTC/compare/v2.11.0...HEAD
[2.11.0]: https://github.com/cesared19/SparkyTC/compare/v2.10.0...v2.11.0
[2.10.0]: https://github.com/cesared19/SparkyTC/compare/v2.9.0...v2.10.0
[2.9.0]: https://github.com/cesared19/SparkyTC/compare/v2.8.0...v2.9.0
[2.8.0]: https://github.com/cesared19/SparkyTC/compare/v2.7.0...v2.8.0
[2.7.0]: https://github.com/cesared19/SparkyTC/compare/v2.6.0...v2.7.0
[2.6.0]: https://github.com/cesared19/SparkyTC/compare/v2.5.0...v2.6.0
[2.5.0]: https://github.com/cesared19/SparkyTC/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/cesared19/SparkyTC/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/cesared19/SparkyTC/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/cesared19/SparkyTC/compare/v2.1.1...v2.2.0
[2.1.1]: https://github.com/cesared19/SparkyTC/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/cesared19/SparkyTC/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/cesared19/SparkyTC/compare/v1.0.0...v2.0.1
[1.0.0]: https://github.com/cesared19/SparkyTC/releases/tag/v1.0.0
