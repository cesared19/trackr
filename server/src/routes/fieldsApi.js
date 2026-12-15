// Field settings per project, components, versions, issue links and work logs — Jira's paths where it has them.
import { assertProject } from '../permissions.js';
import { Router } from 'express';
import { db, tx, now, HttpError, bus, afterCommit } from '../db.js';
import { authenticate } from '../auth.js';
import { getIssueRow, serializeUser } from '../issues.js';
import {
  FIELDS, fieldConfig, saveFieldConfig, RESOLUTIONS, LINK_TYPES, linkType, addLink, removeLink,
  serializeComponent, serializeVersion, projectComponents, projectVersions,
  projectCustomFields, serializeCustomField, saveCustomField, CUSTOM_TYPES, ISSUE_TYPE_NAMES,
  serializeWorklog, addWorklog, deleteWorklog, screenModes, saveScreens, editModes, saveEditScreens, ALWAYS_ON,
} from '../fields.js';

export const fieldsApi = Router();
fieldsApi.use(authenticate);

const getProject = (ref) => {
  const p = db.prepare('SELECT * FROM projects WHERE key = ? COLLATE NOCASE OR id = ?').get(String(ref ?? ''), Number(ref) || -1);
  if (!p) throw new HttpError(404, `No project could be found with key '${ref}'.`);
  return p;
};
const canAdmin = (req, p) => {
  assertProject(req.user, p, 'admin');
};
const users = () => {
  const m = new Map();
  return (id) => {
    if (id == null) return null;
    if (!m.has(id)) m.set(id, serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
    return m.get(id);
  };
};
const touched = (issueId, actorId, field) => afterCommit(() => bus.emit('issue_updated', { issueId, actorId, changes: [{ field }] }));

// ---------------- Field settings ----------------
/** Everything the issue screens need to know about a project's fields. */
export function projectFields(p) {
  return {
    fields: fieldConfig(p),
    custom: projectCustomFields(p.id).map(serializeCustomField),
    components: projectComponents(p.id).map(serializeComponent),
    versions: projectVersions(p.id).map(serializeVersion),
    resolutions: RESOLUTIONS,
    linkTypes: LINK_TYPES,
    customTypes: CUSTOM_TYPES,
    issueTypes: ISSUE_TYPE_NAMES,
    screens: screenModes(p), // { fieldId: { IssueType: off | optional | required | view } }
    editScreens: editModes(p), // { fieldId: { IssueType: off | editable | readonly | hidden } }
    alwaysOn: ALWAYS_ON,
  };
}
fieldsApi.get('/project/:key/fieldconfig', (req, res) => res.json(projectFields(getProject(req.params.key))));
fieldsApi.put('/project/:key/fieldconfig', (req, res) => {
  const p = getProject(req.params.key);
  canAdmin(req, p);
  tx(() => {
    if (req.body?.fields) saveFieldConfig(p, req.body.fields);
    if (req.body?.screens) saveScreens(getProject(p.id), req.body.screens);
    if (req.body?.editScreens) saveEditScreens(getProject(p.id), req.body.editScreens);
  });
  res.json(projectFields(getProject(p.id)));
});
fieldsApi.post('/project/:key/customfield', (req, res) => {
  const p = getProject(req.params.key);
  canAdmin(req, p);
  const id = saveCustomField(p.id, req.body ?? {});
  res.status(201).json(serializeCustomField(db.prepare('SELECT * FROM custom_fields WHERE id = ?').get(id)));
});
const getCustom = (p, id) => {
  const c = db.prepare('SELECT * FROM custom_fields WHERE id = ? AND project_id = ?').get(Number(id), p.id);
  if (!c) throw new HttpError(404, 'Field not found.');
  return c;
};
fieldsApi.put('/project/:key/customfield/:id', (req, res) => {
  const p = getProject(req.params.key);
  canAdmin(req, p);
  const c = getCustom(p, req.params.id);
  saveCustomField(p.id, req.body ?? {}, c);
  res.json(serializeCustomField(db.prepare('SELECT * FROM custom_fields WHERE id = ?').get(c.id)));
});
fieldsApi.put('/project/:key/customfield-order', (req, res) => {
  const p = getProject(req.params.key);
  canAdmin(req, p);
  const ids = (req.body?.ids ?? []).map(Number);
  tx(() => ids.forEach((id, i) => db.prepare('UPDATE custom_fields SET position = ? WHERE id = ? AND project_id = ?').run(i + 1, id, p.id)));
  res.json(projectCustomFields(p.id).map(serializeCustomField));
});
fieldsApi.delete('/project/:key/customfield/:id', (req, res) => {
  const p = getProject(req.params.key);
  canAdmin(req, p);
  const c = getCustom(p, req.params.id);
  tx(() => {
    // values go with the field
    for (const r of db.prepare("SELECT id, custom FROM issues WHERE project_id = ? AND custom != '{}'").all(p.id)) {
      const v = JSON.parse(r.custom);
      if (String(c.id) in v) { delete v[c.id]; db.prepare('UPDATE issues SET custom = ? WHERE id = ?').run(JSON.stringify(v), r.id); }
    }
    db.prepare('DELETE FROM custom_fields WHERE id = ?').run(c.id);
  });
  res.status(204).end();
});

fieldsApi.get('/resolution', (_req, res) => res.json(RESOLUTIONS.map((name, i) => ({ id: String(10000 + i), name, description: '' }))));

// ---------------- Components ----------------
const usage = (table, col, id) => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?`).get(id).n;
fieldsApi.get('/project/:key/components', (req, res) => {
  const p = getProject(req.params.key);
  res.json(projectComponents(p.id).map((c) => ({ ...serializeComponent(c), issueCount: usage('issue_components', 'component_id', c.id) })));
});
fieldsApi.get('/project/:key/component', (req, res) => {
  const p = getProject(req.params.key);
  const values = projectComponents(p.id).map((c) => ({ ...serializeComponent(c), issueCount: usage('issue_components', 'component_id', c.id) }));
  res.json({ startAt: 0, maxResults: values.length, total: values.length, isLast: true, values });
});
const getComponent = (id) => {
  const c = db.prepare('SELECT * FROM components WHERE id = ?').get(Number(id));
  if (!c) throw new HttpError(404, 'The component with id does not exist.');
  return c;
};
const nameOk = (table, projectId, name, exceptId = -1) => {
  const n = String(name ?? '').trim();
  if (!n) throw new HttpError(400, 'A name is required.', { name: 'Give it a name.' });
  if (n.length > 255) throw new HttpError(400, 'The name is too long.', { name: 'Use at most 255 characters.' });
  if (db.prepare(`SELECT 1 FROM ${table} WHERE project_id = ? AND name = ? COLLATE NOCASE AND id != ?`).get(projectId, n, exceptId))
    throw new HttpError(400, `"${n}" already exists in this project.`, { name: 'That name is already used in this project.' });
  return n;
};
fieldsApi.get('/component/:id', (req, res) => res.json(serializeComponent(getComponent(req.params.id))));
fieldsApi.post('/component', (req, res) => {
  const b = req.body ?? {};
  const p = getProject(b.project ?? b.projectId);
  canAdmin(req, p);
  const name = nameOk('components', p.id, b.name);
  const info = db.prepare('INSERT INTO components (project_id, name, description, lead_id) VALUES (?,?,?,?)').run(p.id, name, String(b.description ?? ''), Number(b.leadAccountId) || null);
  res.status(201).json(serializeComponent(getComponent(info.lastInsertRowid)));
});
fieldsApi.put('/component/:id', (req, res) => {
  const c = getComponent(req.params.id);
  canAdmin(req, getProject(c.project_id));
  const b = req.body ?? {};
  db.prepare('UPDATE components SET name = ?, description = ?, lead_id = ? WHERE id = ?').run(
    b.name !== undefined ? nameOk('components', c.project_id, b.name, c.id) : c.name, b.description ?? c.description,
    b.leadAccountId !== undefined ? (Number(b.leadAccountId) || null) : c.lead_id, c.id);
  res.json(serializeComponent(getComponent(c.id)));
});
fieldsApi.delete('/component/:id', (req, res) => {
  const c = getComponent(req.params.id);
  canAdmin(req, getProject(c.project_id));
  tx(() => {
    if (req.query.moveIssuesTo) {
      const to = getComponent(req.query.moveIssuesTo);
      if (to.project_id !== c.project_id) throw new HttpError(400, 'Move issues to a component of the same project.');
      db.prepare('INSERT OR IGNORE INTO issue_components (issue_id, component_id) SELECT issue_id, ? FROM issue_components WHERE component_id = ?').run(to.id, c.id);
    }
    db.prepare('DELETE FROM components WHERE id = ?').run(c.id);
  });
  res.status(204).end();
});

// ---------------- Versions ----------------
const getVersion = (id) => {
  const v = db.prepare('SELECT * FROM versions WHERE id = ?').get(Number(id));
  if (!v) throw new HttpError(404, 'Could not find version for id.');
  return v;
};
const versionCounts = (v) => ({
  issuesFixedCount: db.prepare("SELECT COUNT(*) AS n FROM issue_versions WHERE version_id = ? AND kind = 'fix'").get(v.id).n,
  issuesAffectedCount: db.prepare("SELECT COUNT(*) AS n FROM issue_versions WHERE version_id = ? AND kind = 'affects'").get(v.id).n,
});
fieldsApi.get('/project/:key/versions', (req, res) => {
  const p = getProject(req.params.key);
  res.json(projectVersions(p.id).map((v) => ({ ...serializeVersion(v), ...versionCounts(v) })));
});
fieldsApi.get('/project/:key/version', (req, res) => {
  const p = getProject(req.params.key);
  const values = projectVersions(p.id).map((v) => ({ ...serializeVersion(v), ...versionCounts(v) }));
  res.json({ startAt: 0, maxResults: values.length, total: values.length, isLast: true, values });
});
fieldsApi.get('/version/:id', (req, res) => res.json(serializeVersion(getVersion(req.params.id))));
const day = (v, label) => {
  if (v == null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, `${label} must be yyyy-mm-dd.`);
  return s;
};
fieldsApi.post('/version', (req, res) => {
  const b = req.body ?? {};
  const p = getProject(b.project ?? b.projectId);
  canAdmin(req, p);
  const name = nameOk('versions', p.id, b.name);
  const pos = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM versions WHERE project_id = ?').get(p.id).n;
  const info = db.prepare('INSERT INTO versions (project_id, name, description, start_date, release_date, released, archived, position) VALUES (?,?,?,?,?,?,?,?)')
    .run(p.id, name, String(b.description ?? ''), day(b.startDate, 'Start date'), day(b.releaseDate, 'Release date'), b.released ? 1 : 0, b.archived ? 1 : 0, pos);
  res.status(201).json(serializeVersion(getVersion(info.lastInsertRowid)));
});
fieldsApi.put('/version/:id', (req, res) => {
  const v = getVersion(req.params.id);
  canAdmin(req, getProject(v.project_id));
  const b = req.body ?? {};
  db.prepare('UPDATE versions SET name = ?, description = ?, start_date = ?, release_date = ?, released = ?, archived = ? WHERE id = ?').run(
    b.name !== undefined ? nameOk('versions', v.project_id, b.name, v.id) : v.name, b.description ?? v.description,
    b.startDate !== undefined ? day(b.startDate, 'Start date') : v.start_date,
    b.releaseDate !== undefined ? day(b.releaseDate, 'Release date') : v.release_date,
    b.released !== undefined ? (b.released ? 1 : 0) : v.released, b.archived !== undefined ? (b.archived ? 1 : 0) : v.archived, v.id);
  res.json(serializeVersion(getVersion(v.id)));
});
fieldsApi.delete('/version/:id', (req, res) => {
  const v = getVersion(req.params.id);
  canAdmin(req, getProject(v.project_id));
  tx(() => {
    for (const [param, kind] of [['moveFixIssuesTo', 'fix'], ['moveAffectedIssuesTo', 'affects']]) {
      if (!req.query[param]) continue;
      const to = getVersion(req.query[param]);
      if (to.project_id !== v.project_id) throw new HttpError(400, 'Move issues to a version of the same project.');
      db.prepare('INSERT OR IGNORE INTO issue_versions (issue_id, version_id, kind) SELECT issue_id, ?, kind FROM issue_versions WHERE version_id = ? AND kind = ?').run(to.id, v.id, kind);
    }
    db.prepare('DELETE FROM versions WHERE id = ?').run(v.id);
  });
  res.status(204).end();
});

// ---------------- Issue links ----------------
fieldsApi.get('/issueLinkType', (_req, res) => res.json({ issueLinkTypes: LINK_TYPES }));
fieldsApi.get('/issueLinkType/:id', (req, res) => res.json(linkType(req.params.id)));
// Jira's quirk, kept for compatibility: { inwardIssue: A, outwardIssue: B, type: Blocks } means "A blocks B"
fieldsApi.post('/issueLink', (req, res) => {
  const b = req.body ?? {};
  const a = getIssueRow(b.inwardIssue?.key ?? b.inwardIssue?.id);
  const z = getIssueRow(b.outwardIssue?.key ?? b.outwardIssue?.id);
  tx(() => {
    addLink(b.type, a.id, z.id, req.user.id);
    touched(a.id, req.user.id, 'Link'); touched(z.id, req.user.id, 'Link');
  });
  res.status(201).end();
});
fieldsApi.get('/issueLink/:id', (req, res) => {
  const l = db.prepare('SELECT * FROM issue_links WHERE id = ?').get(Number(req.params.id));
  if (!l) throw new HttpError(404, 'No issue link with this id.');
  const key = (id) => { const r = db.prepare('SELECT id, key FROM issues WHERE id = ?').get(id); return { id: String(r.id), key: r.key }; };
  res.json({ id: String(l.id), type: linkType(l.type), inwardIssue: key(l.source_id), outwardIssue: key(l.target_id) });
});
fieldsApi.delete('/issueLink/:id', (req, res) => {
  tx(() => {
    const l = removeLink(req.params.id, req.user.id);
    touched(l.source_id, req.user.id, 'Link'); touched(l.target_id, req.user.id, 'Link');
  });
  res.status(204).end();
});

// ---------------- Work log ----------------
fieldsApi.get('/issue/:key/worklog', (req, res) => {
  const row = getIssueRow(req.params.key);
  const u = users();
  const worklogs = db.prepare('SELECT * FROM worklogs WHERE issue_id = ? ORDER BY started, id').all(row.id).map((w) => serializeWorklog(w, u));
  res.json({ startAt: 0, maxResults: worklogs.length, total: worklogs.length, worklogs });
});
fieldsApi.post('/issue/:key/worklog', (req, res) => {
  const row = getIssueRow(req.params.key);
  const w = tx(() => { const w = addWorklog(row, req.user.id, req.body ?? {}); touched(row.id, req.user.id, 'timespent'); return w; });
  res.status(201).json(serializeWorklog(w, users()));
});
fieldsApi.delete('/issue/:key/worklog/:id', (req, res) => {
  const row = getIssueRow(req.params.key);
  tx(() => { deleteWorklog(row, req.params.id, req.user); touched(row.id, req.user.id, 'timespent'); });
  res.status(204).end();
});

export { FIELDS, now };
