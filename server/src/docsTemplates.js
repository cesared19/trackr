// Templates every space offers (like Confluence's blueprints). Spaces can save their own next to these (doc_templates).
const today = () => new Date().toISOString().slice(0, 10);
const panel = (type, html) => `<div data-type="panel" data-panel="${type}">${html}</div>`;
const tasks = (...items) => `<ul data-type="taskList">${items.map((t) => `<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>${t}</p></div></li>`).join('')}</ul>`;
const table = (head, rows) => `<table><tbody><tr>${head.map((h) => `<th><p>${h}</p></th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td><p>${c}</p></td>`).join('')}</tr>`).join('')}</tbody></table>`;
const status = (text, color) => `<span data-type="status" data-color="${color}">${text}</span>`;
const date = (d = today()) => `<time datetime="${d}">${d}</time>`;

export const BUILTIN_TEMPLATES = [
  {
    id: 'blank', name: 'Blank page', icon: 'file', description: 'Start from an empty page.',
    title: '', body: () => '<p></p>',
  },
  {
    id: 'meeting-notes', name: 'Meeting notes', icon: 'users', description: 'Agenda, notes, decisions and action items with owners.',
    title: () => `${today()} Meeting notes`,
    body: () => `<h2>Date</h2><p>${date()}</p><h2>Participants</h2><ul><li><p>@</p></li></ul><h2>Goals</h2><ul><li><p></p></li></ul>`
      + `<h2>Discussion topics</h2>${table(['Time', 'Item', 'Presenter', 'Notes'], [['', '', '', ''], ['', '', '', '']])}`
      + `<h2>Action items</h2>${tasks('')}<h2>Decisions</h2>${panel('success', '<p>Write down what was decided.</p>')}`,
  },
  {
    id: 'requirements', name: 'Product requirements', icon: 'clipboard', description: 'Goals, background, user stories, design and open questions.',
    title: 'Product requirements',
    body: () => `${table(['Target release', 'Epic', 'Document status', 'Document owner', 'Designer', 'Developers', 'QA'], [['', '', status('DRAFT', 'yellow'), '@', '@', '@', '@']])}`
      + `<h2>Goals</h2><ul><li><p></p></li></ul><h2>Background and strategic fit</h2><p></p><h2>Assumptions</h2><ul><li><p></p></li></ul>`
      + `<h2>Requirements</h2>${table(['#', 'Title', 'User story', 'Importance', 'Notes'], [['1', '', '', status('MUST HAVE', 'red'), ''], ['2', '', '', status('NICE TO HAVE', 'blue'), '']])}`
      + `<h2>User interaction and design</h2><p></p><h2>Questions</h2>${table(['Question', 'Outcome'], [['', '']])}<h2>Not doing</h2><ul><li><p></p></li></ul>`,
  },
  {
    id: 'decision', name: 'Decision', icon: 'scale', description: 'Record a decision, the options weighed and why.',
    title: 'Decision: ',
    body: () => `${table(['Status', 'Impact', 'Driver', 'Approver', 'Contributors', 'Due date', 'Outcome'], [[status('NOT STARTED', 'grey'), status('HIGH', 'red'), '@', '@', '@', date(), '']])}`
      + `<h2>Background</h2><p></p><h2>Relevant data</h2><p></p><h2>Options considered</h2>`
      + `${table(['', 'Option 1', 'Option 2'], [['Description', '', ''], ['Pros and cons', '', ''], ['Estimated cost', '', '']])}`
      + `<h2>Action items</h2>${tasks('')}<h2>Outcome</h2>${panel('info', '<p>What was decided, and why.</p>')}`,
  },
  {
    id: 'retrospective', name: 'Retrospective', icon: 'refresh', description: 'What went well, what didn\'t, and what to change.',
    title: () => `${today()} Retrospective`,
    body: () => `<p><strong>Date:</strong> ${date()}</p><p><strong>Team:</strong> @</p>`
      + `<h2>What went well</h2>${panel('success', '<ul><li><p></p></li></ul>')}<h2>What could be better</h2>${panel('warning', '<ul><li><p></p></li></ul>')}`
      + `<h2>Ideas</h2>${panel('info', '<ul><li><p></p></li></ul>')}<h2>Action items</h2>${tasks('')}`,
  },
  {
    id: 'how-to', name: 'How-to article', icon: 'book', description: 'Step-by-step instructions for a task.',
    title: 'How to ',
    body: () => `${panel('info', '<p>Use how-to articles to give step-by-step instructions for a task.</p>')}<h2>Instructions</h2><ol><li><p></p></li><li><p></p></li><li><p></p></li></ol>`
      + `${panel('note', '<p>Highlight important information here.</p>')}<h2>Related articles</h2><div data-type="children"></div>`,
  },
  {
    id: 'troubleshooting', name: 'Troubleshooting article', icon: 'wrench', description: 'A known problem, its cause and the fix.',
    title: 'Troubleshooting: ',
    body: () => `<h2>Problem</h2><p>Describe the problem the reader is seeing.</p><h2>Cause</h2><p></p><h2>Solution</h2><ol><li><p></p></li></ol>`
      + `${panel('warning', '<p>Warn about anything that could go wrong.</p>')}<h2>Related issues</h2><div data-type="jql" data-jql="text ~ &quot;&quot; ORDER BY updated DESC" data-max="10"></div>`,
  },
  {
    id: 'project-plan', name: 'Project plan', icon: 'map', description: 'Scope, milestones, risks and the project\'s live issues.',
    title: 'Project plan',
    body: ({ projectKey } = {}) => `<div data-type="toc"></div><h2>Overview</h2>${table(['Owner', 'Start', 'Target', 'Status'], [['@', date(), date(), status('ON TRACK', 'green')]])}`
      + `<h2>Objectives</h2><ul><li><p></p></li></ul><h2>Scope</h2><h3>In scope</h3><ul><li><p></p></li></ul><h3>Out of scope</h3><ul><li><p></p></li></ul>`
      + `<h2>Milestones</h2>${table(['Milestone', 'Date', 'Status'], [['', date(), status('NOT STARTED', 'grey')]])}`
      + `<h2>Risks</h2>${table(['Risk', 'Likelihood', 'Impact', 'Mitigation'], [['', '', '', '']])}`
      + `<h2>Open work</h2><div data-type="jql" data-jql="${projectKey ? `project = ${projectKey} AND ` : ''}statusCategory != Done ORDER BY priority DESC" data-max="20"></div>`,
  },
  {
    id: 'release-notes', name: 'Release notes', icon: 'rocket', description: 'What\'s in a release, from its fix version.',
    title: 'Release notes',
    body: ({ projectKey } = {}) => `<p><strong>Release date:</strong> ${date()}</p>${panel('info', '<p>A short summary of this release.</p>')}`
      + `<h2>Highlights</h2><ul><li><p></p></li></ul><h2>All changes</h2><div data-type="jql" data-jql="${projectKey ? `project = ${projectKey} AND ` : ''}fixVersion = &quot;&quot; ORDER BY type" data-max="50"></div>`
      + `<h2>Known issues</h2><ul><li><p></p></li></ul>`,
  },
];

/** A space's first page. */
export const homeBody = (space, projectKey) => `<h1>Welcome to ${escapeHtml(space.name)}</h1>`
  + `${panel('info', '<p>This is the home page of the space. Edit it to tell people what the space is for, then add pages from the sidebar.</p>')}`
  + (space.description ? `<p>${escapeHtml(space.description)}</p>` : '')
  + `<h2>Pages in this space</h2><div data-type="children"></div>`
  + (projectKey ? `<h2>Open issues in ${escapeHtml(projectKey)}</h2><div data-type="jql" data-jql="project = ${projectKey} AND statusCategory != Done ORDER BY updated DESC" data-max="10"></div>` : '');

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}
