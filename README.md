<p align="center">
  <img src="docs/assets/banner.jpg" alt="Trackr: plan, track and ship together" width="100%">
</p>

<p align="center">
  <a href="#what-you-get">What you get</a> ·
  <a href="#features-100">Features</a> ·
  <a href="#architecture-overview">Architecture</a> ·
  <a href="#deploying-trackr-to-production">Deploying</a> ·
  <a href="#running-the-development-server">Development</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

**Trackr is a self-hosted tracker for software teams: issues and boards, a timeline, docs, whiteboards and tests in one place, working the way Jira does, with no seat limit.**

<p align="center">
  <img src="docs/assets/board-light.jpg" alt="The active sprint board, with issues in To Do, In Progress and In Review" width="49%">
  <img src="docs/assets/timeline-dark.jpg" alt="The timeline: epics and their issues on a time bar, with a dependency line" width="49%">
</p>
<p align="center">
  <img src="docs/assets/docs-light.jpg" alt="A Docs page in a space, with its page tree" width="49%">
  <img src="docs/assets/reports-dark.jpg" alt="Flow reports: cumulative flow and the control chart" width="49%">
</p>

## What you get

- **Jira, without the seat count.** Projects with keys, epics, stories and sub-tasks, Scrum and Kanban boards, sprints, JQL, filters and dashboards, and the same REST API, so Jira tools and scripts work as they are.
- **Planning you can see.** A timeline with dependencies, bulk changes, automation rules, and reports: sprint burndown, velocity, cumulative flow and cycle time.
- **Docs, whiteboards and tests next to the issues.** A Confluence-style wiki edited live by several people, co-bord's whiteboards, SparkyTC's test management and SparkStock's device stock, all built in.
- **Control over who sees what.** Open, limited and private projects, roles and permission schemes, security levels, guests, user types, Google or any OpenID Connect sign-in, SCIM and an audit log.
- **Find anything, hear about what matters.** Ctrl+K search across issues, pages, tests and devices, notification settings per project, and a daily digest.
- **Ready to run.** One Docker container (or a double-click on a Mac), HTTPS with Caddy, backups, and apps for Android, iOS, macOS and Windows.

Trackr works the way Jira does, so anyone who has used Jira can find their way around: same concepts, same screens, same URLs, same query language, same REST API layout.

**Docs** (Trackr's Confluence: spaces of pages, linked both ways with issues, edited live by several people at once), co-bord (**Whiteboards**), SparkyTC (**Tests**, test management), SparkStock (**Stock**, device stock) and ProDash (**Insights**) are built in. Tools written for Jira Cloud, such as co-bord's Jira features, ProDash and a SparkyTC running on its own, connect to Trackr the same way they connect to Jira. The interface follows co-bord's look and feel on Trackr's indigo palette, with light, dark and system themes. Trackr runs in the browser as an installable web app, and as Android, iOS, macOS and Windows apps.

## Features (1.0.0)

### Overview

| Jira concept | In Trackr |
|---|---|
| Projects with keys | `WEB`, `OPS`… issues are numbered `WEB-1`, `WEB-2`… |
| Issue types | Epic → Story / Task / Bug → Sub-task (same hierarchy rules) |
| Workflow | To Do → In Progress → In Review → Done (status categories To Do / In Progress / Done; resolution set automatically) |
| Fields | Summary, description, assignee, reporter, priority (Highest…Lowest), severity, labels, components, fix and affects versions, environment, story points, sprint, parent/epic, start and due dates, time tracking (estimates and work log), resolution, flag, issue links (blocks, relates, duplicates, clones), watchers, plus each project's own custom fields (text, paragraph, number, date, select, multi-select, user, URL) |
| Field settings | **Project settings → Fields**: turn each field on or off, choose which issue types show it, edit the severity options. **Screens** sets, per field and issue type, whether it's *optional*, *required* (must be filled in to create the issue and can't be emptied later, checked by the server on every API) or *issue only* (left off Create, filled in later), including description and assignee; Jira's create metadata follows it. Its **Issue screen** sets what can change once the issue exists: *editable*, *read-only* (changed only through a workflow transition that asks for it, or by project admins) or *hidden*; the server refuses other edits. **Components** and **Versions** tabs (release, archive, issue counts) |
| Scrum board | **Backlog** (drag issues between sprints, rank, inline create, epic panel) and **Active sprint** board (drag across columns, quick filters, avatar filters, swimlanes by assignee/epic) |
| Sprints | Create, start (duration/goal), complete (open issues move to backlog or next sprint) |
| Kanban board | Continuous-flow board for non-sprint projects |
| Issue view | `/browse/WEB-12` or the `?selectedIssue=` modal on boards, with inline editing, sub-tasks/child issues, comments, History tab |
| JQL | Advanced search with `AND/OR/NOT`, `=, !=, ~, IN, IS EMPTY, >, <`, `ORDER BY`, `currentUser()`, `openSprints()`, `startOfWeek()`, relative dates (`-7d`)… plus a Basic mode |
| Filters | Save a search as a filter, star it (starred ones are in the sidebar's **Starred** and marked on **Filters**), edit it or **Save as** a copy, and share it with everyone, with projects or with particular people. `filter = "name"` in JQL. CSV export |
| Your work | Assigned to me / Worked on / Watching |
| Attachments | **Attach** under the issue title, drag-and-drop or paste onto any issue, on Create issue and on comments, image thumbnails and preview, download, delete (25 MB default limit) |
| Email notifications | Assignee, reporter and watchers are emailed on create, edit, transition, assign, comment and attachment. @mention by email (`@sam@example.com`) notifies and adds a watcher. Users can opt out. |
| Sprint report | Same sections as Jira: burndown with guideline (story points or issue count), completed, not completed, completed outside the sprint, removed, `*` for issues added after start, estimate changes shown as `3 → 5`, full event log |
| Dashboards | Per project (in its sidebar, starting with the project's status, activity, created vs resolved and workload, visible to everyone in the project) or personal, under **Projects → Across projects**. Multiple dashboards, 5 layouts, share or copy. Gadgets: Filter results, Assigned to me, Watched issues, Activity stream, Pie chart, Issue statistics, Two-dimensional filter statistics, Created vs. resolved, Recently created, Average age, Resolution time, Sprint burndown, Sprint health, Days remaining, Text |
| Reports | Sprint report, velocity (committed vs completed), sprint progress, team workload |
| Integrations | Outgoing webhooks (signed with HMAC-SHA256, event and JQL filters, retries with backoff, delivery log) and personal API tokens for scripts |
| Docs (Confluence) | **Docs** in the top bar (`/wiki`): spaces with a page tree (drag to move or reorder), templates (meeting notes, requirements, decision, retrospective, how-to, troubleshooting, project plan, release notes, plus your own), a rich editor (type `/` for headings, tables, action items, info/note/success/warning/error panels, status lozenges, dates, expand sections, code with highlighting, table of contents, child pages, images and files, `@` mentions), live Trackr issues and JQL issue tables on pages, **live co-editing** (several people type on the same page at once and see each other's cursors with names; **Edit** becomes **Join editing** while someone is on it; unpublished changes are kept for everyone until someone publishes), drafts saved as you type, version history with compare and restore, page and inline comments (select text → **Comment**, resolve), **Create issue** from selected text, labels, likes, stars, watching (emails), view and edit restrictions, copy and move, trash, search with highlights, and export to PDF, Word, HTML and Markdown. Issues list the pages that mention them, were created from them or are linked to them. Spaces can be linked to a project, which then shows **Docs** in its sidebar. Each space has a **Blog** (dated posts, newest first, outside the page tree, with the same editor, comments, likes and live editing; **Follow the blog** emails each new post without the space's page changes, and **Feed** gives a private RSS address for feed readers) and **Analytics** (views and readers per day, the most read pages and posts, who wrote most; views from before per-day counting are placed on each reader's last visit and marked as estimates); each page's ••• → **Analytics** shows its views, and to its editors who read it. The Confluence API has blog posts (`type=blogpost`, `/wiki/api/v2/blogposts`) and `/wiki/rest/api/analytics/content/{id}/views` and `/viewers` |
| Whiteboards (co-bord) | co-bord's real-time boards inside Trackr at `/whiteboards` (everyone on a board edits it at once, with live cursors), running in Trackr's own server (nothing extra to install or run): one sign-in, same theme, boards copied over from another co-bord server in one step, and co-bord's Jira features (Kanban block, cards that create issues, dailies) pointed at this Trackr with one click (**Use this Trackr**) |
| Tests (SparkyTC) | SparkyTC's test management inside Trackr at `/tests`: projects of test cases with steps, test plans, test runs with pass/fail per step, images and videos as evidence, builds, time tracking and reports. Same sign-in and theme as Trackr, and **Create bug in Jira** on a failed result creates the bug in this Trackr, reported by the person testing. Data from a SparkyTC server that ran on its own is copied in from ⚙ → **System settings → Import from SparkyTC** |
| Stock (SparkStock) | SparkStock's device stock inside Trackr at `/stock`: VR headsets lent to testers (checked out and returned, due dates, overdue loans), laptops and monitors assigned to people, device types with their own fields, asset tags and printable QR labels, history, CSV import, reports and the test coverage matrix. It runs with Tests: testers record the device each result ran on, and loan and warranty reminders go to Tests' bell. Same sign-in and theme as Trackr; Trackr admins are its admins. Who sees it is set in user types (**Stock**) |
| Insights (ProDash) | ProDash's dashboard in every project's sidebar: open/closed, forecast to close everything, open by status, stuck tickets, epics, bug report, saved views, PNG export |
| Confluence REST API | `/wiki/rest/api` (v1: `content`, `content/{id}/child/attachment`, `label`, `space`, `search?cql=` with `type`, `space`, `title ~`, `text ~`, `label`, `ancestor`, `parent`, `creator`, `lastmodified`, `AND/OR/NOT`, `ORDER BY`) and `/wiki/api/v2` (`pages`, `spaces`, `children`, `attachments`, `labels`, `versions`, comments). Bodies in Confluence storage format, converted both ways (panels, status, Jira issue and JQL macros, code, expand, task lists, images, page links). Sign in with the email and a Trackr API token, as for Jira, so co-bord's Confluence export and other Confluence tools work with Trackr's address |
| Jira Cloud REST v3 | `/rest/api/3` with ADF descriptions and comments, `accountId`s, `search/jql` with `nextPageToken`, `createmeta`, `mypermissions`, remote links, `customfield_10016` (story points) and `customfield_10020` (sprint), and the Agile API paging co-bord and ProDash use |
| People | Admin and member roles, add/deactivate users, profile and password |
| Your settings | Avatar → Profile: sections for **Profile** (photo, name), **Preferences** (language, theme), **Notifications**, **Security** (how you sign in, changing your password with the current one, signing out everywhere else) and **API tokens**. Language and theme are saved with you, so they follow you to every browser and app |
| Language | Avatar → Profile → Preferences → **Language**: English or Español, per person. The whole web app follows it (menus, pages, dates, messages from the server), and so do Stock and Insights, which have no language switches of their own inside Trackr. Names people give things (projects, statuses they add, issues, pages) stay as written. Whiteboards and Tests are in English, and emails are sent in English |
| User types | ⚙ → **System settings → User types**: choose which parts of Trackr each kind of person sees (Your work, Projects and issues, Create issues, Boards and backlog, Filters, Reports, Insights, Dashboards, Docs, Whiteboards, Tests, People), then give people a type in **People**. Trackr on the web and in the apps only loads those parts for them, so their menus and downloads stay small. Starts with Full access (the default), Stakeholder and Tester as examples. Admins always see everything |
| Moving from Jira | ⚙ → **System settings → Import from Jira**: upload Jira's CSV export, check the preview, import. Keeps issue keys, epics and sub-tasks, sprints, comments with authors and dates, labels, story points, watchers and dates, and components, versions, severity, environment, flag, estimates, work log and issue links. Re-import with **Fill in fields on issues already in Trackr** to add these to issues imported earlier |
| REST API | `/rest/api/2/...` and `/rest/agile/1.0/...` with Jira-shaped JSON (`{ key, fields: {...} }`) and `{ errorMessages: [] }` errors |

### User types

Admins decide what each kind of person sees in ⚙ → **System settings → User types**. A type is a list of Trackr's parts; **Everything** also includes parts added in later versions. Everyone without a type gets the default one (Full access at first), and **People** has a User type column to change it, also when adding someone. Admins always see everything, whatever their type.

Only what someone's type includes is loaded: the menus, the start page (the first of Your work, Projects, Docs, Whiteboards, Tests, Dashboards and People they have), and the code itself, since each part of the web app is downloaded the first time it's opened. A link to a part someone doesn't have says so instead of opening it. Changes apply when they next come back to Trackr's tab, without signing out. The iOS, Android, macOS and Windows apps show the same web app, so they follow the same types.

Docs, Whiteboards, Tests, Insights and Dashboards are also refused by the server for people whose type leaves them out, including through the Confluence API. The issue-tracking parts (boards, filters, reports, Create) are taken out of the interface; who may see and change issues is decided per project, below.

### Inviting people and guests

**People → Invite people** (admins), or **Invite someone by email** in a project's **Access** tab or a Docs space's settings (their admins), sends an email with a link to join (valid for 7 days). The invitation says what the person will get, with the same controls as anyone with an account:

- **Guest** or **member**. A guest sees *only* what they're given: the projects and groups in the invitation, and any role added later. Unlike members, guests don't see the open and limited projects everyone else works in, don't see filters shared with "everyone", and only find the people of their own projects when picking assignees.
- **Projects**, each with a role (viewer, member or admin), **Docs spaces**, each with a role (viewer, editor or admin), and **groups** (admins).
- **User type** (admins): which parts of Trackr they see. Guests get **Guest** unless you choose another (issues, boards, filters and Docs; Whiteboards, Tests, Stock and People stay hidden). In Docs a guest only sees the spaces they're given and the spaces linked to their projects, and can't create spaces.

The invited person chooses a password, or uses **Continue with Google** with the invited address (from any domain, even when Google sign-in is limited to yours). Guests keep their password even when passwords are for administrators only. Admins see each new link, to pass it on themselves when email isn't set up. Pending invitations are listed on the People page and in the project's Access tab, where they can be resent (a new link replaces the old one) or withdrawn. A project or space admin who isn't a Trackr admin can only invite guests, to the projects and spaces they run.

### Groups: organizations, teams and groups

In ⚙ → **System settings → Groups**, admins put people in **organizations**, the **teams** inside them, and **groups** (inside an organization or team, or on their own). Being in a team counts as being in its organization, so giving an organization a role in a project gives it to all its teams; giving one team a higher role gives just that team more. Groups are also offered when sharing a filter, and JQL has `membersOf("Platform")` (e.g. `assignee in membersOf("Acme")`). Jira's `/rest/api/3/groups/picker` and `/group/member` answer for tools that use them.

### Project access

Each project has an access level, in **Project settings → Access** (and when creating a project):

| Access | Who sees it | Who creates and changes issues |
|---|---|---|
| **Open** (the default, and what projects from earlier versions keep) | Everyone | Everyone |
| **Limited** | Everyone (and can comment) | Members |
| **Private** | Members only; to anyone else the project and its issue keys don't exist | Members |

Members have a role: **Viewer** (sees the issues and comments), **Member** (also creates and changes issues) or **Admin** (also the project's settings, fields, components, versions and members). A role can go to a person or to a group (below); someone who gets several roles has the highest. The project lead is always an admin, and Trackr administrators and built-in app accounts can do everything. Issues are deleted by project admins, or by their reporter while they still work in the project.

The server enforces this everywhere issues show up: issue pages and the v2, v3 and Agile APIs, search and JQL, boards, backlogs and sprints, Insights, dashboard gadgets, labels and the issue picker, attachments, issue links (a link to an issue someone can't see is left out), Docs pages that mention issues, and email notifications. Someone who may only view gets the issue read-only, with a note saying so, and boards and backlogs without dragging, sprint buttons or inline create; Create only offers projects they can work in, and assignee lists only offer people who can work in the project. Admin-made webhooks still see every project.

#### Permissions

**Project settings → Permissions** decides what each role may do in the project, permission by permission: create, edit, move (change status), assign, rank and plan into sprints, link and delete issues (their own, or any); set security levels; manage watchers; create, start and complete sprints; add comments and edit or delete their own or anyone's; attach and delete files; log work and change their own or anyone's work log. Each goes to viewers and up, members and up, or admins only. The defaults are what Trackr always did; project admins, Trackr admins and app accounts always have every permission. The server checks them on every API, Jira's `mypermissions` answers from them, and the screens hide what someone can't do (the status menu, comment box, Attach, sprint buttons, dragging).

A permission can also go to **named people or groups** on top of their role. For example, only the Triage group may delete issues, or one viewer may create them. Click **+ Also give to…** under the permission. A grant adds to the role and never lets in anyone who can't see the project. The API is `PUT /rest/trackr/1.0/project/{key}/permissions` with `{grants: {deleteIssues: ["group:3", "user:7"]}}`; `GET` lists each permission's `grants`.

#### Issue security levels

**Project settings → Security** keeps some issues to fewer people, like a vulnerability for the security team. A project's admins add levels and their members: people, groups, everyone with at least a project role, the issue's reporter or its assignee. An issue in a level is seen only by its members and the project's admins (and Trackr admins); for everyone else it doesn't exist: search and JQL, boards and backlogs, sprint reports, pickers and labels, links, Docs, Insights, dashboards, email and the v2, v3 and Agile APIs. Sub-tasks follow their parent's level. Sprint totals (on boards, backlogs, velocity and sprint reports) leave out the points of issues someone can't see. People pick a level in Create, or with the lock next to Watch on the issue, and only among levels they're in; one level can be the default for new issues. JQL: `level = "Security team"`, `level IS EMPTY`; Jira's `fields.security` and `GET /rest/api/{2,3}/project/{key}/securitylevel` work as in Jira.

### Workflows

**Project settings → Workflow** sets which statuses issues use and how they move between them. Statuses are the board's columns, in the order you give them, and new issues start in the first; add one by name (a status other projects already use, or a new one with its category: to do, in progress or done). Transitions are a grid: tick where an issue may go (columns) from where it is (rows), or from **Any status**; **Any status to any other** and **Step by step** fill it in for you. If you drop a status that still holds issues, Trackr asks where to move them and records the move in their history.

The tabs above choose whose workflow you edit: the **project's**, or an issue type's. A type without its own follows the project's; saving one gives it its own (bugs through triage and QA, stories straight to done), and **Use the project's workflow** gives it back. A board shows the statuses of every workflow in the project, and each card can only go where its type's workflow lets it.

Each transition has a name for the status menu ("Start work") and **Rules**:

- **Who may use it**: the issue's assignee, its reporter, people with at least a project role, or members of groups (any one is enough), and **only once all its sub-tasks are done**. Transitions someone can't use aren't offered to them.
- **What it needs**: fields that must have a value afterwards (Resolution, Fix versions, a project field…) and a comment; and other fields to ask for. A short form opens for them when someone makes the move, from the issue's status menu or by dropping a card on a board.
- **Afterwards**: assign the issue to the person who moved it, to its reporter, or to nobody.

The workflow and its rules are enforced everywhere an issue changes status: the issue view, boards, and the v2 and v3 issue and transitions APIs (which describe each transition's form, `hasScreen` and `fields`, as Jira does). Imports aren't held back by conditions. Projects that never change their workflow keep the default: every shared status, and any status to any other. Statuses made in one project's workflow don't become columns in other projects.

### Automation

**Project settings → Automation** (project admins) holds rules that do routine work. A rule has:

- **When**: an issue is created, changes status (optionally from or to a status), a field changes, someone comments, or **on a schedule** (every hour, every day at an hour, or every week on a day), narrowed to issue types if you like.
- **If** (optional): JQL the issue must match. A scheduled rule runs on every issue of the project its JQL finds, such as `updated < -30d AND status != Done`.
- **Then**: move the issue to a status, assign it (to its reporter, whoever triggered the rule, someone, or nobody), set its priority, add or remove a label, set its due date some days ahead, add a comment, move its sub-tasks, move its parent once all its sub-tasks are done, or send an email (to the assignee, reporter, watchers or an address). Comments and emails can use `{{issue.key}}`, `{{issue.summary}}`, `{{issue.status}}`, `{{issue.type}}`, `{{issue.assignee}}`, `{{issue.reporter}}`, `{{issue.url}}` and `{{actor}}`.

Rules act as the built-in **Automation** account, so their changes show in history and notifications like anyone's, and workflow validators still apply. A failing action undoes its whole run. What a rule changes never starts another rule, so rules can't loop. Each rule has an on/off switch, **Run now** (on an issue, or for a scheduled rule on what its JQL finds) and a **run log** of what it did, didn't match or failed at.

### Project sidebar

Each project's left bar has everything about it, so getting back to the active sprint is one click from anywhere in the project:

- **Planning**: Summary (status, priority, types and workload at a glance, plus recent activity), Timeline, Backlog (Scrum), Active sprint or Kanban board, Calendar (issues by due date), List, Reports, Releases and Components.
- **Tools**: Insights, Filters and Dashboards of the project, its Docs space, and its own Whiteboards (a co-bord project) and Tests (a SparkyTC project). A project admin links these the first time they're opened, to a new project made for it or one that exists, or later in **Project settings → Features**. A project's Tests can copy in a project from a SparkyTC server used before (Test Cases → **Import** → *From another SparkyTC*), results history included. Everyone who can see the project reads its Tests and runs tests; creating, editing and deleting test cases takes **Create, edit and delete test cases** in **Project settings → Permissions** (members by default), and Tests has no users of its own to manage. Linked whiteboards are connected to the project's issues, its Docs space and its Tests by themselves (as the person using the board, with their permissions), so a board can create issues, show the project's board as a live Kanban, publish a page to Docs and generate test cases from a flow; **Project settings → Features** shows the connection and can connect again.
- **Shortcuts**: links a project admin adds for everyone (a repository, a runbook page).
- **Starred**, at the top: the projects, filters, dashboards and Docs pages you starred (the star next to a project's name in its sidebar, a dashboard's or filter's title, or a page), the same in every project, in the order you give them in **Customize sidebar**.
- **Filters** opens into your starred filters, the project's default filters (My open issues, Reported by me, All issues, Open issues, Done issues, Created, Resolved and Updated recently) and **View all filters**.

Each group folds up with its heading (click **Shortcuts** to hide them), and stays folded for you. **Customize sidebar** at its foot lets each person reorder items and hide the ones they don't use, for themselves; **Reset mine** puts them back. Project admins also turn items **On** or **Off** for everyone in the project. Filters, dashboards, whiteboards and tests across all projects stay under **Projects → Across projects** in the top bar.

### Timeline

**Timeline** in a project's sidebar shows its epics and their issues as bars along their start and due dates.

- An epic without dates of its own takes its issues' span, drawn faded. Scheduled issues outside any epic have their own section.
- **Changing dates:** drag a bar to move it, or drag either end to change one date. Click an empty row to schedule that issue. With a bar focused, arrow keys move it a day and Shift+arrow changes its end. Each change is an ordinary issue edit, with the same permissions, history and notifications.
- **Dependencies:** "blocks" links are drawn as lines. A line turns red when the blocking issue ends after the work it blocks starts, and the toolbar counts these problems.
- **Navigation:** zoom by weeks, months or quarters, jump to today, search, hide done work, and fold epics.
- **Also shown:** sprints (in Scrum projects) and a today line.
- **Creating work:** add epics, and issues in them, right from the timeline.

The API is `GET /rest/trackr/1.0/project/{key}/timeline`.

### Bulk changes

In the issue list (**Search**, or a project's **Issues**), tick issues, or tick the header to take the whole page. **Select all N matching** takes every result, up to 1,000. Then click **Change N issues** and choose:

- **Edit fields:** assignee, priority, add or remove labels, sprint, add a fix version, due date.
- **Change status:** each issue follows its own workflow and rules.
- **Move to another project:** each issue gets a new key, and the old key keeps working. It gets a status of the new project's workflow. Its sprint, components, versions, security level and project fields stay behind. Sub-tasks move with their issue.
- **Watch** or **stop watching**.
- **Delete**, with sub-tasks.

You can add a comment to every issue changed, and turn off notification emails.

Each issue is checked and changed on its own, with the same permissions and workflow rules as a single change. One you may not change doesn't stop the rest: the result lists every issue left unchanged and why. The audit log records each bulk change.

The API is `POST /rest/trackr/1.0/bulk` with `{issues, action, fields | status | project, comment, notify}`. `POST /rest/trackr/1.0/bulk/options` tells what's available for a set of issues.

### Flow reports

A project's **Reports** page has two flow reports, for a period you choose above both (2 weeks to 6 months):

- **Cumulative flow:** how many issues were in To Do, In Progress and Done at the end of each day, stacked. A widening In Progress band shows work piling up. Hover a day for its numbers, or switch to the table.
- **Control chart:** one dot per issue resolved in the period, showing its **cycle time** (first start of work to resolved) or **lead time** (created to resolved). It also has a rolling average, the median and the 85th percentile, and the count, average, median and "85% within" figures. Hover a dot for the issue.

Both are rebuilt from each issue's status history and leave out epics. Only issues you may see count.

These sit alongside the sprint report with burndown, velocity and workload.

The APIs are `GET /rest/trackr/1.0/project/{key}/reports/cumulative-flow?days=` and `/reports/control-chart?days=`.

### Search

Press **Ctrl+K** (⌘K on a Mac) anywhere, or click the search field in the top bar. Results appear as you type: issues (with the matching text highlighted), Docs pages and blog posts, test cases, Stock devices, projects, spaces, saved filters and people. You only see what you may open.

<img src="docs/assets/search-light.jpg" alt="The search palette: issues with the matching word highlighted, and a Docs page" width="70%">

- Arrow keys move through the results and Enter opens one.
- An issue key such as `WEB-12` goes straight to that issue.
- The footer links to every matching issue (as a JQL search) and to Docs search.

Issues are indexed with SQLite full-text search (FTS5) over summary, description and labels, so any prefix of a word matches. The index stays up to date on its own. The API is `GET /rest/trackr/1.0/search?q=…&limit=…`. Test cases come from Tests through `GET /api/v1/workspace/search` and devices from Stock; each source gets two seconds and is skipped if it doesn't answer.

### Notification settings and the daily digest

**Project settings → Notifications** sets, for each kind of change, who gets an email. The kinds are: issue created, assigned, status changed, comment added, file attached, and other changes. Recipients can be:

- the assignee, the reporter or the watchers;
- the project lead, the project's admins, or everyone in the project;
- named groups or people.

A project starts with assignee, reporter and watchers for everything, which is what Trackr always did. Some rules always apply:

- People @mentioned in a comment always hear about it.
- Whoever made the change doesn't get an email.
- Neither does anyone who can't see the issue, or who turned emails off.

In their profile, each person chooses **as things happen**, **one email a day** or **no emails**. The daily digest gathers everything since the last one, grouped by issue. It goes out at `TRACKR_DIGEST_HOUR` (default 8) in the server's time zone, and leaves out issues the person can no longer see.

The API is `GET|PUT /rest/trackr/1.0/project/{key}/notifications` (`{events: {commented: ["assignee", "group:3", "user:7"]}}`, or `{reset: true}`).

### Issues by email

In ⚙ → **System settings → Incoming email**, give Trackr an address (say `trackr@example.com`). Mail to `trackr+KEY@example.com` becomes an issue in project KEY: the subject is the summary, the text the description and attachments its files. Notifications then carry that address as Reply-To, and a reply becomes a comment on the issue its subject names, without the quoted text. Other addresses your provider delivers to the same mailbox (`support@…`) can go to a project as a chosen issue type, and plain mail to a default project.

Mail reaches Trackr either way:

- **A mailbox Trackr reads**: an IMAP address such as `imaps://trackr%40example.com:app-password@imap.gmail.com:993/INBOX`. Trackr reads unread mail every minute and marks it read; **Check now** reads it at once.
- **A webhook**: **Make a webhook address** gives a URL with a secret token for a mail service to post each raw message to (Mailgun, SendGrid inbound parse with raw MIME, Postmark, a Cloudflare Email Worker).

Senders are matched to Trackr accounts by address and need the same rights as on the web (working in the project, or commenting, and its required fields). Mail from addresses without an account is turned away, without an answer, unless **People without an account → File it** is chosen. Then the **Email** account files it, with the sender at the top, and later mail from that address can comment on those issues. Mail the receiving server found forged (its `Authentication-Results` show DMARC failing, or SPF and DKIM both failing) is turned away, and so are automatic replies, bounces and Trackr's own mail. Each message is handled once. **Recent mail** shows what became of each.

The settings can also come from `TRACKR_INBOUND_ADDRESS`, `TRACKR_IMAP_URL`, `TRACKR_INBOUND_TOKEN`, `TRACKR_INBOUND_PROJECT` and `TRACKR_INBOUND_UNKNOWN` (`reject` or `accept`).

### Docs space access

Docs spaces work the same way, in **Space settings → Access** (and when creating a space):

| Access | Who sees it | Who writes pages |
|---|---|---|
| **Open** (the default, and what spaces from earlier versions keep) | Everyone | Everyone |
| **Limited** | Everyone (and can comment) | Members |
| **Private** | Members only; to anyone else the space, its pages and its search results don't exist | Members |

Roles are **Viewer** (reads and comments), **Editor** (also writes, moves, copies and deletes pages, links issues) and **Admin** (also the space's settings and who has access), for people or groups. A space linked to a project also lets in that project's own members: its lead and admins as admins, members as editors, viewers as viewers (everyone an open project admits doesn't count). The space's creator and Trackr administrators are always admins; guests get nothing by default. Page restrictions still narrow things further inside a space. The server enforces this on the Docs API, the Confluence API (`/wiki/rest/api` and `/wiki/api/v2`), search, live co-editing, notifications and exports. Viewers see the space without **Create**, **Edit**, **Trash** or **Link an issue**, and a "Read and comment" note under its name.

### Audit log

**System settings → Audit log** records who changed what, and when, from which address:

- sign-ins (password and single sign-on), failed and blocked attempts, and sign-outs;
- people, user types, groups, Google group sync, invitations and SCIM provisioning;
- projects: created, changed or deleted, plus access, members, permissions, workflows, fields and screens, security levels and automation rules;
- Docs space access and page restrictions;
- server, sign-in and incoming-email settings;
- API, SCIM and feed tokens, and webhooks;
- imports and deleted issues (with their summary).

Only successful changes are logged; reads are not. Secret values (passwords, tokens, keys, mail server addresses) are never written down, only which setting changed.

You can filter by category, text and dates, open a line to see its details, and download CSV. Each project's admins see that project's lines in **Project settings → Audit log**. Lines are kept for `TRACKR_AUDIT_DAYS` days (default 400). The API is `GET /rest/trackr/1.0/audit?category=&q=&actor=&from=&to=&project=&before=&limit=&format=csv`.

### Single sign-on (Google)

In ⚙ → **System settings → Sign-in**, turn on **Continue with Google**:

1. In Google Cloud Console, set up the OAuth consent screen (for one company: *Internal*), then create an **OAuth client ID** of type *Web application*, with the **redirect address** shown on Trackr's Sign-in page (`https://<your Trackr>/auth/callback/google`) as an authorized redirect URI.
2. Paste the client ID and secret into Trackr, and name your **Google Workspace domain(s)**: only accounts of those domains may sign in (Trackr checks Google's `hd` claim, not just the email).
3. Press **Test sign-in**: you sign in with Google and Trackr shows what came back and who it would be, without signing anyone in. Then tick **Show “Continue with Google”** and save.

Trackr links people the first time they sign in, by their verified email address, so existing people keep their work; or, with **Create a Trackr account…** on, it makes an account (with the user type you choose) for anyone from an allowed domain. **Passwords** can stay on for everyone, or be kept for administrators only (sign-up is then off); Trackr won't let that setting, or turning Google off, lock everyone out, and API tokens keep working for scripts. **People** shows how each person signs in, and **Recent sign-ins** on the Sign-in page lists who signed in, was refused and why.

The same page takes **any other OpenID Connect provider** (Microsoft Entra ID, Okta, Keycloak…) with its issuer address, client ID and secret. Trackr's address (System settings → Server, or `APP_URL`) must start with `https://`. The client secret is stored encrypted, with a key in `secret.key` next to the database (or from `TRACKR_SECRET_KEY`): back it up along with the database.

**In the apps.** Google doesn't allow signing in inside an app's own window, so the iOS, Android, macOS and Windows apps sign in in the system browser and come back to the app through its `trackr://signed-in` link. The app keeps a secret that the one-time code only works with, so another app that catches the link gets nothing. This needs app builds from this version (older builds keep password sign-in).

**Google groups.** On the same page, Trackr can keep chosen **Google Workspace groups** in step with its [groups and teams](#groups-organizations-teams-and-groups): their names and members (including members of groups inside them). Give such a group a role in a project and access follows Google: someone added to the Google group gets in at the next sync, someone removed loses access. A Workspace super-admin creates a service account with a JSON key (Admin SDK API enabled) and allows its client ID the scope `https://www.googleapis.com/auth/admin.directory.group.readonly` under *Domain-wide delegation*; then add the key and an administrator for Trackr to act as, choose the groups (as new teams or groups, or linked to existing ones), and sync now or daily. Synced groups are read-only in Trackr. People not in Trackr are listed, or get accounts when Google sign-in creates accounts for their domain. Needs outbound access to `oauth2.googleapis.com` and `admin.googleapis.com`.

**Provisioning (SCIM 2.0).** Okta, Microsoft Entra ID, OneLogin and other identity providers can create Trackr accounts when people join, update them, deactivate them when they leave (their work stays; they're signed out at once), and push groups, at `https://<your Trackr>/scim/v2` with a token made on the Sign-in page (shown once, stored hashed, revocable). People already in Trackr with the same email are taken over rather than duplicated; Trackr won't let provisioning deactivate its last administrator.

**Sign-ins** can expire after 1 to 90 days (Sign-in page, or `TRACKR_SESSION_DAYS`), on the web and in the apps; API tokens don't expire. After 10 wrong passwords for an account within 15 minutes, Trackr makes it wait (also for scripts using a password; API tokens still work).

Bitrix24 sign-in and its department sync are still to do: see [docs/SSO-PLAN.md](docs/SSO-PLAN.md).

### Apps: web, Android, iOS, macOS, Windows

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

### Connecting other tools

**SparkyTC, co-bord, ProDash and other Jira Cloud clients:** use Trackr exactly as if it were Jira Cloud:

- **Jira URL:** Trackr's address, e.g. `https://trackr.example.com`, with no `/rest` suffix.
- **Email:** your Trackr email.
- **API token:** create one under avatar → Profile → **API tokens**. Tokens start with `trk_`.

Trackr serves the Jira Cloud endpoints those tools call. For SparkyTC: `issue` (ADF description, reporter), `user/search`, `user/assignable/search`, `mypermissions`, transitions, assignee, comments, `remotelink`, `project/search`, `createmeta` and `search/jql`. co-bord also uses the Agile boards, sprints and board configuration endpoints, and ProDash uses `search/jql` with changelogs, labels and components. Issue links in those tools point to `/browse/KEY` as they would in Jira.

Inside Whiteboards, co-bord's project settings offer **Use this Trackr**, which connects co-bord's Jira features to this server in one click.

**Webhooks** (Settings ⚙ → Webhooks): choose events (`issue_created`, `issue_updated`, `issue_deleted`, `comment_*`, `attachment_*`, `sprint_created/started/closed`) and optionally a JQL filter. Trackr POSTs JSON in a Jira-like shape (`webhookEvent`, `user`, `issue`, `changelog`, `comment`, `sprint`). Each request is signed, so the receiver can verify it came from Trackr:

```js
const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex');
if (req.headers['x-trackr-signature'] !== expected) return res.status(401).end();
```

**API tokens** (avatar → Profile → API tokens): create a token and use it as the password in HTTP Basic auth. Tokens can be revoked at any time and record when they were last used.

### Using the API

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

Main endpoints: `GET/POST /rest/api/2/issue`, `GET/PUT/DELETE /issue/{key}`, `/issue/{key}/transitions`, `/issue/{key}/comment`, `/issue/{key}/changelog`, `/issue/{key}/watchers`, `GET/POST /search`, `/project`, `/user/search`, `/filter` (also `/filter/favourite`, `/filter/my`, `/filter/search`, `PUT /filter/{id}`, `PUT|DELETE /filter/{id}/favourite`, `/filter/{id}/permission`), `/status`, `/priority`, `/issuetype`; `GET /rest/agile/1.0/board/{projectKey}/backlog|issue|sprint|epic|velocity`, `POST /sprint`, `POST /sprint/{id}` (start/complete), `POST /sprint/{id}/issue`, `POST /backlog/issue`, `PUT /issue/rank`. Project access: `GET|PUT /rest/trackr/1.0/project/{key}/access`, `PUT|DELETE /rest/trackr/1.0/project/{key}/access/members/{accountId}` and `/access/groups/{groupId}` (`{"role": "viewer|member|admin"}`). Groups: `GET|POST /rest/trackr/1.0/groups`, `GET|PUT|DELETE /groups/{id}`, `PUT|DELETE /groups/{id}/members/{accountId}`.

## Architecture Overview

```
trackr/
├── server/                 Node.js + Express 5 + SQLite (node:sqlite)
│   ├── src/db.js           schema, migrations, transactions
│   ├── src/auth.js         scrypt passwords, session tokens, Basic auth for scripts
│   ├── src/issues.js       issue service: validation, hierarchy rules, changelog
│   ├── src/workflows.js    per-project statuses and transitions, enforced on every status change
│   ├── src/securityLevels.js  issue security levels (the checks themselves are in permissions.js)
│   ├── src/inboundEmail.js issues and comments from email: IMAP mailbox or webhook
│   ├── src/jql.js          JQL tokenizer → parser → SQL compiler
│   ├── src/notify.js       email + webhook outbox, delivery worker with retries
│   ├── src/reports.js      sprint report & burndown rebuilt from the changelog
│   ├── src/routes/attachments.js, dashboards.js (+ gadget data), integrations.js (webhooks, tokens)
│   ├── src/routes/api.js   /rest/api/2: issues, projects, users, search, filters, comments
│   ├── src/routes/agile.js /rest/agile/1.0: boards, sprints, backlog, ranking, velocity
│   ├── src/routes/v3.js    /rest/api/3 (Jira Cloud shape), with adf.js and jira3.js
│   ├── src/docs.js         Docs: spaces, pages, drafts, versions, comments, files, restrictions, search (SQLite FTS5)
│   ├── src/docsHtml.js     Docs: page HTML sanitizing, Confluence storage format in and out; docsTemplates.js
│   ├── src/routes/docs.js, wiki.js  /rest/docs/1.0 (the web app) and the Confluence-compatible /wiki API
│   ├── src/insights/       ProDash's metrics, forecast, stuck and bug report, on an in-process Jira client
│   ├── src/builtinCobord.js Whiteboards: starts co-bord in this process (embedded database in /data/cobord)
│   ├── src/cobord.js       Whiteboards: sign-in tickets, /cobord client, proxy for /api and /collab, board import
│   ├── src/docsCollab.js   Docs live co-editing: Yjs documents over WebSocket (Hocuspocus), saved per page
│   ├── src/builtinSparky.js Tests: runs SparkyTC's PostgreSQL, backend and web client as child processes
│   ├── src/userTypes.js    User types: the parts of Trackr each kind of person has, and the server's checks
│   ├── src/sparky.js, sparkyImport.js  Tests: sign-in tickets, /sparkytc proxy, copying a SparkyTC server's data
│   ├── src/builtinStock.js, stock.js   Stock: SparkStock's backend and web client next to SparkyTC, /sparkstock proxy, sign-in
│   ├── src/invitations.js  Inviting members and guests by email
│   ├── src/permissions.js  project access, roles, permission schemes and grants, checked on every API
│   ├── src/automation.js   automation rules: triggers, JQL conditions, actions, run log, schedules
│   ├── src/timeline.js, bulk.js, flowReports.js  the timeline, bulk changes, cumulative flow and control chart
│   ├── src/search.js       Ctrl+K search: issue full-text index (SQLite FTS5), Docs, Tests, Stock, people
│   ├── src/notificationScheme.js  who gets which email, per project (the digest is in notify.js)
│   ├── src/audit.js        the audit log: one middleware that records admin changes and sign-ins
│   ├── src/projectSidebar.js  the project sidebar: items, per-person order, project On/Off, shortcuts, linked tools
│   └── test/               node:test suite (Trackr, Jira v3 clients, ProDash)
├── client/                 React 18 + React Router + Vite, co-bord look (IBM Plex Sans, lucide icons)
│   └── src/
│       ├── pages/          Your work, Projects, Board, Backlog, Issues/Search, Reports, Dashboards,
│       │                   Whiteboards, Insights, People, Filters; ProjectPages (Summary, Calendar, project tools)
│       ├── docs/           Docs UI: TipTap editor and its blocks, space tree, page view, history, search
│       ├── insights/       ProDash's dashboard UI
│       ├── components/     Layout (header), ProjectSidebar, IssueDetail, CreateIssueModal, UI kit
│       ├── i18n.js         tr(): every text in the web app, in the person's language
│       └── locales/es.js   the Spanish dictionary (English text → Spanish); scripts/i18n-check.mjs lists what's missing
├── cobord/                 co-bord (server: Fastify + Yjs on Postgres or embedded PGlite; client built for /cobord/)
├── sparkytc/               SparkyTC (service: Spring Boot + Kotlin on PostgreSQL; client: React Router, built for /sparkytc/)
├── sparkstock/             SparkStock (service: Spring Boot + Kotlin, its database in SparkyTC's PostgreSQL; client: Remix, built for /sparkstock/)
└── apps/
    ├── shared/connect.html "Connect to your team's Trackr" page used by every app
    ├── mobile/             Capacitor: android/ and ios/ projects
    └── desktop/            Electron: macOS and Windows
```

## Deploying Trackr to production

Trackr is one container with one data volume. Pick the way that suits you: Docker on any server (with HTTPS from Caddy when it has a domain), or a Mac with no terminal. Then move your data in from Jira, co-bord and SparkyTC.

### Quick start (Docker)

```bash
cp .env.example .env    # optional: the port, APP_URL, and settings you want to lock
```

```bash
docker compose up -d --build
```

Open http://localhost:8080 (or your `APP_URL`). The **setup screen** walks you through:

- the admin account
- the site name, public address, time zone and whether people can sign up
- email (with a test email)
- a first project

Everything except the admin account can be changed later in ⚙ → **Server settings**.

From another computer, the setup screen asks for the **setup code** printed in the server's log. This keeps someone else on the network from taking over a new server:

```bash
docker compose logs trackr | grep "Setup code"
```

A browser on the server itself doesn't need it (a request that names no page, like `curl` without headers, always does). `TRACKR_SETUP_CODE` sets your own code instead.

It's one container with one volume, `trackr-data` (`/data`): `trackr.db`, `attachments/`, Insights' `views.json`, `cobord/` for Whiteboards (its database and board files), `sparkytc/` for Tests and Stock (their PostgreSQL databases, images and videos included) and `secret.key` (encrypts saved sign-in secrets). Back up that volume, ideally with Trackr stopped for a moment: `scripts/backup.sh` on a server, `mac/Back Up Trackr` on a Mac.

### On a server with a domain (HTTPS)

On any Linux server with Docker, with your domain's DNS pointing at it and ports 80 and 443 open:

```bash
git clone https://github.com/cesared19/trackr.git && cd trackr
```

```bash
cp .env.example .env
```

In `.env`, set `DOMAIN=trackr.yourcompany.com` and `TRACKR_BIND=127.0.0.1`, then start it with the `https` profile:

```bash
docker compose --profile https up -d --build
```

Caddy gets and renews the HTTPS certificate on its own and passes requests to Trackr, whose public address becomes `https://<DOMAIN>`. Port 8080 then stays private to the server. Open `https://<DOMAIN>`, enter the setup code from `docker compose logs trackr | grep "Setup code"`, and continue in the setup screen; Google sign-in, Google groups and SCIM are then set up in ⚙ → **Sign-in**.

Back up every night with cron (`crontab -e`), keeping the last 14:

```
15 3 * * * cd /path/to/trackr && scripts/backup.sh >> backups/backup.log 2>&1
```

Update with `git pull && docker compose --profile https up -d --build`. Behind a reverse proxy of your own instead (nginx, Traefik…), leave out the `https` profile, set `APP_URL=https://…`, and have the proxy pass `X-Forwarded-For` and WebSocket upgrades to port 8080.

### Run it on a Mac (Mac mini) with no terminal

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Apple Silicon or Intel, to match the Mac) and open it once.
2. Get this repository onto the Mac: GitHub Desktop, or `git clone`, or **Code → Download ZIP** on GitHub.
3. In Finder, open the `mac` folder and double-click **Start Trackr**.
   If macOS says it's from an unidentified developer (it does this for downloaded ZIPs), right-click it, choose **Open**, then **Open** again.

The first time, it creates this server's secrets in `.env`, builds and starts everything (several minutes the first time), and opens the setup screen in your browser with the setup code already filled in. Teammates on the same network use `http://<this-mac's-name>.local:8080`. The Terminal window shows the exact address.

To keep it running:

- In Docker Desktop's Settings → General, turn on **Start Docker Desktop when you sign in**. Trackr starts with it.
- In macOS System Settings → Energy, turn on **Prevent automatic sleeping when the display is off**.

The `mac` folder also has:

- **Stop Trackr**: stops it. Your data is kept.
- **Back Up Trackr**: saves all data (issues, attachments, whiteboards) to a folder on your Desktop. Trackr pauses for a few seconds while it copies.

- **Update Trackr**: downloads the latest version from GitHub and restarts Trackr with it. Your data is kept.

#### Updating

Double-click **mac/Update Trackr**, or in Terminal, in the Trackr folder:

```bash
./mac/Update\ Trackr.command
```

This works on a folder that came from a ZIP download too: the first run links the folder to GitHub, without touching `.env` or your data. Keep the folder's name and place: Docker names Trackr's data after the folder, so a renamed or second copy starts empty. Don't download a new ZIP to update.

The repository is private, so the first update asks for GitHub sign-in in Terminal:

- **Username**: your GitHub user name.
- **Password**: a token, not your GitHub password. Make one at github.com → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token: under Repository access choose **Only select repositories** → `trackr`, under Permissions → Repository permissions set **Contents** to **Read-only**, and copy the token. Nothing shows while you paste it; press Return.

The Mac's Keychain remembers it, so later updates don't ask again.

### Security notes

- **The container** runs Trackr as an unprivileged user, not root (data from earlier versions is handed over on the first start). Tests' PostgreSQL and Whiteboards' database listen only inside the container.
- **A new server** can only be set up with the setup code, except from a browser on the server itself.
- **Passwords** are stored with scrypt. **Sessions** and API tokens are stored only as SHA-256 hashes, so a copy of the database can't be used to sign in. Sign-ins can expire (⚙ → Sign-in), and repeated wrong passwords are slowed down.
- **Saved secrets** (sign-in client secrets, Google's service account key) are encrypted with `secret.key` or `TRACKR_SECRET_KEY`. Keep backups somewhere safe: they contain that key.
- **Every response** carries `X-Content-Type-Options`, `X-Frame-Options` and a `frame-ancestors` policy, so other sites can't frame Trackr; over HTTPS it also carries HSTS. Uploaded files are served sandboxed, and only images, PDFs and plain text open in the browser; everything else downloads. Docs pages are sanitized on the server.
- **Permissions** are enforced by the server on every API (projects, issues, search, boards, Docs, Insights), not just hidden in the interface.
- **Admins only:** webhooks, imports and the Google and SCIM connections can reach any address the server can. Only administrators can configure them.

### Walkthrough videos

Short narrated videos of the migration steps. Decisions that depend on your projects are in the written sections below.

| Video | Written guide |
|---|---|
| [1. Admin set-up](docs/videos/1-admin-setup.mp4) | [Quick start](#quick-start-docker), [Inviting people and guests](#inviting-people-and-guests), [User types](#user-types) |
| [2. Migrating Jira contents](docs/videos/2-migrate-jira.mp4) | [Moving from Jira](#moving-from-jira) |
| [3. Migrating a SparkyTC database](docs/videos/3-migrate-sparkytc.mp4) | [Moving from a SparkyTC server](#moving-from-a-sparkytc-server) |
| [4. Migrating a co-bord base](docs/videos/4-migrate-cobord.mp4) | [Moving boards from co-bord](#moving-boards-from-co-bord) |

Captions (`.srt`) are next to each video in [`docs/videos`](docs/videos/).

### Moving from Jira

Video: [Migrating Jira contents](docs/videos/2-migrate-jira.mp4).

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

### Moving boards from co-bord

Video: [Migrating a co-bord base](docs/videos/4-migrate-cobord.mp4).

Whiteboards are co-bord, running inside Trackr's own server with its database embedded (PGlite, Postgres compiled to WebAssembly). To bring boards over from a co-bord you already run, go to ⚙ → **System settings → Import from co-bord**, enter its address and an admin's username and password, and click **Copy boards**. The copy includes:

- every project, and every board with everything on it (boards keep their ids, so old links still work);
- the files boards use, and comments;
- members who have a Trackr account, matched by username or name, with their role. You own every copy.

Nothing changes on the other server (a saved version is made to read each board, then removed). Copying again later only adds boards that are new. Project templates, dailies, rules and version history stay behind.

**Servers set up before Whiteboards were built in** ran co-bord as two extra containers (`cobord` and `db`). Their data is kept. `mac/Start Trackr` starts them again until their boards are copied, and the import page then shows **Copy them now** (one click, everyone keeps their access). Without the Mac launcher, run `docker compose --profile previous-whiteboards up -d`, copy the boards, then `docker compose --profile previous-whiteboards stop`. Once you're happy with the copies, `docker compose --profile previous-whiteboards down` and `docker volume rm trackr_db-data trackr_cobord-data` free the space.

### Moving from a SparkyTC server

Video: [Migrating a SparkyTC database](docs/videos/3-migrate-sparkytc.mp4).

Tests is SparkyTC, run by Trackr inside its own container: its backend (Java), its web client and a PostgreSQL 16 of its own, all started and stopped with Trackr. To bring over the data of a SparkyTC server you already run, go to ⚙ → **System settings → Import from SparkyTC** and either:

- **Copy from a SparkyTC database**: enter the values from that server's `.env` (`DATABASE_URL` is `jdbc:postgresql://host:port/database`, plus `DATABASE_USERNAME` and `DATABASE_PASSWORD`). If it runs in Docker on the same computer as Trackr, the host is `host.docker.internal`. Its PostgreSQL must accept connections from Trackr's server.
- **Upload a backup**: one of the `.dump` files in its `backups/` folder. `docker compose run --rm database-backup now` on that server makes a fresh one.

Everything is copied: projects, test cases, plans, runs, results, builds, and their images and videos. The copy **replaces** what Tests has; the data it replaces is kept aside in the same database server until the next copy, and if anything fails the previous data comes back by itself. Data from an older SparkyTC version is upgraded on the way in. Nothing changes on the old server.

People sign in to Tests with their Trackr account. Someone whose Trackr email starts with their SparkyTC username (`ana` and `ana@example.com`) becomes that SparkyTC user the first time they open Tests, and keeps their history and role; the import page lists which usernames will match. Trackr admins are SparkyTC admins; others start as testers.

Bug links copied from the old server keep their issue keys and now open in this Trackr, so they work if those issues were moved here too (System settings → Import from Jira keeps keys).

### Configuration

The site name, public address, sign-up, email and time zone are set in the web UI (setup screen, then ⚙ → Server settings). The variables below override them; a setting fixed by a variable shows a lock in the UI.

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
| `TRACKR_DATA_DIR` | the database's folder | Where Insights keeps its saved views (`views.json`) and the key that encrypts saved secrets (`secret.key`) |
| `TRACKR_SECRET_KEY` | the `secret.key` file | Key for encrypting saved secrets such as a sign-in provider's client secret |
| `TRACKR_PASSWORD_SIGNIN` | `everyone` | `admins`: password sign-in for administrators only (everyone else uses single sign-on) |
| `TRACKR_SESSION_DAYS` | `0` | Sign people out after this many days (`0`: until they sign out) |
| `TRACKR_APP_SCHEME` | `trackr` | The link scheme the apps register for single sign-on (only for apps built with another one) |
| `ENCRYPTION_KEY` | made in `/data/cobord` | Whiteboards: encrypts the Jira, Confluence and SparkyTC tokens saved on boards |
| `ANTHROPIC_API_KEY` | none | Whiteboards: Claude-written retrospective summaries (Claude Opus 5.6; the Anthropic organization needs 30-day data retention, not zero data retention) |
| `MAX_UPLOAD_MB` | `500` | Whiteboards: upload size limit per file |
| `TRACKR_COBORD` | on | `off` turns Whiteboards off |
| `COBORD_URL`, `COBORD_SSO_SECRET` | none | Use a separate co-bord server instead of the built-in one (its `TRACKR_SSO_SECRET` must equal `COBORD_SSO_SECRET`) |
| `TIMEZONE` | `America/Mexico_City` | Time zone of the Insights bug report |
| `TRACKR_SPARKYTC` | on | `off` turns Tests (SparkyTC) off |
| `SPARKYTC_DATA_DIR` | `<data dir>/sparkytc` | Where Tests (and Stock) keep their database and keys |
| `TRACKR_SPARKSTOCK` | on | `off` turns Stock (SparkStock) off |
| `SPARKSTOCK_JAVA_OPTS` | `-Xmx256m` | Memory for Stock's backend |
| `SPARKYTC_JAVA_OPTS` | `-Xms64m -Xmx512m -XX:+UseSerialGC -XX:TieredStopAtLevel=1` | Java options of Tests' backend (raise `-Xmx` for very large projects) |
| `SPARKYTC_IMPORT_HOSTS` | (any but this machine's own addresses) | Servers people may copy Tests projects from (Test Cases → Import → From another SparkyTC), comma-separated host names. List a server on this machine here to allow it |
| `SPARKYTC_JIRA_BASE_URL`, `SPARKYTC_JIRA_EMAIL`, `SPARKYTC_JIRA_API_TOKEN` | this Trackr | Point Tests' bug creation at a real Jira instead |


Put it behind HTTPS (nginx, Caddy, or a cloud load balancer) before exposing it outside your network.

## Running the development server

Requires Node.js 22.13 or newer. There are no native dependencies; it uses Node's built-in SQLite.

```bash
npm install
npm run seed      # optional demo data: 12 users, 2 projects, sprints, issues
npm run dev       # API on :8080, web UI with hot reload on :5173
npm test          # API + JQL tests (the IMAP test also runs with TRACKR_TEST_IMAP_URL=imap://user:pass@host:port/INBOX)
```

Demo login after seeding: `admin@example.com` / `password123` (every `*@example.com` user has the same password).

Whiteboards need co-bord's server and client built once:

```bash
(cd cobord/server && npm ci && npm run build)
(cd cobord/client && npm ci && COBORD_BASE=/cobord/ npm run build)
```

Tests (SparkyTC) needs Java 21 and PostgreSQL 16 installed (`initdb` and `postgres` in `/usr/lib/postgresql/16/bin`, or set `SPARKYTC_PG_BIN`), and its two parts built once. Without them Trackr runs without Tests:

```bash
(cd sparkytc/service && ./gradlew bootJar -x test)
(cd sparkytc/client && npm ci && SPARKYTC_BASE=/sparkytc/ npm run build)
(cd sparkstock/service && ./gradlew bootJar -x test)                       # Stock (optional; runs with Tests)
(cd sparkstock/client && npm ci && SPARKSTOCK_BASE=/sparkstock/ npm run build)
```

Stock runs only together with Tests: it keeps its data in Tests' PostgreSQL. If either is missing a part, the server's log says so when it starts, for example `Stock (SparkStock) is off: Not built into this server: needs SparkStock's backend…`. In the app, Stock appears in the top bar once it runs, for admins and for user types that include **Stock**.

Production without Docker:

```bash
npm run build && npm start   # serves UI + API on :8080
```

### End-to-end tests

`e2e/` holds the browser suites: every page, issues and fields, workflows, Docs and live co-editing, whiteboards, permissions and groups, user types, invitations, Stock, Google sign-in (web and apps), Google group sync and SCIM. `npm run e2e` builds nothing: build the web app first, and have Playwright with Chromium.

```bash
npm i --no-save playwright && npx playwright install chromium   # once
npm run build
npm run e2e                     # every suite, about 3 minutes
npm run e2e -- perm docs        # some of them; --list names them all, --keep keeps the data folder
```

The runner starts Trackr on a fresh database in a temporary folder (port 8115, or `E2E_PORT`), with stand-ins for Google sign-in (port 8199) and the Google Workspace directory, so nothing reaches Google. It sets the server up through the setup API, adds Ada (admin, `ada@x.io` / `password1`), Bob, Cy and the `SDCB` project with a running sprint, then runs each suite. Screenshots, each suite's output and the server log go to `e2e/out/`. The Stock suite needs Tests and Stock built (above). A suite can also run on its own against a server you started: `E2E_BASE=http://localhost:8080 node e2e/suites/perm.mjs`.

## Not built yet

Compared with full Jira and Confluence, Trackr doesn't have yet:

- **Workflows:** post functions beyond assigning. Automation rules cover most of the rest.
- **Sign-in and hosting:** single sign-on with Bitrix24 (planned, see docs/SSO-PLAN.md), and a database other than SQLite.

The schema and service layer are set up so each of these can be added without restructuring.

## License

Trackr is proprietary: all rights reserved, for internal use only (see [LICENSE](LICENSE)). Tests (SparkyTC) and Insights (ProDash) keep their Apache 2.0 licenses, listed in the same file.

## Contributing and security

How changes are proposed, tested and released is in [CONTRIBUTING.md](CONTRIBUTING.md), and what changed in each version in [CHANGELOG.md](CHANGELOG.md). To report a security problem, see [SECURITY.md](SECURITY.md).
