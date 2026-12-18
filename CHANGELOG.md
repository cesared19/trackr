# Changelog

Notable changes to Trackr, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/). Each pull request adds its line under **Unreleased**; a release pull request turns that section into the new version (see [CONTRIBUTING.md](./CONTRIBUTING.md)).

When a version changes something to do by hand on the server, its entry says so under **Upgrading**. The database migrates on its own when Trackr starts: back up the `trackr-data` volume first (`scripts/backup.sh`, or **Back Up Trackr** on a Mac).

## [Unreleased]

### Added
- **Bring your old SparkyTC project into your Trackr project.** In the project's Tests, Test Cases → **Import** → *From another SparkyTC*: sign in to the SparkyTC server you tested in before, pick the project, and it's copied in with its suites, test cases, steps and files, plans, builds and test runs with their full results history, dates and people. Copying again only adds what's new, so you can keep testing there until you switch. For people with **Create, edit and delete test cases** in the project.
- **Who may change test cases is set per project in Trackr.** Project settings → Permissions has **Create, edit and delete test cases** (also suites, sections and shared steps), for members by default, and can be given to named people and groups like the other permissions. Everyone who can see a project reads its test cases and runs its tests; Tests refuses changes from anyone else and hides its New, Import, Edit and Delete buttons from them.
- **A project's whiteboards work with its issues, Docs and Tests from the start.** Linking a project's Whiteboards connects them to the project's issues (cards create issues, a board can show the project's board as a live Kanban filtered with JQL), its Docs space (**Publish to Docs** makes a page there) and its Tests (**Generate tests from the flow** makes test cases and a plan). Giving the project a Docs space connects it too. No shared account is stored for this: the built-in whiteboards call Trackr as the person using the board, so what they create is theirs and they only see and change what their own permissions allow (rules act as the person who made them). **Project settings → Features** shows what they're connected to and has **Connect again**. `POST /rest/trackr/1.0/project/{key}/tools/connect`; the sidebar's `tools.connected` says what was connected and when.
- **Profile settings, redone.** Avatar → Profile now has sections on the left: Profile (photo, name), Preferences (language and theme), Notifications, Security and API tokens. The theme is saved with you, so it follows you to every browser and app. Security shows how you sign in, changes your password (asking for the current one) and signs you out everywhere else in one click.
- **Trackr in Spanish.** Avatar → Profile → **Language**: English or Español, for each person, English by default. The whole web app follows it: menus, pages, dialogs, dates and the server's messages. Stock and Insights follow it too and no longer have language switches of their own. Names people give things stay as written; Whiteboards, Tests and emails are still in English. `language` on `/rest/api/2/myself` (and `PUT /rest/api/2/user/{id}` for yourself); Jira's `/rest/api/3/myself` reports the matching `locale`.
- **Starred in the sidebar.** Star a project (next to its name in the sidebar), a filter, a dashboard or a Docs page and it's in **Starred** at the top of every project's sidebar. Unstar there while customizing. `GET /rest/trackr/1.0/myself/starred`; dashboards carry `isFavourite`.
- **Filters in the sidebar opens up**, as in Jira: your starred filters, the project's default filters (My open issues, Reported by me, All issues, Open, Done, Created, Resolved and Updated recently) and **View all filters**.
- **Starred can be reordered** in **Customize sidebar**, with the up and down buttons.
- **Folding sidebar groups.** Starred, Planning, Tools and Shortcuts fold up with their heading, as in Jira, and stay folded for you.
- **Project sidebar.** Filters, dashboards, Docs, whiteboards and tests now live inside each project, in its left bar next to Summary, Timeline, Backlog, the active sprint, a new Calendar, List, Reports, Releases and Components. Everyone can reorder and hide items for themselves (**Customize sidebar**); project admins turn items off for the project and add shortcuts. A project's Whiteboards and Tests open its own co-bord and SparkyTC project, linked by a project admin. Across-project filters, dashboards, whiteboards and tests are under **Projects** in the top bar.
- **Profile photos.** Upload a photo in your profile (avatar → Profile → Photo): it's cropped to a square from the middle of the picture and shown next to your name everywhere in Trackr, also to Jira tools through `avatarUrls`. Admins can set someone else's with `PUT /rest/api/2/user/{id}/avatar`.

### Changed
- In a project, Tests starts with its tabs right under Trackr's top bar: its own top bar, project list and project title no longer stack on top of Trackr's sidebar. Trackr's **Tests** page (all projects) keeps them.
- Tests inside Trackr no longer has a **Users** menu: who opens which Tests project, and who may change its test cases, come from Trackr's projects and permissions each time someone opens Tests. Tests admins no longer assign projects to people there.
- Inside Trackr, Whiteboards, Tests and Stock name the tools as Trackr does: **Trackr issues** (not Jira), **Docs** (not Confluence), **Tests** (not SparkyTC) and **Stock** (not SparkStock). Used on their own they keep their names.
- The top bar no longer has **Filters**, **Dashboards**, **Whiteboards** and **Tests**: they're in each project's sidebar, and under **Projects → Across projects**. People whose user type has no projects keep Dashboards, Whiteboards and Tests in the top bar.
- Trackr's text is set in IBM Plex Sans, and code and JQL in IBM Plex Mono, also inside Whiteboards. Both fonts are bundled with the app.
- Interface icons drawn with emoji or text characters (📎, 👁, 🕑, ⚙, ✕, ▾…) are now proper icons, and Reports and settings pages open with shorter explanations.
- The Attachments section's button is **Upload**, so it no longer has the same name as **Attach** under the issue title.

- Whiteboards' **Images, videos, audio and files** menu no longer runs off the bottom of short windows: it's centred on its button and scrolls.
- When Tests or Stock can't start (a part not built, Java missing, or turned off), the server's log says why when it starts, instead of leaving them silently out.

### Security
- **Whiteboards' first-run setup could be reached through Trackr's address.** On a new server, until someone first opened Whiteboards, anyone could make themselves a Whiteboards admin with `POST /api/setup`. Inside Trackr, Whiteboards now has no setup, no password sign-in, no password changes and no accounts made by hand (everyone comes from Trackr), and Trackr's proxy refuses those paths too.
- **Tests and Stock no longer take passwords inside Trackr.** Their sign-in pages accepted a username and password even inside Trackr, so an account copied in from a SparkyTC that ran on its own kept working with its old password, also for someone deactivated in Trackr. Now only Trackr's sign-in works. Deactivating someone in Trackr (by hand or through SCIM) also deactivates their Tests account and ends their Tests, Stock and Whiteboards sessions.
- The setup screen no longer counts a request without an Origin or Referer as "on this machine": behind a reverse proxy on the same machine that adds no `X-Forwarded-For`, such a request could set the server up without the setup code.
- Copying a project from another SparkyTC refuses this machine's own addresses and link-local ones (such as a cloud's metadata address), limits how often someone may try, and can be limited to the servers an admin lists (`SPARKYTC_IMPORT_HOSTS`).
- Avatar images no longer reveal anything to people who aren't signed in: a person's initials need the key in the address Trackr gives out, and a project's image looks the same whether or not that key exists.
- The incoming-email webhook address carries its token as its password (`https://inbound:TOKEN@…`, sent by mail services as a header) instead of in the query string, which proxies log.
- Trackr's own pages only run Trackr's scripts (`script-src`), so a script slipped into a page wouldn't run.

### Upgrading
- Incoming email: addresses set up with `?token=` keep working, but the server logs a warning. Make a new token in System settings → Incoming email and give your mail service the new address.
- Copying from a SparkyTC server on the same machine as Trackr (`localhost`) now needs `SPARKYTC_IMPORT_HOSTS` listing it.
- Scripts that set up a new server from the server itself without a browser need the setup code (`TRACKR_SETUP_CODE` or the one in the log).

### Fixed
- On phones, a project's sidebar spread its groups into columns with their headings; it's one scrolling row of links again.
- Stock and Insights were in Spanish when the browser was set to Spanish, while the rest of Trackr is in English. They now follow Trackr's language setting (below), English unless you pick Español.
- Stock was missing from the top bar for the first minutes after Trackr started (after an update, for instance), until the page was reloaded once Stock was up. It now shows while it starts.
- Stock: going back to its home page (**Dashboard**) from another Stock page showed "Something went wrong… Unable to decode turbo-stream response". Trackr now forwards the request for that page's data to Stock. Every page linked from Stock's and Tests' home pages is checked by a new end-to-end suite, `apps-nav`.
- Label chips are the same height as the epic and status chips next to them, avatars no longer show a halo on grey panels, and their initials are centred.
- In an issue's details, **Time tracking** lines up with the other values.
- Timeline: the **Scheduled outside any epic** heading has room on the left and spans the whole row, and it's as tall as the other rows, so the dependency lines drawn below it land on their bars.

## [1.0.0] - 2026-12-16

The first release: everything Trackr has today.

### Added
- **Issues the way Jira does them.** Projects with keys, epics, stories, tasks, bugs and sub-tasks, every Jira field plus each project's own custom fields, issue links, watchers, attachments, comments with @mentions, time tracking and history.
- **Boards and planning.** Scrum backlog and active sprint boards, Kanban boards, sprints, and a **timeline** of epics and their issues with drag to reschedule and dependency lines.
- **Search and reporting.** JQL with saved, starred and shared filters, **Ctrl+K search** across issues, Docs pages, test cases, devices, projects, filters and people, dashboards with 15 gadgets, the sprint report with burndown, velocity, **cumulative flow** and a **control chart**.
- **Working in bulk and automatically.** **Bulk changes** (edit, change status, move to another project, watch, delete) and **automation rules** (triggers, JQL conditions and actions such as transition, assign, label, comment and email; also on a schedule).
- **Workflows and screens.** A workflow editor per project and issue type, with conditions, validators and post-assign rules, and field settings for the Create screen and the issue.
- **Who sees what.** Open, limited and private projects, roles for people and groups, permission schemes with grants to named people and groups, issue security levels, guests and invitations, user types, and an **audit log** of admin changes and sign-ins.
- **Notifications.** Email notifications with **per-project settings** (who hears about which change) and a **daily digest**, webhooks signed with HMAC-SHA256, and issues and comments created **by email**.
- **Docs** (Confluence): spaces, a rich editor with live co-editing, templates, versions, comments, restrictions, blogs, analytics and the Confluence REST API.
- **Built-in apps**: Whiteboards (co-bord), Tests (SparkyTC), Stock (SparkStock) and Insights (ProDash), with one sign-in and one theme.
- **Sign-in**: passwords, Google and any OpenID Connect provider, Google Workspace group sync, SCIM provisioning, sign-in expiry and limits on password guessing.
- **Moving in**: Jira CSV import that keeps issue keys, and copying from co-bord and SparkyTC servers.
- **Running it**: one Docker container, HTTPS with Caddy, a setup screen, backups, a Mac launcher with no terminal, and apps for Android, iOS, macOS and Windows.
- **APIs**: Jira REST v2 and v3, the Agile API and the Confluence API, so Jira and Confluence tools connect as they are.

[Unreleased]: https://github.com/cesared19/trackr/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/cesared19/trackr/releases/tag/v1.0.0
