# Contributing to Trackr

How work on Trackr goes from an idea to a release. It applies to everyone who changes the code, people and AI assistants alike. To run Trackr locally, see [Running the development server](./README.md#running-the-development-server).

## 1. Every change starts as an issue

- Bugs and ideas are reported as GitHub issues with the **Bug report** or **Feature request** form, not in chats or messages. Feedback from users goes there too, with the steps and a screenshot or video when possible.
- New issues get the `triage` label. Triage, at least once a week, decides:
  - the type (`bug`, `enhancement`, `maintenance`, `documentation`);
  - for bugs, the severity, as exactly one severity label from the table below;
  - the milestone (the version it's planned for), or that it's not planned.

  Then the `triage` label is removed. An issue keeps it while it has open questions only the owner can answer.
- An issue is **ready** to start when its expected result is clear, with acceptance criteria for features and steps to reproduce for bugs, and open questions are answered.
- Bugs go before features, by severity:

  | Label | Meaning | Aim |
  | --- | --- | --- |
  | `severity: critical` | Data is lost, someone sees what they shouldn't, or nobody can work | Fix now, as a hotfix |
  | `severity: high` | A main task can't be done and there's no workaround | Next release |
  | `severity: medium` | There's a workaround | Planned in a milestone |
  | `severity: low` | Cosmetic or minor | When there's room |

## 2. One branch and one pull request per issue

- Branch from an up-to-date `main`, named after the type and the issue: `feat/123-timeline-zoom`, `fix/130-search-old-issues`, `chore/...`, `docs/...`.
- Keep the branch to that issue, and short-lived: days, not weeks. Big features are split into issues that each leave `main` working.
- Commit messages say what changes and why, in the imperative ("Keep moved issues' old keys working").
- Open the pull request early and fill in the template. It **closes its issue** (`Closes #123`).
- Pull requests are **squash merged**, so each one is a single commit in `main`, and the branch is deleted afterwards.

## 3. Definition of done

A pull request is ready to merge when:

- **The checks pass locally**, run before pushing (the repository has no automated CI):
  - server: `npm test` (the `node:test` suites in `server/test`);
  - web app: `npm run build`, with no errors;
  - for changes to Whiteboards, Tests or Stock, their own build (see [Running the development server](./README.md#running-the-development-server));
  - for changes to `Dockerfile`, `docker-compose.yml`, `scripts/` or `mac/`, `docker compose build` and a start on a copy of real data.
- **Tests cover the change**: new behavior has tests, and a fixed bug has a test that failed before the fix.
- **Browser changes pass the end-to-end tests** (`npm run e2e`, see below). New behavior in the browser gets a step in its suite, or a new suite.
- **Permissions hold**: anything that reads or changes issues, pages or settings is checked on the server, for people with each role and for someone outside the project, not only hidden in the interface.
- **The changelog has a line** under **Unreleased** in [CHANGELOG.md](./CHANGELOG.md), in the right group (Added, Changed, Fixed, Removed, Security), written for users. Changes users don't notice don't need one.
- **Database changes** are added in `server/src/db.js` (new tables, or `addColumn` for new columns) so existing databases migrate on start, never by editing data by hand, and say so under **Upgrading** when something must be done on the server.
- **Docs are updated**: the README when users or deployers need to know.
- **New text is translated**: text people see goes through `tr()` (`client/src/i18n.js`), written in English, and `node scripts/i18n-check.mjs es` lists what the Spanish dictionary (`client/src/locales/es.js`) is still missing. Values sent to the server (statuses, priorities, JQL) stay in English: show `tr(value)`, send `value`.
- **Someone reviewed it**: the owner approves every pull request, including the ones written with an AI assistant.
- **The version wasn't changed**: only release pull requests change it.

### End-to-end tests

The suites in `e2e/suites/` drive Trackr in Chromium with [Playwright](https://playwright.dev): every page, issues and fields, workflows, automation, the timeline, bulk changes, reports, notifications, Docs and live co-editing, whiteboards, permissions and groups, user types, invitations, search, the audit log, Stock and sign-in. The runner starts Trackr on a fresh database in a temporary folder, with stand-ins for Google, so a run never touches real data.

1. The first time: `npm i --no-save playwright && npx playwright install chromium`.
2. Build the web app: `npm run build`.
3. Run them: `npm run e2e` (every suite, a few minutes) or `npm run e2e -- timeline bulk` (some of them; `--list` names them all).

Screenshots, each suite's output and the server log go to `e2e/out/`. A suite can also run on its own against a server you started: `E2E_BASE=http://localhost:8080 node e2e/suites/perm.mjs`.

To add a test:

- Put it in the suite of its area, or a new `e2e/suites/<name>.mjs` added to the list in `e2e/run.mjs`. Each suite makes its own project and data, named so it can run again.
- Find elements by role or label, as a person would (`getByRole('button', { name: 'Create epic' })`), and check what the server stored through the API, not only what the page shows.

## 4. Versions and releases

Trackr follows [Semantic Versioning](https://semver.org/):

- **Patch** (1.0.1): bug fixes only.
- **Minor** (1.1.0): new features or compatible changes, including database changes that migrate existing data on start.
- **Major** (2.0.0): changes that break something for users, deployers or the APIs other tools use.

Releasing is its own pull request, named `Release X.Y.Z`, from a `release/X.Y.Z` branch:

1. Pick the version from what's under **Unreleased**.
2. Change `version` in `package.json`, `server/package.json`, `client/package.json`, `apps/desktop/package.json` and `apps/mobile/package.json`, and in `package-lock.json`.
3. In `CHANGELOG.md`, rename **Unreleased** to the version and date, add **Upgrading** steps (anything to do by hand), start an empty **Unreleased**, and update the compare links at the bottom.
4. Once it's merged, publish the GitHub release: tag `vX.Y.Z` on `main`, title `Trackr X.Y.Z`, with that version's changelog section as notes and the link `compare/vPREVIOUS...vX.Y.Z`. Attach the app builds (APK, `.dmg`, Windows installer) when they changed.

## 5. Hotfixes

For a critical bug in production that can't wait for the next release:

1. Branch `hotfix/X.Y.Z` from the tag of the release in production, e.g. `v1.0.0` for 1.0.1.
2. Fix it with a test, bump the patch version and add the changelog entry.
3. Release it from that branch (tag `v1.0.1`), then merge the same fix into `main` with a pull request so it isn't lost.

## 6. The APIs are a contract

Tools connect to Trackr as if it were Jira Cloud or Confluence (co-bord, ProDash, SparkyTC, scripts), and the apps and integrations use `/rest/trackr/1.0`. Fields and endpoints can be added, but not removed or changed in meaning, in `/rest/api/2`, `/rest/api/3`, `/rest/agile/1.0`, `/wiki/rest/api`, `/wiki/api/v2` and `/rest/trackr/1.0`. A breaking change needs a major version, with the old behavior announced as deprecated in the changelog at least one minor release before.

## 7. Maintenance

- **Dependencies**: reviewed by hand, at least once a month (`npm outdated` at the root, in `server` and `client`, and the vendored apps). Minor and patch updates go in one pull request once the checks pass locally. Major updates (Node, Express, React, Vite) get their own issue, since they may need code changes.
- **Vendored apps**: `cobord/`, `sparkytc/` and `sparkstock/` are copies of their own repositories, changed here only for what Trackr needs. Fixes that belong to the app go to its own repository too.
- **Security**: report vulnerabilities privately, as [SECURITY.md](./SECURITY.md) explains.
- **Branches**: merged branches are deleted; old unmerged ones are closed or deleted at triage.

## 8. Working with AI assistants

Sessions of Claude Code follow this guide like anyone else:

- **One session per issue, in its own branch.** Two sessions never change the same files at once.
- **The issue says what to do.** Plans, decisions and follow-ups go in the issue, not only in the chat.
- **Every pull request is reviewed and approved by the owner before merging.**
- **No bulk activity on GitHub.** Assistants push branches and open pull requests when asked, but never create issues, labels, milestones or comments in bulk, and don't retry what GitHub refuses. Several issues from one plan are written up for the owner to create.
