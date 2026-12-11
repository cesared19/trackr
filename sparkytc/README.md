<p align="center">
  <img src="documentation/assets/banner.jpg" alt="SparkyTC: test management that keeps up with every build" width="100%">
</p>

<p align="center">
  <a href="#what-you-get">What you get</a> ·
  <a href="#features-2110">Features</a> ·
  <a href="#architecture-overview">Architecture</a> ·
  <a href="#deploying-sparkytc-to-production">Deploying</a> ·
  <a href="#running-the-development-server">Development</a> ·
  <a href="https://github.com/cesared19/SparkyTC/releases/latest">Latest release</a>
</p>

**SparkyTC is a test case management platform: organize test cases, run them build by build, and see how every build is doing.**

<p align="center">
  <img src="documentation/assets/dashboard-light.jpg" alt="Project dashboard with the results of the current build" width="49%">
  <img src="documentation/assets/cases-dark.jpg" alt="Test cases organized in suites and sections, with labels and properties" width="49%">
</p>
<p align="center">
  <img src="documentation/assets/run-light.jpg" alt="A test run with passed, failed and pending test cases" width="49%">
  <img src="documentation/assets/steps-dark.jpg" alt="Recording a result step by step in a test run" width="49%">
</p>

## What you get

- **Organized test cases.** Suites and nested sections, labels, text or step-by-step format, shared steps, CSV import and export, and bulk edit.
- **Test runs that fit your team.** Assign test cases, record Pass, Fail, Blocked or Skip with evidence, track time, and start runs from reusable test plans.
- **Results per build.** A dashboard for the current build and a comparison between builds, with pass rates over what was executed.
- **Jira in the flow.** Create bugs from a fail, link existing tickets with their live status, and close or reopen them as results come in.
- **Ready to deploy.** Docker Compose, daily backups with a size cap, a migration that backs up first, light and dark themes, and a layout that works on a phone.

SparkyTC is a modern test case management platform that helps teams organize, track, and execute their testing efforts efficiently. Built on top of enterprise-grade open source tools, SparkyTC provides a robust and reliable solution for managing and executing test cases.

## Features (2.11.0)

### Project Management

Manage your team's projects and test cases in a structured way. Each project opens on its dashboard, with the results of the current build.

### Test Case Creation and Organization

Create and organize your test cases for each of your projects.

-  **Suites and sections**: each project has suites, and sections nested inside them without a limit. Every test case lives in one section, and keeps its number when moved. The test case list shows the tree with how many test cases each section holds; sections are added, renamed, moved between suites, reordered and deleted once empty. Test cases, sections and whole suites are moved by dragging them (the grip on the left of each row, with a mouse or a finger) onto a section or suite of the tree, or onto the "Drop here to make it a suite" zone that shows while dragging a section; in Select mode the chosen test cases move together. The *Move* actions of each section and the bulk move do the same from the keyboard. Test cases that existed before 1.7.0 are in a **Default** suite.
-  **Labels**: free labels such as `smoke` or `payments`, several per test case, to find test cases across suites. The test case list and the test run's test case selector filter by labels (a test case must have all the chosen ones) and by section.
-  **Text or steps**: a test case is written as free text or as steps, each with an action and an expected result. Switching keeps the content: the text becomes the first step, and the steps become numbered text.
-  **Shared steps**: steps used by several test cases, such as signing in, kept in the project's **Shared steps** library and inserted in a test case as a block. Editing one changes every test case that uses it; test runs already created keep their copy, and a shared step in use can't be deleted.
-  **Bulk edit**: click **Select** on the test case list, pick test cases (or every test case of a section with the select all checkbox) and move them to a section, add or remove labels, set a property or change the format at once. Admins can also delete them; the ones used in test runs are archived. Only the test cases shown by the current filters are changed.
-  **During a run**, a test case written as steps lists them to be marked as pass, fail, blocked or skip, with an optional actual result. The result is suggested from the steps (any failed step suggests Fail, then Blocked), and each result keeps how every step went, shown in the run, the report PDF and the steps to reproduce of Jira bugs.

### Test Plans

A test plan is a template of the test cases to run again and again, e.g. *Regression* or *Smoke*. It chooses its test cases by suites and sections (including the sections nested inside them), by labels, or one by one, and the plan's page shows them grouped by section. **Start test run** opens a new test run with the plan's test cases already chosen; they are worked out again each time, so test cases added later to a chosen section or label are included. Test runs remember the plan they came from, and keep their results if the plan is deleted (admins only).

### Test Runs

#### Creation

Filter and select the test cases you want to run.

#### Test Case Results

Document the results of each test case with a status and any notes or observations.

#### Test Run Progress

View the progress of your test run and see the results of each test case. While the run is open, admins can click **Select** above its test cases to assign several of them to a user at once.

The **Test Runs** list shows each run's status, build and creation date. **Sort by** orders it with the open runs first (the default), newest or oldest first, by title or by build; the browser remembers the last order chosen.

### Additional Features

-  Custom property configuration for test cases
-  Batch import of test cases from a `.csv` file (see below)
-  Export the test case list (with the current filters) and the results of a test run as `.csv` or Excel `.xlsx`; the exported test cases can be edited and imported again
-  Images and videos attached to test cases, visible while executing a test run
-  Links inside test case descriptions, instructions and properties are clickable and open in a new tab
-  Edit a test case's title, description and instructions from within a test run, optionally applying the changes to the original test case
-  Jira integration: create bugs in Jira from failed test cases, link existing issues and see their status, and close or reopen them when recording a result (see below)
-  User accounts with Tester and Admin roles, and a record of who created, updated and executed each test case (see below)
-  Home dashboard per project with test case and test run summaries, and a default project opened after signing in
-  On desktop and tablet widths the project list can be hidden with the arrow button in its header, and shown again with the button next to the project title; the choice is remembered in the browser. On phones the list is a drawer, as before
-  Each user orders the project list on the left for themselves: **Reorder** on the list turns on dragging (mouse or finger) and move up / move down arrows, **Reset to A-Z** goes back to title order. The order is kept on the server, so it follows the user across devices; projects they haven't placed (new ones) go at the end
-  Per-project visibility: admins choose which projects each tester can see
-  Light, dark or system theme, chosen by each user from their account page
-  Test run responsibilities: assign test runs to users, testers take test cases so work isn't duplicated, and each result shows who completed it
-  Results: Pass, Fail, Blocked or Skip, each with a comment and its own evidence; a test case can be recorded several times in a run, every test case shows its history across runs, and the failed or blocked test cases can be run again (see below)
-  In-app notifications when you are assigned to a test run or a test run in your projects is completed, configurable from the account page; read notifications can be deleted one by one or all at once with **Clear read**
-  Per-project Jira settings: disable issue creation, create issues manually or automatically when a failure is saved, and pick the Jira space and issue type from lists; similar existing issues are suggested before creating a new one
-  Builds per project: admins register the build being tested, the newest one is shown on the dashboard, and each test run records the build it tests (see below)
-  Build results: the dashboard charts the current build's results after each of its test runs as stacked bars (passed, failed, blocked, skipped and pending), and the **Builds** tab compares the results of every build
-  Test run report: download a `.zip` with a visual summary image (pass rate, failures, progress, results by status, progress by day, time spent and Jira bugs) and a PDF of the executed test cases with their results, comments and images (see below)
-  Optional time tracking per test run: testers time each test case with a start/pause button or type how long it took, the run shows the total and a breakdown by day, and the dashboard shows the time spent on the current build (see below)
-  Works on phones and tablets: the menu and project list fold away, and tables become cards

### Importing test cases from CSV

From a project's test case list, click **Import CSV**. The first row of the file must contain the column names:

| Column              | Required | Notes                                                                                                 |
| ------------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `Title`             | Yes      |                                                                                                       |
| `Description`       | No       |                                                                                                       |
| `Test Instructions` | No       | Line breaks are kept when the value is quoted                                                         |
| `Labels`            | No       | Several labels separated by commas or semicolons                                                      |
| `Section`           | No       | A path such as `Mobile / Login`; missing suites and sections are created                              |
| `Format`            | No       | `Text` or `Steps`                                                                                     |
| `Steps`             | No       | Numbered steps: `1. Open the page`, then `   Expected: It loads`; `2. [Shared] Sign in` for a shared step |
| _Property title_    | No       | One column per property (e.g. `Priority`, `Type`). Empty required properties use their default value |

Comma, semicolon and tab separated files are supported, and column names and select options are matched case-insensitively. Use **Download template** on the import page to get a file with the columns for your current properties. The rows are previewed and validated before importing, and the import is all-or-nothing. The imported test cases go to the section of their `Section` column, or else to the section chosen on the import page. A file exported from the test case list has these columns (plus an `ID` column that is ignored, since imported test cases get new numbers), so test cases can be edited in a spreadsheet and imported again.

### Test case attachments

Images and videos are stored in the database. The maximum upload size can be configured with the `ATTACHMENT_MAX_FILE_SIZE` (default `100MB`) and `ATTACHMENT_MAX_REQUEST_SIZE` (default `200MB`) environment variables of the backend service.

These features require database schema version `0.0.11` or later, which [upgrading](#upgrading) migrates to.

### User accounts

Everyone signs in with their own account. There are two roles:

-  **Tester**: create, edit and import test cases, run test runs, add images and videos, and create or link Jira issues.
-  **Admin**: everything a tester can do in every project, plus creating projects, managing users (**Users** page), configuring properties, and deleting test cases and test runs.

Deleting a test case that test runs already used archives it instead: it leaves the test case list, the test case selector and the dashboard counts, while those test runs keep its result, marked **Archived**. Test cases no test run used are deleted.

Testers only see the projects assigned to them: on the **Users** page, click a tester's project count in the **Projects** column and check the projects they should see. Admins always see every project. Testers that existed before project visibility was added keep access to all the projects that existed at that time.

The account set in `ADMIN_USERNAME` is the **super admin**: an admin that is also the only account that can reset other users' passwords, and the only one that can change the super admin account itself. Other admins can still create users, make other users admins and deactivate accounts. The super admin isn't offered when assigning test runs or test cases.

The super admin account is created when the backend starts if it doesn't exist yet, so add these variables to the `.env` file before the first start, then sign in and create the rest of the accounts from the **Users** page. On existing installations, the account with that username becomes the super admin on the next start.

```
ADMIN_USERNAME=<username>
ADMIN_PASSWORD=<at least 8 characters>
SESSION_SECRET=<long random string, e.g. the output of: openssl rand -hex 32>
```

`ADMIN_PASSWORD` is only used to create the account. If the super admin forgets their password, start the backend once with `ADMIN_PASSWORD_RESET=true` to set it back to `ADMIN_PASSWORD`, then remove the variable so it isn't reset on every restart.

`SESSION_SECRET` signs the session cookie of the client service. If it isn't set a random one is used and everyone is signed out whenever the client restarts. Sessions last 7 days. Set `COOKIE_SECURE=true` once the application is served over HTTPS.

Users can change their password from their account page (click their name in the top bar). The super admin can reset passwords and admins can deactivate accounts, both of which sign the user out immediately.

### Builds

Admins register each build of the product under test from the **Current build** card of the project dashboard, or from the **Builds** section of the project's **Settings** tab, where builds can also be renamed or deleted (builds used by a test run can't be deleted). Build numbers are free text, e.g. `2.3.1 (4512)`, and the newest one is the project's current build.

Each build's results count the latest executed result of each test case across the build's test runs, so a failure fixed in a later run counts as passed. Pass and fail rates are over the executed test cases (passed, failed, blocked and skipped). The dashboard charts the current build after each of its test runs, and the **Builds** tab lists every build with its rates, its test runs and a chart comparing builds.

When creating a test run the current build is preselected.

### Results

-  **Statuses**: *Pass*, *Fail*, *Blocked* and *Skip*. A blocked test case couldn't be tested, e.g. because of another failure: it counts as executed but not passed, so it lowers the pass rate, and the test run isn't complete while any test case is blocked. A bug can be created in Jira from a failed or blocked result.
-  **Several results per test case**: every save adds a result with its status, comment and evidence, and the newest one is the test case's status. The test case run page lists all of them; results can't be edited, and admins can delete one recorded by mistake, which puts the test case back to its previous result.
-  **Evidence per result**: screenshots and videos chosen when saving a result (or added later by whoever recorded it, or an admin) stay with that result. The *Images and Videos* of a test case are reference material shared by every run.
-  **History**: the test case page lists every result of the test case in the project's test runs, and the test case run page shows the latest ones from other runs.
-  **Drafts**: what a tester marks and writes for a test case (the result, each step and its actual result, and the comment) is kept on the server as they go, until they save the result. Leaving the page, closing the browser or switching devices loses nothing, and *start over* discards it. Drafts are personal; evidence files are added when the result is saved.
-  **Saving**: the result can be chosen next to *Save result* too, which says what's missing when it can't save yet. After saving, the next pending test case opens with a notice of the result just saved.
-  **Steps in the run**: for test cases written as steps, the run's table shows how the steps went in the latest result (e.g. *4/5 passed · 1 failed*), and the exported results add *Steps* and *Step results* columns with each step's status and actual result.
-  **Device**: with the project's **Devices** setting on (*Optional* or *Required*, in Settings), each result says which device it was recorded on. The picker lists the devices the tester has checked out in [SparkStock](https://github.com/cesared19/SparkStock), searches every device, and starts with the last device used in the run; the result keeps a copy of the device's name, model and version, so it reads the same if the device changes later. It shows with the result, in the history, the run report, the exported results and Jira bugs. *Required* doesn't apply to results recorded by apps through the API. See [SparkStock](#sparkstock-devices) to connect it.
-  **Re-run**: *Re-run test cases* in the test run's menu creates a new run with the test cases that ended as failed and blocked (skipped and pending are optional), for the chosen build. It keeps the assignees and who took each test case.

### Test run report

The **Download report** button on a test run page downloads `<PROJECT>-test-run-<number>-report.zip`, a folder with two files generated in the browser, in English:

-  **summary.png**: the run's title, project, build and dates; tiles with the pass rate (over executed test cases), failures and progress; the results by status; the results recorded per day; the time spent (when the run tracks time); and the Jira issues linked to its test cases with their current status.
-  **test-cases.pdf**: every executed test case with its linked Jira issues and each of its results in the run: who recorded it and when, its comment and its evidence, with images embedded. Videos and the test case's own attachments are listed as links to SparkyTC. Test cases not executed yet are listed at the end.

The progress by day uses when each result was recorded, saved since 1.5.0; results recorded before use their last modification.

### Time tracking

Check **Track time spent testing** when creating a test run (or later in **Edit Test Run**) to time its test cases:

-  On a test case of the run, **Start timer** starts counting the time; it can be paused and resumed as often as needed. The timer is stored on the server, so it keeps running when the tester changes page or closes the browser, and each tester has one running timer at a time: starting another test case's timer pauses the previous one. Recording the result stops the timer.
-  If the timer wasn't used for a test case, the tester can type how many minutes testing took when recording the result.
-  The test run page shows the total time, a breakdown by day and the time of each test case. Once the run is complete or aborted, admins can **Edit total**, which replaces the tracked time (and hides its breakdown) until they choose **Use tracked time**.
-  The dashboard shows the time spent on the current build's test runs that track time, and the **Builds** tab shows it for each build. Testers pick one of the registered builds, and anyone working on the run can change it while it's open. The build is sent with the Jira issues created from the run.

### Jira integration

SparkyTC can create a bug in Jira Cloud from a failed test case run, link existing issues to a test case, and show the current status of the linked issues. Add these variables to the `.env` file of the backend service:

```
JIRA_BASE_URL=https://your-site.atlassian.net
JIRA_EMAIL=user@example.com
JIRA_API_TOKEN=<api token>
JIRA_PROJECT_KEY=SCRUM   # default space (project) where bugs are created
JIRA_ISSUE_TYPE=Error    # default issue type name used for bugs
```

API tokens are created at https://id.atlassian.com/manage-profile/security/api-tokens and act with the permissions of the account that created them (it needs Browse projects, Create issues and Link issues). Tokens expire, so renew them when SparkyTC reports that Jira rejected the credentials. The integration is disabled while any of the first three variables is empty.

-  To report a bug, mark a test case as **Fail** during a test run and click **Create bug in Jira**. The form is pre-filled from the test case: the summary from the title, the steps from the test instructions, the expected result from the `Expected Result` property, the build number from the test run's build (or the `Build Number` property when the run has none), and the actual result from the run notes.
-  Images and videos are **never uploaded to Jira**, so they don't use its storage quota. The issue description links to them in SparkyTC instead, and a link back to the test case is added to the issue.
-  When recording a **Pass**, the tester can close the linked issues that aren't done; when recording a **Fail**, they can reopen the linked issues that are done and optionally assign them to someone else so they find out (see below).
-  The links use the address you open SparkyTC with (e.g. `http://192.168.1.20:3000`). Set `SPARKYTC_PUBLIC_URL` in the client service to override it, for example when a domain is added.

### Integration API (co-bord, re-Play)

Other apps can read a project through an API, and create test cases and test runs in it, for example [co-bord](https://github.com/cesared19/co-bord) to show which board steps are covered by test cases and how they did, and to create test cases and plans from its boards, and [re-Play](https://github.com/cesared19/re-Play-vibe-session-recording) to report replayed VR sessions as automated test runs.

-  An admin creates a token in the project's **Settings**, under **API tokens**, choosing its permission, and copies it right away: it is shown only once. A **Read** token reads the project; a **Read and write** token can also create sections, test cases, test plans and test runs. No token edits or deletes anything, and each one works only on its project. **Revoke** stops a token at once; the list shows each token's permission and when it was last used. Tokens created before 2.3.0 are Read tokens.
-  Requests send the token as `Authorization: Bearer stc_...` to `/api/integration/v1`:

| Endpoint | Returns |
| --- | --- |
| `GET /project` | The project, its builds and the current build |
| `GET /sections` | Suites and sections, with their path and how many test cases they hold (nested ones included) |
| `GET /test-cases?query=&limit=&sourceRefPrefix=` | Test cases whose number or title match, with their section, labels and `sourceRef`; with `sourceRefPrefix`, only the ones created with a reference that starts with it |
| `GET /test-plans` | Test plans and how many test cases they have now |
| `GET /test-cases/{number}/history?limit=` | A test case (archived ones too) with its description, instructions and steps (shared steps expanded), and its results in the project's test runs, newest first (up to `limit`, 50 by default): status, notes, who and when, the run and its build, whether it was the run's final result, how each step went, the number of evidence files and a `webPath` to the test case in that run. `total` counts them all. A number the project doesn't have gets a 404. |
| `POST /results` | For the given `testCaseNumbers`, `sectionIDs` and `testPlanIDs`: the latest executed result of each test case in a `build` (the current build by default), and counts for sections and plans. Items that no longer exist are listed as missing. |

`GET /project` also returns the token's `permissions`: `["read"]` or `["read", "write"]`. A Read and write token can also call:

| Endpoint | Body | Creates |
| --- | --- | --- |
| `POST /sections` | `{ "path": "Suite / Section / Subsection" }` | The parts of the path that don't exist yet (matched ignoring case), returning the last section like `GET /sections` |
| `POST /test-cases` | `{ "title", "description"?, "testInstructions"?, "sectionPath"?, "labels"?, "format"?: "TEXT" \| "STEPS", "steps"?: [{ "action", "expected"? }], "sourceRef"?, "updateExisting"? }` | A test case, returned like `GET /test-cases` with its number and `webPath`. With `updateExisting` and a `sourceRef` that already has a test case, that test case is updated to the title, description, instructions, format and steps sent (`"updated": true`, or `false` when nothing changed); its section, labels, number and results stay. Without `sectionPath` it goes to the project's first suite; required properties take their default values; `format` is `STEPS` when steps are sent without one. |
| `POST /test-cases/archive` | `{ "testCaseNumbers": [..] }` | Nothing: archives the test cases created through the API (with a `sourceRef`) that no longer apply, as deleting a used test case in the app does. Runs keep their results and the history stays. Returns `archived` and `skipped` (with the reason: not found, already archived, or not created through the API). |
| `POST /test-plans` | `{ "name", "description"?, "sectionIDs"?, "labels"?, "testCaseNumbers"?, "sourceRef"? }` | A test plan, returned like `GET /test-plans`. It needs at least one section, label or test case. |
| `POST /test-runs` | `{ "title", "build", "testCaseNumbers"?, "testPlanID"?, "description"?, "sourceRef"? }` | An **automated** test run for a build that's already registered (the API never creates builds), with the given test cases and the plan's (same rule as starting a run from the plan), in number order. It starts open with nobody assigned, and tracks time (each result's `durationSeconds`). Returns its number, status, build, test cases (number, title, status and `webPath` in the run) and `webPath`. An unknown build, or test case numbers that don't exist or are archived, get a 400 that names them, and nothing is created. |
| `POST /test-runs/{number}/results` | `{ "testCaseNumber", "status": "PASS" \| "FAIL" \| "BLOCKED" \| "SKIP", "notes"?, "durationSeconds"?, "report"?, "deviceRef"? }` | A result for a test case of an **automated** test run, recorded like in the app: it becomes the test case's status (in the dashboard, Builds, history and run report), credited to the token, and the run completes once every test case has a final result (Blocked keeps it open). `durationSeconds` is the test case's time. `report` is what the app found, stored with the result: `{ "passed"?, "findings"?: [text], "screenshots"?: [{ "name", "differentPercent"?, "passed"? }], "metrics"?: { "recorded"?, "replay"? } }`, each metrics set with `averageFps`, `frameTimeP50Ms`, `frameTimeP95Ms`, `frameTimeP99Ms`, `overBudgetPercent`, `droppedFrames`, `cpuAvgMs`, `gpuAvgMs`, `usedMemoryPeakMB` and `batteryTemperatureMaxC`, all optional (up to 256 KB). `deviceRef` is the SparkStock asset tag of the device it ran on (e.g. `VR-0001`), checked with SparkStock: an unknown tag, or a server without SparkStock, gets a 400. Returns the `resultID`, the run's status and the test case's `webPath` in the run. Runs created in the app, closed runs and test cases not in the run get a 400; a run number the project doesn't have, a 404. Results are never edited or deleted through the API. The report shows with the result as a **Replay report**, and a screenshot's images are the evidence files named `<screenshot>.recording.png`, `.replay.png` and `.diff.png`. |
| `POST /test-runs/{number}/results/{resultID}/attachments` | Multipart, one or more `files` | Evidence for a result of an **automated** test run (the `resultID` the result endpoint returned), shown with the result like the evidence uploaded in the app, credited to the token. Images, videos and `.zip` files (for example a replay's whole report); a `.zip` is only ever downloaded, never opened in SparkyTC. Each file can be up to `ATTACHMENT_MAX_FILE_SIZE`. If one file isn't valid, none is stored. A run or result the project doesn't have gets a 404. |

-  **`sourceRef`** is the app's own reference, up to 200 characters, such as `cobord:<boardId>:<elementId>`. Creating a test case, plan or test run with a `sourceRef` the project already has returns the existing one instead of a new one, with `"created": false` (`true` when it was created), so retries never create duplicates. An archived test case frees its reference.
-  What a token creates shows the token as its author, e.g. *co-bord (API token)*, also after the token is revoked.
-  Validation follows the app: a title is required (up to 500 characters through the API), labels are trimmed and kept once ignoring case (up to 50 characters, no commas), and section and plan names take up to 200 characters. Invalid requests get a 400 with a message, and a Read token gets a 403.

-  The latest result follows the same rule as the build results: the last executed result of each test case among the build's test runs; results not run in that build are `NOT_RUN`. Archived test cases are left out.
-  Every item has a `webPath` to open it in SparkyTC.
-  Apps on other machines (for example re-Play on a tester's PC) call the API on the app's own address, e.g. `http://<server>:3000/api/integration/v1/...`: the client service forwards `/api/integration/v1` to the backend, with the token, and nothing else of the backend. The app's session isn't used there; a request without a token gets a 401. Until SparkyTC is served over HTTPS, tokens travel unencrypted on the network, like the app's session cookie.
-  The backend itself is only published on `127.0.0.1:8080`. Apps in other Docker Compose projects on the same server can also reach it by joining the SparkyTC network (`docker network ls` shows its name, such as `sparkytc_app-network`) and calling `http://backend-service:8080`.

### SparkStock (devices)

[SparkStock](https://github.com/cesared19/SparkStock) is the suite's device stock: VR headsets lent to testers and IT equipment. People sign in to it with their SparkyTC account. SparkyTC reads it to record the device of each result:

```
STOCK_API_URL=http://stock-backend:8080     # SparkStock's backend, on SparkyTC's docker network
STOCK_INTEGRATION_TOKEN=<shared secret>     # the same value as in SparkStock's .env
```

Without them the **Devices** setting still works, and testers type the device's asset tag (e.g. `VR-0001`). If SparkStock stops answering, the picker falls back to typing the tag, and *Required* still accepts it.

With the same token, SparkStock sends reminders to the bell: a loan due within a day, an overdue loan (every day until it's returned), and to admins, warranties ending soon. They show *SparkStock* and open it in a new tab; each user can turn them off in **Account → Notifications**. Apps on the same server send them with `POST http://backend-service:8080/api/system/v1/notifications` and `Authorization: Bearer <STOCK_INTEGRATION_TOKEN>`:

| Field | |
| --- | --- |
| `userID` | The SparkyTC user's ID, as in `/auth/me` |
| `app` | The app's name, shown with the notification (up to 50 characters) |
| `title`, `message` | Up to 200 and 2000 characters |
| `link` | An `http(s)://` address in the app, opened in a new tab (optional) |
| `sourceRef` | The app's reference (up to 200 characters): sending it again for the same user keeps one notification |

SparkStock also reads, with the same token, what its coverage matrix needs:

-  `GET /api/system/v1/projects`: every project with its device setting and its builds, newest first.
-  `GET /api/system/v1/projects/{code}/device-results?build=`: for a build (the current one by default), each device and version results were recorded on, with how many test cases passed, failed, were blocked or skipped there (the latest result of each test case on that device). Results without a device are left out; an unknown project or build gets a 404.

The notifications endpoint answers `created` (`false` when the `sourceRef` was already sent, or the user turned these notifications off, with the reason in `skipped`); an unknown user gets a 404. The client service doesn't forward `/api/system`, so it's only reachable on the docker network.

## Architecture Overview

SparkyTC follows a three-tier architecture:

1. **Client service (React Router + React)**

   -  Handles UI rendering and client-side state
   -  Uses React Router (framework mode, formerly Remix) for server-side rendering and data loading
   -  Communicates with backend via REST API

2. **Backend service (Spring Boot)**

   -  Implements business logic and API endpoints
   -  Manages data persistence operations

3. **Database (PostgreSQL)**

   -  Stores application data

```mermaid
graph TD
    A[Browser] -->|HTTP/HTTPS| B[React Router Server]
    B -->|API Calls| C[Spring Boot Backend]
    C -->|SQL| D[(PostgreSQL)]
```

## Deploying SparkyTC to production

Each project has its own Jira settings in its **Settings** tab (admins only):

-  **When a test case fails**: *Disabled* (no issues are created, existing ones can still be linked), *Manual* (the pre-filled form described above) or *Automatic* (saving a failed result creates the issue right away from the test case, its `Expected Result` property, the test run's build and the run notes; missing details are sent as "Not provided", and if Jira rejects the issue the result is still saved and the tester gets a notification).
-  **Jira space**: the space (Jira project) issues are created in, picked from the spaces the Jira account can see. *Default* uses `JIRA_PROJECT_KEY`.
-  **Issue type**: the type of the issues created for failures, picked from the issue types of the chosen space (subtasks aren't listed). *Default* uses `JIRA_ISSUE_TYPE`. The issue type, chosen or default, must exist in the space, otherwise the settings aren't saved.

If Jira can't be reached the lists are replaced by text fields where the space key and issue type can be typed.

#### Reporting bugs in each user's name

Bugs are created with the shared Jira account, and Jira's **Reporter** is set to the Jira user linked to whoever reports the failure (in *Automatic* mode, whoever saved the result). Users without a linked Jira user report as the shared account, as before. The description always ends with "Reported from SparkyTC by …".

-  **In Jira (once):** the shared account needs the **Modify Reporter** permission in each space bugs are created in, the **Reporter** field on the create screen of the issue type, and the global **Browse users and groups** permission to search users. Each project's **Settings** tab shows whether the permission is in place for its space.
-  **In SparkyTC:** each user links their Jira user from their account page (search by name or email), and admins can link anyone from the **Jira user** column of the **Users** page. Only the Jira account id and name are stored, no Jira credentials.
-  If Jira rejects the reporter, the issue is created again as the shared account and the user gets a notification explaining why.
-  Jira's history still shows the shared account as the one that created the issue.

Before creating an issue, SparkyTC searches the Jira project for issues whose summary shares words with the new one and suggests them, so the tester can link an existing issue instead of creating a duplicate. The search uses Jira's text search and ranks results by the words both summaries have in common; it doesn't use AI.

#### Closing and reopening linked issues

While recording a result, the test case run page lists the linked issues that can change with it:

-  **Pass**: each linked issue that isn't done gets a **Close in Jira** checkbox. The tester chooses the transition from the ones Jira offers for the issue, with *Done* preselected.
-  **Fail**: each linked issue that is done gets a **Reopen in Jira** checkbox, with *To Do* preselected, and its assignee can be changed so that person is notified by Jira.
-  Nothing is changed unless the box is checked. On save, SparkyTC moves the issue and adds a comment, posted by the shared account, saying who closed or reopened it, the test case, test run and build, the run notes, and a link to the test case run in SparkyTC with its evidence.
-  The result is saved even if Jira refuses the change (e.g. the issue moved in the meantime); the tester stays on the page and sees what failed.
-  The shared account needs the **Transition issues**, **Add comments** and **Assign issues** permissions in the space, and the people offered as assignees are those Jira allows to be assigned the issue.

### Prerequisites

-  Docker and Docker Compose
-  PostgreSQL 16 (self-hosted, e.g. in its own Docker container, or a cloud provider), reachable from the containers
-  Clone of the repository

### Application setup

1. Create a `.env` file in the root directory:

```
DATABASE_URL=jdbc:postgresql://<your-db-host>:5432/<your-db-name>
DATABASE_USERNAME=<username>
DATABASE_PASSWORD=<password>
```

2. Build and start the application:

```bash
docker compose up -d --build
```

The first time takes a while. The services start in this order, and each waits for the one before it to finish well:

1. `pre-migration-backup` backs up the database (see [Backups](#backups)).
2. `database-migration` migrates the database to this version's schema if it's behind, and exits. On a new database it creates the whole schema.
3. `backend-service` and `client-service` start.

If the backup or the migration fails, the backend doesn't start, so it never runs on a database it can't use; `docker compose logs pre-migration-backup database-migration` shows why. `DATABASE_MIGRATION_MODE` doesn't go in `.env` anymore.

The application will be available at `http://localhost:3000` by default.

3. Check that the containers are running:

```bash
docker compose ps
```

`backend-service`, `client-service` and `database-backup` should be up (`database-backup` shows *healthy*), and `pre-migration-backup` and `database-migration` exited with code 0.

### Upgrading

```bash
git pull
docker compose up -d --build
```

The steps above run again: the database is backed up before anything changes, migrated if the new version needs it, and the new version starts. Every `docker compose up` makes a pre-migration backup and restarts the backend, even when there's nothing to migrate.

### Backups

The `database-backup` service backs up the database with `pg_dump` every day, into `backups/` next to `docker-compose.yml` on this server:

| Folder | What | Kept |
| --- | --- | --- |
| `backups/daily` | The backup made each day at `BACKUP_TIME` | The last `BACKUP_KEEP_DAILY` (7) |
| `backups/weekly` | Sunday's daily backup, under a second name (it doesn't use the space twice) | The last `BACKUP_KEEP_WEEKLY` (4) |
| `backups/pre-migration` | The backup made by each `docker compose up` | The last `BACKUP_KEEP_PRE_MIGRATION` (5) |
| `backups/manual` | Backups made by hand | The last `BACKUP_KEEP_MANUAL` (5) |

Together they stay under `BACKUP_MAX_GB` (10): past it, the oldest copies are deleted first, but the newest copy of each folder is always kept. See [Disk space](#disk-space).

Each backup is a compressed `pg_dump` file (custom format) that is checked with `pg_restore` before it's kept. Optional settings in `.env`:

```
BACKUP_TIME=03:00          # when the daily backup runs (HH:MM)
TZ=America/Mexico_City     # the time zone of BACKUP_TIME and of the file names (UTC by default)
BACKUP_KEEP_DAILY=7
BACKUP_KEEP_WEEKLY=4
BACKUP_KEEP_PRE_MIGRATION=5
BACKUP_KEEP_MANUAL=5
BACKUP_MAX_GB=10           # all the backups together, in GB (0 = no limit)
BACKUP_MIN_FREE_GB=5       # free space to leave on the disk, in GB, besides the size of the database
BACKUP_DIR=./backups       # where backups are written on this server
BACKUP_IMAGE=postgres:16   # pg_dump must be the PostgreSQL server's major version or newer
```

-  If a night's backup fails, it's tried again the next night, and `docker compose ps` shows `database-backup` as *unhealthy* until a backup works. `docker compose logs database-backup` shows why.
-  The backups connect with the same `DATABASE_*` settings and Docker network as the backend, so whatever lets the backend reach PostgreSQL also works for them.
-  The backups are on the same server as the database, so they protect against mistakes, failed upgrades and a damaged database, not against losing the server. Copy `backups/` somewhere else from time to time if that matters.
-  Back up by hand at any time, e.g. before changing data in bulk:

```bash
docker compose run --rm database-backup now
```

### Disk space

A full disk stops everything (imports fail, the database refuses writes), so the app takes care of what it can:

-  **Backups** are the biggest user: each one holds the whole database, with every image, video and evidence `.zip` (they live in the database). The retention and `BACKUP_MAX_GB` above keep them in check, and they apply to the copies that already exist the next time the stack starts or a backup is made. `docker compose run --rm database-backup prune` applies them right now.
-  **Before each backup** there must be room for it: the size of the database plus `BACKUP_MIN_FREE_GB`. If not, the oldest copies are deleted first (never the newest of each folder); if that isn't enough, the backup fails **without deleting anything** and says how much space is missing. A failed backup before an upgrade stops the upgrade, so it never runs without a copy of the data. The `database-backup` health check also shows *unhealthy* when the disk has less than `BACKUP_MIN_FREE_GB` free.
-  **Container logs** are rotated: each container keeps 3 files of 10 MB (`LOG_MAX_FILES` and `LOG_MAX_SIZE` change it). It applies to new containers, so `docker compose up -d` after updating.
-  **Docker** leaves the images and build cache of earlier builds behind after every `docker compose up --build`. `deploy/maintenance/cleanup.sh` removes them (never volumes, never what a running container uses; `--dry-run` only shows, `--all-images` also removes unused images over 30 days old). Run it after an upgrade, or every week from cron:

```
0 4 * * 0  cd /path/to/sparkytc && deploy/maintenance/cleanup.sh >> /var/log/sparkytc-cleanup.log 2>&1
```

**What uses the disk?** `deploy/maintenance/disk-report.sh` shows the disk, Docker, the containers' logs (with `sudo`), the backups by folder, and the database: its size, its largest tables and its attachments by type. It only reads.

**The disk is full:**

1. `deploy/maintenance/cleanup.sh` frees what Docker left behind.
2. `docker compose run --rm database-backup prune` applies the retention; lower `BACKUP_KEEP_*` or `BACKUP_MAX_GB` in `.env` and run it again to free more.
3. If the database itself is the big one (`disk-report.sh` says so), the attachments are what grows it: delete the evidence of old test runs you don't need, or move the server to a bigger disk. Deleting rows doesn't give the space back to the disk until PostgreSQL vacuums the table (`VACUUM FULL`, which locks it while it runs).

### Restoring a backup

List the backups, newest first:

```bash
docker compose run --rm database-backup restore list
```

**Check a backup** by restoring it into a new database, without touching SparkyTC's. The database user needs permission to create databases:

```bash
docker compose run --rm database-backup restore daily/<file>.dump --into sparkytc_restore_test
```

It prints the schema version it restored. Look at the data with `psql` if you like, then drop the copy (`DROP DATABASE sparkytc_restore_test;`). Doing this every few months makes sure the backups work when they're needed.

**Restore over SparkyTC's database**, e.g. after data was lost:

```bash
docker compose stop backend-service
docker compose run --rm database-backup restore daily/<file>.dump --replace
docker compose up -d
```

It asks you to type the database name before going on, and refuses while the backend (or anything else) is connected. It empties the `public` schema, including tables a newer version added, and restores the backup into it, so the database user must own the database. Everything after the backup is lost, so back up by hand first if what's there may still be needed.

### Rolling back an upgrade

If a new version doesn't work, go back to the previous version and the database it had:

1. Stop the backend: `docker compose stop backend-service`.
2. Restore the pre-migration backup made by the upgrade (the newest in `backups/pre-migration`, see `restore list`): `docker compose run --rm database-backup restore pre-migration/<file>.dump --replace`. If the upgrade didn't change the schema (its changelog has no database schema under **Upgrading**), you can skip this step and keep the data entered since.
3. Go back to the previous version's code: `git checkout v<previous version>`, e.g. `git checkout v2.5.0`. Versions before 2.5.0 don't migrate on their own: for them, add `DATABASE_MIGRATION_MODE=NONE` to `.env`.
4. Start it: `docker compose up -d --build`.

Then report what went wrong in an issue. To return to the latest version later, `git checkout main` and upgrade as usual.

## Running the development server

### Prerequisites

-  Node.js >= 22.0.0
-  npm or yarn
-  JDK 21 or later
-  Kotlin 1.9.x
-  Clone of the repository

You will also need a postgres database instance, either running locally or in a cloud provider.

### Running the backend service

1. Configure database environment variables

In this example, we'll connect to a postgres database running locally named `example-database`:

```
DATABASE_MIGRATION_MODE=MIGRATE # this setting will trigger the database migration
DATABASE_URL=jdbc:postgresql://localhost:5432/example-database
DATABASE_USERNAME=your_username
DATABASE_PASSWORD=your_password
```

2. Update the backend service to the latest schema

Once the environment variables are setup, the service is ready to run. This can be done through your favorite IDE, such as IntelliJ, or by running the gradle script manually.

To boot the backend via gradle directly, open a new terminal window and navigate to the project directory. Next, run the following commands:

```bash
cd service
./gradlew bootRun
```

The backend service will start up and migrate the database to the latest schema. Once complete, the service will shut down automatically.

3. Run the backend service

We'll need to update the environment variables to turn off migration mode:

```
DATABASE_MIGRATION_MODE=NONE # this setting will run the service normally
```

Running the service again will now start the backend service on `http://localhost:8080` by default.

### Running the client service

1. Install dependencies

Navigate to the client directory from with the project directory and install the required packages:

```bash
cd client
npm install
```

2. Configure environment variables

Create a `.env` file in the frontend directory:

```
# Backend API URL
VITE_API_URL=http://localhost:8080
```

3. Start the development server

```bash
npm run dev
```

The frontend development server will start on `http://localhost:5173` by default. You can now access the application in your web browser.

---

SparkyTC is based on [Cherry](https://github.com/bennettadam/cherry) by Adam Bennett and is distributed under the Apache License 2.0 (see [LICENSE](./LICENSE)). It has been modified to add CSV import, media attachments, Jira integration and user accounts, among other changes.
