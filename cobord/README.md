<p align="center">
  <img src="documentation/assets/banner.jpg" alt="co-bord: a team daily with topics and a teammate's cursor on a laptop, and the daily follow-up on a phone in dark mode" width="100%">
</p>

<p align="center">
  <a href="#features-122"><b>Features</b></a> ·
  <a href="#running-it"><b>Running it</b></a> ·
  <a href="#connecting-to-sparkytc-on-the-same-server">SparkyTC</a> ·
  <a href="#keyboard-shortcuts">Keyboard shortcuts</a> ·
  <a href="https://github.com/cesared19/co-bord/releases/latest"><b>Latest release</b></a>
</p>

**Boards your whole team works on, live.** co-bord is a collaborative canvas for flowcharts, dailies, retrospectives and design documents, with everyone's cursor and changes on the same board, test coverage from SparkyTC and Jira right on the cards.

<p align="center">
  <img src="documentation/assets/daily-light.jpg" width="49%" alt="A team daily with yesterday's and today's notes, topics and agreements, the Daily follow-up panel and a teammate's cursor">
  <img src="documentation/assets/flow-dark.jpg" width="49%" alt="A checkout flowchart with a decision, in dark mode">
</p>
<p align="center">
  <img src="documentation/assets/retro-light.jpg" width="49%" alt="A Start, Stop, Continue retrospective with sticky notes">
  <img src="documentation/assets/mindmap-dark.jpg" width="49%" alt="A mind map of release ideas, in dark mode">
</p>

## What you get

- **Live together.** Cursors, selections and changes as they happen; follow a teammate or present to everyone, and comment on anything.
- **Dailies that carry over.** Start today's daily from yesterday's, with topics and agreements followed up outside Jira, owners and due dates.
- **Flows that become tests.** Draw the flow, then generate one SparkyTC test case per path and see each step's latest result on the board.
- **Everything on the canvas.** Notes, shapes, connectors, tables, mind maps, drawing, images, PDFs, videos played together, Jira Kanban boards and Confluence pages.
- **Yours.** Self-hosted with Docker, your own accounts and projects, light and dark mode, and it works on phones and tablets.

## Features (1.2.2)

### Boards

-  **Infinite canvas**: pan with the Hand tool, by holding Space, with the middle button, the trackpad or one finger on touch screens; zoom with Ctrl + wheel, a pinch or the zoom controls. **Fit** (Shift 1) shows everything, Shift 2 the selection.
-  Text that doesn't fit a sticky note or shape gets smaller until it does, keeping whole words on each line (also in PNG and PDF downloads); text boxes grow instead.
-  **Sticky notes, text and shapes**: flowchart shapes (process, rounded, ellipse, decision, start / end, input / output, preparation, document, database, triangle). Click to add one at its default size, or drag to draw it. Double-click the board to write text anywhere.
-  **Connectors**: drag from a shape's **+** handles, or use the Connector tool, from one element to another. They stay attached when elements move, and can be straight, elbow or curved, with arrows, dashes, color, width and a label. Drag a connector's end to attach it somewhere else: it keeps the side it's dropped on (drop it in the middle of a shape to let co-bord pick the side facing the other end). Elbow lines step out of each side before turning and go around the shapes in their way.
-  **Editing**: select with a click, Shift + click or a selection box; move, resize (Shift keeps the proportions; sticky notes always do), change colors, text size, bold and alignment from the toolbar above the selection, bring to front or send to back, duplicate (Ctrl D; a duplicated frame goes beside the original, with its contents), copy and paste (also between boards), delete, and move with the arrow keys.
-  **Alignment guides**: while moving or resizing, elements line up with the edges and centers of the ones around them, and space evenly between neighbors, with guides showing how. **Snap to the grid** (the grid button by the zoom) puts them on a 20-pixel grid instead. Hold Alt to move freely.
-  **Rotate** shapes, sticky notes, text and media with the round handle by the top right corner (Shift for 15° steps; it settles at 0°, 90°, 180° and 270°). Connectors stay attached. **Straighten** in the toolbar sets it back to 0°. Frames don't rotate.
-  **Resize several elements at once** with the handles around the selection: everything scales together, text included (Shift keeps the proportions).
-  **Group** (Ctrl G, or **Group** in the toolbar) several elements to move, copy and resize them together without a frame. A click selects the whole group; double-click goes into it to pick or edit one element (Esc goes back out). Groups can hold groups. **Ungroup** with Ctrl Shift G.
-  **Lock** (Ctrl Shift L, or the lock in the toolbar) what shouldn't move by accident, like a background frame or a template: a locked element can't be moved, resized, edited or deleted, and box selections skip it. A click still selects it, to unlock it; any editor can.
-  **Draw** (P) with the pen or the highlighter, in eight colors and three widths; highlighter strokes are see-through and stay below notes and shapes. Strokes are selected, moved, resized and recolored like any element. The **eraser** (E) removes the strokes you drag over. The **laser** (K) points things out while presenting: everyone sees it, and it fades away in a moment without staying on the board.
-  **Minimap** (the map button by the zoom): the board in small, with the part on screen and teammates' cursors; click or drag on it to move there. It shows the main group of elements; anything far away from it is a dot on the edge that takes you there. It's remembered per person and hidden on phones at first.
-  **Undo and redo** (Ctrl Z, Ctrl Shift Z) undo your own changes only, never a teammate's.
-  **Download** the whole board as a PNG image or a PDF, or a PDF with a page per frame (in reading order, with its title), with images and the first page of PDFs.
-  **Project templates**: save the board (**Templates**, **Project**) or a frame (the template button of a selected frame) as a template of the project, with a picture; everyone in the project adds it from **Templates**. Images, videos and PDFs come along. The person who saved it, or an owner, deletes it.
-  **Import** (**Templates**, **Import**): a CSV becomes sticky notes, one per row (a `text` column, and optional `color`, `frame` or `column`, and `tags`; rows with a frame are grouped in frames), including Miro's CSV export of sticky notes. A **co-bord file** (.zip, from **Download**) brings a board, with its files, to another board or co-bord.
-  **Share with guests** (owners, the share button in the header): read-only links for people without an account, which can expire. Guests see the board live, without comments or the project's integrations; revoking a link closes the boards opened with it. Without HTTPS links travel unencrypted, so share them inside your network.
-  Big boards stay smooth: only what's on screen is drawn.
-  Hovering a tool in the side toolbar (or reaching it with Tab) shows its name and shortcut.
-  **Find** (Ctrl F) text in notes, shapes and text, frame titles, connector labels, file names and comments; Enter goes to the next match.
-  **Follow** someone's view by clicking their avatar in the header (Esc or moving the board stops). **Present** (editors) has everyone follow you, with ← → going through the frames like slides, full screen; others can step out and follow again.

### Images, videos, audio and files

-  **Upload** images (PNG, JPEG, WebP, SVG and animated GIFs), videos (MP4, WebM, Ogg, MOV), audio (MP3, WAV, M4A, AAC, Ogg, FLAC), PDFs and Photoshop or Illustrator files (PSD, AI) from the media button, or **drop** or **paste** them on the board. Several files are laid out side by side; uploads show their progress.
-  **Embed links** from YouTube (including Shorts, YouTube Music and a start time), Google Drive, Vimeo and Spotify (playlists, albums, tracks, episodes and shows), or links to an image, a video, audio or a PDF. Pasting such a link on the board embeds it too; other web links become a link card. When YouTube won't play something outside its site (many YouTube Music songs), the block says so and offers to open it on YouTube or YouTube Music. Spotify's player has no volume control of its own: use your device's volume.
-  **Board audio**: uploaded audio files are players that play **for everyone on the board**, one at a time. Editors play, pause, jump and go to the previous or next track (the board's audio blocks in reading order: top to bottom, then left to right); when a track ends the next one starts. A bar at the top shows what's playing, with its controls and **Mute for me**. If the browser blocks playing, a click joins in at the same point. Viewers listen along.
-  **TikTok, Instagram and Facebook**: paste a link to a TikTok video, an Instagram post or reel, or a Facebook post or video (short links like `vm.tiktok.com` and `fb.watch` too) to embed it. The embed code a site gives to share (TikTok's, YouTube's, Spotify's… `<iframe>`) works too: co-bord takes the address from it. **TikTok videos can be synced** like YouTube and Vimeo; Instagram and Facebook give no way to control their players, so each person plays them on their own. Only public posts can be shown, and some browsers' tracking protection or ad blockers may block them.
-  **Spotify** blocks use Spotify's own player: each person plays them in their own Spotify (Spotify doesn't let other sites control or sync it, nor download its music).
-  **Photoshop and Illustrator files** show a preview and a **Download** button for the original. The preview is the image Photoshop saves with the file ("Maximize compatibility"), or the artboard of Illustrator files saved with PDF content ("Create PDF Compatible File"); the first editor's browser that shows the file makes it, and the server keeps it. Files without one show a card with their name.
-  Every block is resized like any element (keeping its proportions from the corners) and can be connected to shapes.
-  **Videos play inside the board** and **PDFs page inside their block**: click a block to select it, then use its player or page buttons; drag it by its title bar. Playback and the PDF page are per person. The title bar opens the original in a new tab.
-  Google Drive files play for people who can open them in Google Drive. Uploaded files are visible only to the project's members.
-  Light, dark or system theme.

### Tables and mind maps

From **Table or mind map** in the toolbar:

-  **Tables**: a grid of text with a header row. Select the table and click a cell to pick it, then type (or press Enter, or double-click) to write in it; **Tab** goes to the next cell and adds a row after the last one, arrows move between cells, Delete clears the cell. A row grows when its text needs room.
   -  The bar of a selected table inserts rows above or below and columns left or right of the picked cell, deletes them, turns the header row on or off, and sets the text size. For the picked cell it sets a color, bold and alignment.
   -  Drag the lines between rows or columns to resize them; resizing the table keeps their proportions.
   -  Cells are found with Ctrl F, mentions in them notify, and they're in PNG and PDF downloads.
-  **Mind maps**: type the central idea, then **Tab** adds an idea under the selected one and **Enter** one next to it (also while typing; Shift Enter is a new line). The map lays itself out: branches go right and left of the center in turn, each with its own color, and everything below a node stays together.
   -  The circle beside a node with ideas under it **folds its branch** away (showing how many ideas are hidden) and opens it again.
   -  Drag an idea onto another to move it, with its branch, under that one; dropped anywhere else it goes back to its place. Dragging the central idea moves the whole map. Deleting an idea deletes its branch.
   -  Ideas are shapes: change their colors, text and size like any shape.

### Frames and templates

-  **Frames** (F, or drag with the Frame tool) are titled areas: moving a frame by its title moves everything inside it, nested frames included. Select several elements and click **Frame** to put them in one. Frames have light tints, can be renamed (Enter), and each one downloads as its own PNG. **Frames** next to the zoom controls lists them and jumps to one.
-  **Templates** add a ready-made layout next to what is on the board, in sections by who uses them (pick one at the top; the choice is remembered on each device). Some appear in more than one section.
   -  **Product managers**: the three retrospectives (**Start, Stop, Continue**, **Mad, Sad, Glad**, **4Ls**), **Daily SCRUM**, **User story map**, **Priority matrix**, **Roadmap: Now, Next, Later**, **Project kickoff**, **Brainstorm mind map**, **Customer journey map**, **Meeting agenda and notes** and **RACI matrix**.
   -  **Testers**: **Test plan**, **Exploratory testing session**, **Bug triage**, **Incident postmortem**, **Workflow** (to generate test cases from it) and the retrospectives.
   -  **Developers**: **Design document**, **Sequence diagram**, **Architecture overview**, **Workflow**, **Bug triage**, **Incident postmortem**, **Daily SCRUM** and the retrospectives.
   -  **Marketing**: **Campaign plan**, **Content calendar** (a table by week and channel), **Customer journey map** (a table of stages), **Brainstorm mind map** and **Priority matrix**.
   -  **Admins**: **Meeting agenda and notes**, **Process map** (swimlanes), **RACI matrix**, **Onboarding checklist** (a table), **Project kickoff** and **Workflow**.

### Daily SCRUMs and follow-up

Keep one board per team for its dailies, and follow up what's discussed and agreed outside Jira.

-  **Daily** (top right) opens the follow-up of the board: **topics** and **agreements**, each with an owner (a member of the project), a due date, a status (open, in progress, blocked, done), a priority and **notes by daily**, so any discussion can be revisited day by day. An agreement can belong to the topic it was reached on. Filter by open, overdue, mine or done.
-  **Start today's daily** adds a frame for the day to the right of the previous one, made from it: everything in the previous daily is copied with its sizes and places (notes, blockers, the Jira board, your own additions), titled for today. The notes in **Today** move to **Yesterday**, in the same places, and **Today** starts empty. The topics and agreements still open are made again as cards from the Daily panel, most urgent first and as big as the cards were; their frames grow when they don't fit. The first daily (or one after a frame called "Daily…" made by hand or imported) starts from the template. Clicking it again goes to today's frame.
-  Each card that stands for a topic or agreement has a border in the color of its status (blue open, amber in progress, red blocked or overdue, green done) and a bubble of that color in its corner: hovering it shows the topic's kind, owner and due date, and a click opens it in the panel (on touch screens, the first tap shows it). Select any sticky note or shape and click **Track** to follow it up as a topic.
-  **Drop a note into Topics to revisit or Agreements to follow up** in a daily to follow it up as a topic or an agreement (a card that already was one changes kind).
-  Owners are notified when they're assigned something and when it's due. The **Daily** button shows how many are overdue.
-  **Publish minutes** (with Confluence connected) publishes a daily as a page: what was discussed with that day's notes, the agreements with owner, due date and status, and what's still open. Publishing the same day again updates the page.
-  **Create Jira issue** (with Jira connected) turns a topic or agreement into a Jira issue with its notes; it's marked done when the issue is.
-  Editors change topics and agreements; viewers read them.

### Jira Kanban

With Jira connected, put the team's Jira board next to its dailies and work it from there.

-  In **Images, videos, audio and files**, pick a Jira board under **Jira board as a Kanban**. The block shows the board's columns with the issues of its **active sprint** (scrum boards) or its issues (Kanban boards, without those done more than two weeks ago). Each card shows the key, summary, type, priority, status and assignee. The **filter** button narrows it with JQL (like `assignee = currentUser()`).
-  Select the block, then **drag a card to another column**: co-bord applies the Jira transition that leads there. When several do (a column with two statuses), you choose one; when Jira has none from where the issue is, the card goes back and says why.
-  **Click a card** to open the issue: change its status with any transition Jira offers, its **assignee**, read its description and latest comments, and **comment**. **+** on a column **creates an issue** there, in the board's project (and in the active sprint).
-  **Track in the daily** follows the issue up as a daily topic, with its Jira status; the card shows that it's tracked.
-  Changes are made with the project's Jira account, so each one also leaves a comment in Jira saying who made it in co-bord, with a link back to the board. Everyone looking at the board sees the change at once; changes made in Jira show up within a minute.
-  Editors change issues; viewers see the board and open issues. Guests with a share link don't see it.

### Timer and voting

-  **Timer** shared by everyone on the board, from the timer button: 1, 3, 5 or 10 minutes or any length, with pause, +1 minute and stop. It chimes at zero.
-  **Voting**: choose the votes per person and start; everyone clicks items to vote (several times on one if they want) and clicks their badge to take a vote back. Each person only sees their own votes until the voting ends; then the totals show on the items, with a ranking that jumps to each one.
-  Viewers see the timer and the results; editors run them.

### Test coverage with SparkyTC

-  An admin connects each co-bord project to a SparkyTC project of its own (2.2.0 or later; two co-bord projects can use the same one or different ones) in the project's **Settings**, with a project API token created in SparkyTC (its **Settings**, **API tokens**). The token is stored encrypted. A **Read** token shows results; a **Read and write** token (SparkyTC 2.3.0 or later) also lets co-bord create test cases.
-  Select a shape, sticky note, frame or media block and link it to the SparkyTC **test cases**, **suites or sections** and **test plans** that test it (the flask button in the toolbar above the selection).
-  Linked elements show a chip with the combined result of their tests in the current build: failed, blocked, not run, skipped or passed, worst first. Click it for each test's result, who ran it, and a link to it in SparkyTC.
-  **Coverage** (top right of the board) treats the shapes and sticky notes with text as the steps of a flow, in the whole board or one frame: the share of steps with linked tests, how they did in a build you choose, and every step in the order of the flow. Click a step to see it on the board, or download the report as CSV.
-  **History** (the clock next to a linked test case) opens the test case beside the board without leaving it: its section, labels, description and steps or instructions, and how it went in each test run, newest first, with the build, who ran it, notes, how each step went, evidence files and a link to it in the run. Needs SparkyTC 2.4.0 or later.
-  Results refresh every minute.
-  **Generate tests** (in the coverage panel, or the button of a selected frame) creates one SparkyTC test case per path through the flow, following the connectors from where it starts to where it ends (decision labels like Yes / No are part of the step). Each step is an action and the next step is what should happen. The test cases go in a section (created if missing), with a test plan for the section, and each step is linked to the test cases that go through it. Decisions (diamonds) become a choice in the step ("choose YES"), start and end shapes are where the test begins and finishes, and each test case says where it starts and ends and which decisions it takes. Generating again creates the new paths, updates the test cases of the paths already generated with the flow's current words (a renamed step or decision keeps its test case, number and results; SparkyTC 2.7.0 or later), and offers to archive the test cases generated before that aren't a path anymore (SparkyTC 2.6.0 or later): they leave the section and the plan, runs keep their results, and their links on the board go.

### Confluence

-  An admin connects a project to a Confluence Cloud space in the project's **Settings**: the site, an Atlassian account's email and API token (stored encrypted), the space key and, optionally, a parent page for new pages.
-  **Confluence pages on boards**: search a page by title in the media menu, or paste a page's address on the board. The card shows the page's title, space, last update and the start of its text, and opens the page.
-  **Publish** (top right of the board, or the button of a selected frame) creates a Confluence page from the whole board or one frame: its picture attached to the page, a link back to the board and, when the project is connected to SparkyTC, the test coverage report with a status per step. Publishing again updates the same page (a new version) unless you choose a new one.
-  The account needs permission to view and add pages and attachments in the space. Pages are published in its name, saying who published them.

### Notifications

-  The **bell** in the header lists what concerns you, checked every 30 seconds: **mentions** (`@username` in a sticky note, shape, text, label or frame title; typing `@` suggests the project's members) and changes to what you **follow**: a whole board (**Follow** in the board's header) or one item (the bell in the toolbar above a selection). Changes to the same thing are grouped while unread.
-  Clicking a notification opens the board on that item. **Mark all read** and **Clear read** keep the list short, and **Account** chooses which notifications you get.

### Card rules

-  **Rules** (top right of a board) act on cards, the sticky notes and shapes with text, when a card **enters a frame**, **gets N votes** in the current round, or a **linked test starts failing** in SparkyTC (checked every two minutes).
-  Actions: **create a Jira issue** linked to the card, **change the card** (color, move it to a frame, mark it done), **notify** people in the app, and **create a SparkyTC test case** from it (once per card, linked to it).
-  Rules can be paused, and each one shows what it did and any errors. Everyone sees them; editors create and change them.
-  Cards with a Jira issue show its key and status, and are **marked done** (a check and struck-through text) when the issue is closed in Jira; a selected card can also be marked done, or get a Jira issue, from the toolbar above it.

### Jira

-  An admin connects a project to Jira Cloud in the project's **Settings**: the site, an Atlassian account's email and API token (stored encrypted), and the Jira project and issue type for new issues. When Jira is on the same site as the connected Confluence, **Use the Confluence account** reuses it.

### Guided retrospectives

-  **Group notes and summarize** (timer button, or **Summary** in the voting results) opens the retrospective panel for a retro made from a template (a frame with a frame per column).
-  **Group similar notes** puts the notes that share key words together in each column, under a heading, most voted first; columns grow and what's below them moves down. Undo reverts it in one step.
-  The **summary** comes from the board: notes and votes per column, the groups and the most voted notes, and the action items. With `ANTHROPIC_API_KEY` set, **Write with Claude** also drafts a summary with themes and suggested actions (the notes and votes are sent to Anthropic's API).
-  Copy the summary as text, **add it to the board** in its own frame, or **publish** it to Confluence with the retro's picture.

### Comments and version history

-  **Comments** (the Comment tool, C, or **Comments** at the top right, viewers too): click an item to comment on it, the pin moves with it, or an empty spot of the board. Threads have replies, `@mentions` that notify, and **Resolve** / **Reopen**; replying to a resolved thread opens it again. Authors edit and delete their comments; editors can delete any. The panel lists open and resolved threads; click one to go to it. Mentions and replies to your threads show up in the bell.
-  **Version history** (**History** at the top right): a version is saved automatically every 10 minutes while people edit (kept 30 days), and editors save named versions (kept). Click one to see it; editors restore it for everyone, after the board as it is is saved as a version too, or name it to keep it.
-  **Synced videos and PDFs**: **Sync** on an uploaded video, a YouTube or Vimeo video, or a PDF makes playing, pausing, jumping and turning pages the same for everyone looking at it, until it's turned off. If the browser blocks playing, a click joins in.

### Real time

-  Everyone on a board sees the others' changes as they happen, their cursors with their names, what each one has selected and who is typing where.
-  The avatars at the top show who is on the board; click one to go to their cursor.
-  If the connection drops, changes are kept and sent when it is back.

### Accounts and projects

-  **Own accounts**: on the first start co-bord asks for the admin account. Admins create the other accounts, reset passwords and create projects. Everyone changes their name and password in **Account**.
-  **Projects** hold boards and have members with a role: **Owner** (manages members, deletes boards), **Editor** (creates and edits boards) or **Viewer** (only looks). Projects a user is not in are hidden.
-  Changing someone's role, removing them from a project, resetting their password or deleting them takes effect on the boards they have open right away: the board reopens read-only, or tells them they no longer have access.
-  **Sign-in protection**: after 5 failed sign-ins within 15 minutes for a username, or from an address, sign-ins for it wait 15 minutes. **Users** shows who is locked, and admins can unlock them.
-  Elements with uploaded files pasted into another project's board bring a copy of the files, so everyone in that project sees them.

### Look and feel

-  Tonal surfaces tinted with the brand crimson instead of gray borders, in light and dark mode, rounder corners and the Google Sans Flex typeface with rounded terminals (served by co-bord, nothing is loaded from Google). Board content keeps its own typeface, so downloads and older boards keep their text sizes.
-  Frames and sticky notes have rounder corners (also in downloads), and new frames take a tonal color that follows light and dark mode (**Tonal** in the frame colors; frames that already have a color keep it). Flowchart shapes don't change, so a process and a rounded rectangle still look different.

### Reliability

-  **Connection lost**: the header says co-bord is reconnecting and whether changes made meanwhile aren't saved yet; they're sent when the connection is back. Closing the tab before that asks first.
-  **Saving**: if the database refuses a save (it restarted, the disk is full), the board is kept and saved again every 15 seconds, even after everyone has left it; opening it meanwhile shows the changes. `/api/health` says whether the database answers and how many boards are waiting to be saved.
-  **Damaged boards**: an element this version can't draw (written by a newer or broken co-bord) is left out, and kept, instead of leaving the board blank; anything else that fails while drawing shows a message with **Reload**.
-  **Big boards** open quickly: thousands of notes open in about a second, and text that's too small to read isn't fitted until you zoom in.

### Keyboard shortcuts

| Keys | Action |
| --- | --- |
| V, H, N, T, S / R, L, F | Select, Hand, Sticky note, Text, Shape / Rectangle, Connector, Frame |
| P, E, K | Draw (pen or highlighter), eraser, laser |
| Enter | Edit the text, label or frame title of the selected element |
| Esc | Finish editing, leave a group, clear the selection |
| Double-click | Go into a group; edit the text |
| Delete, Backspace | Delete |
| Ctrl A, Ctrl D | Select all, duplicate |
| Ctrl G, Ctrl Shift G | Group, ungroup |
| Ctrl Shift L | Lock, unlock |
| Ctrl C, Ctrl X, Ctrl V | Copy, cut, paste |
| Ctrl Z, Ctrl Shift Z / Ctrl Y | Undo, redo |
| Ctrl +, Ctrl -, Ctrl 0 | Zoom in, out, 100% |
| Shift 1, Shift 2 | Fit everything, fit the selection |
| Alt while dragging | Move or resize without guides or the grid |
| Shift while rotating | 15° steps |
| Ctrl F | Find on the board |
| C | Comment |
| ← → while presenting | Previous, next frame |
| Esc while following | Stop following |
| Tab, Enter on a mind map idea | Add an idea under it, next to it |
| Tab, arrows, Enter, Delete in a table | Next cell, move, edit, clear the picked cell |

## Roadmap

1. ~~Boards with shapes, sticky notes, text and connectors~~ (0.1.0)
2. ~~Live cursors, selections and changes~~ (0.1.0)
3. ~~Embedded images, videos (YouTube, Google Drive, Vimeo, uploaded) and PDFs as resizable blocks that play and page inside the board~~ (0.2.0)
4. ~~Templates: retrospectives (columns, votes, timer), workflows and design documents; frames~~ (0.3.0)
5. ~~Links to SparkyTC (test cases, suites and plans with their latest results, per-project token) and test coverage~~ (0.4.0); ~~Confluence pages embedded as blocks, and boards published to Confluence~~ (0.5.0)
6. ~~Automations: guided retrospectives and notifications~~ (0.6.0); ~~card rules and generating SparkyTC test cases from a flow~~ (0.7.0)
7. ~~Alignment guides, grid, rotation, resizing several elements and a minimap~~ (0.9.0); ~~comments, version history and synced videos and PDF pages~~ (0.10.0); ~~following and presenting, find and PDF export~~ (0.11.0); ~~groups, locking, drawing and more templates~~ (0.13.0)
8. ~~Daily SCRUMs with topics and agreements followed up outside Jira~~ (0.17.0); ~~a Jira Kanban board on the board, editable~~ (0.18.0)
9. ~~Board audio played together, Spotify embeds, and Photoshop and Illustrator files with a preview~~ (0.19.0)
10. ~~Tables and mind maps~~ (0.20.0)
11. ~~Reliability and speed: reconnecting, saves that survive database outages, damaged boards, big boards~~ (0.21.0)
12. ~~Dailies copied from the day before, topic badges, and templates by role~~ (1.0.0)
13. ~~TikTok (synced), Instagram and Facebook embeds~~ (1.1.0)
14. ~~A new look: tonal surfaces, rounder corners and Google Sans Flex~~ (1.2.0); ~~rounder frames and notes, tonal frames~~ (1.2.1)

## Running it

You need Docker with Docker Compose.

```bash
cp .env.example .env
```

Set `DB_PASSWORD` in `.env`, then:

```bash
docker compose up -d --build
```

co-bord is served on port 3200 (`APP_PORT`). Open it and create the admin account.

Docker checks co-bord's health every 30 seconds (`/api/health`, which also asks the database), and gives it 30 seconds to save the open boards when it stops.

| Variable | Meaning |
| --- | --- |
| `DB_PASSWORD` | Password of the PostgreSQL user (required) |
| `APP_PORT` | Port on the host, 3200 by default |
| `COOKIE_SECURE` | `true` once co-bord is served over HTTPS |
| `SESSION_DAYS` | How long a sign-in lasts, 7 days by default |
| `MAX_UPLOAD_MB` | Largest file that can be uploaded, 500 MB by default |
| `ANTHROPIC_API_KEY` | Optional: lets Claude (Claude Opus 5.6) write retrospective summaries; the Anthropic organization needs 30-day data retention |
| `PUBLIC_URL` | Optional: the address people open co-bord at, for links in Jira issues and test cases (otherwise taken from requests) |
| `UNUSED_FILES_DAYS` | Days an uploaded file no board uses is kept before it's deleted, 30 by default |
| `RULE_CHECK_SECONDS` | How often rules check SparkyTC results and Jira issues, 120 by default |
| `ENCRYPTION_KEY` | Encrypts the credentials of integrations. When empty, a key is created in the `app-data` volume; keep a copy of it, or set your own |

Uploaded files are kept in the `app-data` volume and the database in `db-data`; back up both. Files no board has used for 30 days (`UNUSED_FILES_DAYS`) are deleted by a daily check; until then undo and pasted copies can still bring them back.

### Connecting to SparkyTC on the same server

SparkyTC publishes its backend only on `127.0.0.1:8080` of the server, which containers can't reach. co-bord joins SparkyTC's Docker network instead:

1. Find the network's name, for example `sparkytc_app-network`:

```bash
docker network ls
```

2. Add to `.env`:

```
COMPOSE_FILE=docker-compose.yml:docker-compose.sparkytc.yml
SPARKYTC_NETWORK=sparkytc_app-network
```

3. Run `docker compose up -d --build`, and in the project's Settings in co-bord connect with:
   -  **SparkyTC API address**: `http://backend-service:8080`
   -  **Address people open**: SparkyTC's web address, such as `http://192.168.1.20:3000`
   -  **Project API token**: created in SparkyTC's project Settings, under API tokens.

If saving says co-bord's server *doesn't know the name backend-service*, co-bord isn't on SparkyTC's network yet: check that `.env` has both lines, that `SPARKYTC_NETWORK` is the name `docker network ls` shows (it starts with the folder SparkyTC runs from), and recreate the container with `docker compose up -d --force-recreate app`. This should answer `401`:

```bash
docker compose exec app wget -qSO- http://backend-service:8080/api/integration/v1/project 2>&1 | head -3
```

To update, pull the new version and run `docker compose up -d --build` again; the database is migrated on start.

## Development

-  **Server** (`server/`): Node 22, TypeScript, Fastify and PostgreSQL. Boards are [Yjs](https://yjs.dev) documents synced over WebSocket by [Hocuspocus](https://tiptap.dev/docs/hocuspocus) at `/collab` and stored in `boards.document`.
-  **Client** (`client/`): React 19, React Router, Tailwind CSS 4 and Vite. The board canvas is our own (`client/src/board`).

```bash
docker run -d --name cobord-db -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=cobord -p 5432:5432 postgres:16-alpine
```

```bash
cd server && npm install && DATABASE_URL=postgres://postgres:pw@localhost:5432/cobord npm run dev
```

```bash
cd client && npm install && npm run dev
```

The client runs on http://localhost:5173 and sends `/api` and `/collab` to the server on port 8080.

Checks before pushing:

```bash
cd server && npm test
```

```bash
cd client && npx tsc -b && npm run lint && npm run build
```

The server tests start PostgreSQL with Testcontainers, so they need Docker.

## License

Copyright (c) 2026 César Eduardo Godoy Robles. All rights reserved. See [LICENSE](./LICENSE).
