// User types: admins choose which parts of Trackr each kind of person sees (System settings → User types), and
// each person has one (or the default). The web app and the apps only load the parts a person has, so someone who
// only reads Docs gets Docs, not a tracker with most of it hidden.
// Admins always have everything (so nobody can lock the settings away), and so do app accounts (built-in services).
// Parts with data of their own (Docs, Whiteboards, Tests, Insights, Dashboards) are also refused by the server;
// the issue-tracking parts are hidden from the interface, with issues still readable through the API.
import { Router } from 'express';
import { db, HttpError } from './db.js';
import { authenticate, requireAdmin } from './auth.js';
import { serializeUser } from './issues.js';

/** Everything a user type can switch on. `requires`: only works together with that part. */
export const FEATURES = [
  { key: 'yourWork', group: 'Work', label: 'Your work', description: 'The start page: issues assigned to them, worked on and watched.', requires: 'projects' },
  { key: 'projects', group: 'Work', label: 'Projects and issues', description: 'Projects, opening and editing issues, the search box.' },
  { key: 'createIssues', group: 'Work', label: 'Create issues', description: 'The Create button.', requires: 'projects' },
  { key: 'boards', group: 'Work', label: 'Boards and backlog', description: 'Scrum and Kanban boards, the backlog and sprints.', requires: 'projects' },
  { key: 'filters', group: 'Work', label: 'Filters and issue search', description: 'JQL search, saved filters, CSV export.', requires: 'projects' },
  { key: 'reports', group: 'Work', label: 'Reports', description: 'Sprint report, velocity, workload.', requires: 'projects' },
  { key: 'insights', group: 'Work', label: 'Insights', description: "Each project's ProDash dashboard.", requires: 'projects' },
  { key: 'dashboards', group: 'Work', label: 'Dashboards', description: 'Dashboards and their gadgets.' },
  { key: 'docs', group: 'Collaboration', label: 'Docs', description: 'Spaces and pages, including the Confluence API.' },
  { key: 'whiteboards', group: 'Collaboration', label: 'Whiteboards', description: 'co-bord boards.' },
  { key: 'tests', group: 'Collaboration', label: 'Tests', description: 'Test management (SparkyTC), when this server runs it.' },
  { key: 'stock', group: 'Collaboration', label: 'Stock', description: 'Device stock (SparkStock): devices lent and assigned, labels, reports. Its admins are Trackr admins.' },
  { key: 'people', group: 'Collaboration', label: 'People', description: 'The list of everyone on this Trackr.' },
];
const KEYS = new Set(FEATURES.map((f) => f.key));
const ALL = FEATURES.map((f) => f.key);

// examples to start from, made once; admins change or delete them
const SEEDS = [
  { name: 'Full access', description: 'Everything, including parts added in later versions.', all: true, isDefault: true },
  { name: 'Stakeholder', description: 'Follows the work and reads the docs, without the planning tools.', features: ['yourWork', 'projects', 'dashboards', 'docs', 'people'] },
  { name: 'Tester', description: 'Runs tests and reports bugs.', features: ['yourWork', 'projects', 'createIssues', 'boards', 'filters', 'tests', 'stock', 'docs'] },
];
/** The type invited guests get unless the person inviting chooses another: made the first time it's needed. */
export function guestTypeId() {
  const t = db.prepare("SELECT id FROM user_types WHERE name = 'Guest' COLLATE NOCASE").get();
  if (t) return t.id;
  return Number(db.prepare('INSERT INTO user_types (name, description, all_features, features) VALUES (?, ?, 0, ?)')
    .run('Guest', 'People from outside invited to some projects and Docs spaces: just those.', JSON.stringify(['yourWork', 'projects', 'createIssues', 'boards', 'filters', 'docs'])).lastInsertRowid);
}
// Guests can now be given Docs spaces: add Docs to a Guest type still on the old default list
db.prepare(`UPDATE user_types SET features = ?, description = ? WHERE name = 'Guest' COLLATE NOCASE AND features = ?`)
  .run(JSON.stringify(['yourWork', 'projects', 'createIssues', 'boards', 'filters', 'docs']), 'People from outside invited to some projects and Docs spaces: just those.',
    JSON.stringify(['yourWork', 'projects', 'createIssues', 'boards', 'filters']));
if (!db.prepare('SELECT 1 FROM user_types LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO user_types (name, description, all_features, features, is_default) VALUES (?, ?, ?, ?, ?)');
  for (const s of SEEDS) ins.run(s.name, s.description, s.all ? 1 : 0, JSON.stringify(s.features ?? []), s.isDefault ? 1 : 0);
}

const defaultType = () => db.prepare('SELECT * FROM user_types WHERE is_default = 1').get() ?? db.prepare('SELECT * FROM user_types ORDER BY id LIMIT 1').get();
/** The user type a person has: theirs, or the default one. */
export function userTypeOf(user) {
  return (user.user_type_id && db.prepare('SELECT * FROM user_types WHERE id = ?').get(user.user_type_id)) || defaultType();
}

/** What a type switches on, keeping only parts whose `requires` is on too. */
function typeFeatures(type) {
  if (!type || type.all_features) return ALL;
  const on = new Set(JSON.parse(type.features).filter((k) => KEYS.has(k)));
  return ALL.filter((k) => on.has(k) && (!FEATURES.find((f) => f.key === k).requires || on.has(FEATURES.find((f) => f.key === k).requires)));
}

/** The parts of Trackr a person has. */
export function featuresOf(user) {
  if (!user) return [];
  if (user.role === 'admin' || user.kind === 'app') return ALL;
  return typeFeatures(userTypeOf(user));
}
export const hasFeature = (user, key) => featuresOf(user).includes(key);

/** The signed-in person as the web app needs them: with their parts of Trackr, so it only loads those. */
export function serializeMe(user) {
  const type = userTypeOf(user);
  return {
    ...serializeUser(user), emailNotifications: !!user.email_notifications, emailDigest: !!user.email_digest, language: user.language ?? 'en', theme: user.theme ?? 'system',
    features: featuresOf(user), userType: type ? { id: String(type.id), name: type.name } : null,
  };
}

const LABEL = Object.fromEntries(FEATURES.map((f) => [f.key, f.label]));
/** Route guard: refuses people whose user type doesn't include the part. */
export const requireFeature = (key) => (req, _res, next) => {
  if (!hasFeature(req.user, key)) throw new HttpError(403, `${LABEL[key]} isn't available to you. An administrator can change your user type.`);
  next();
};

function serializeType(t) {
  return {
    id: String(t.id), name: t.name, description: t.description, allFeatures: !!t.all_features,
    features: t.all_features ? ALL : JSON.parse(t.features).filter((k) => KEYS.has(k)),
    effectiveFeatures: typeFeatures(t), isDefault: !!t.is_default,
    userCount: t.is_default
      ? db.prepare("SELECT COUNT(*) n FROM users WHERE kind = 'person' AND (user_type_id = ? OR user_type_id IS NULL)").get(t.id).n
      : db.prepare("SELECT COUNT(*) n FROM users WHERE kind = 'person' AND user_type_id = ?").get(t.id).n,
  };
}

/** A user type id from a request ('' or null: the default type). */
export function parseUserTypeId(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const t = db.prepare('SELECT id FROM user_types WHERE id = ?').get(Number(value));
  if (!t) throw new HttpError(400, 'That user type does not exist.');
  return t.id;
}

export const userTypesApi = Router();
userTypesApi.use(authenticate, requireAdmin);

userTypesApi.get('/', (_req, res) => {
  res.json({ features: FEATURES, types: db.prepare('SELECT * FROM user_types ORDER BY is_default DESC, name COLLATE NOCASE').all().map(serializeType) });
});

function readBody(b, current) {
  const errors = {};
  const name = String(b.name ?? current?.name ?? '').trim();
  if (!name) errors.name = 'Give the user type a name.';
  else if (name.length > 60) errors.name = 'Keep the name under 60 characters.';
  else if (db.prepare('SELECT 1 FROM user_types WHERE name = ? AND id != ?').get(name, current?.id ?? -1)) errors.name = 'Another user type has this name.';
  const allFeatures = b.allFeatures !== undefined ? !!b.allFeatures : !!current?.all_features;
  const features = b.features !== undefined ? b.features : (current ? JSON.parse(current.features) : []);
  if (!Array.isArray(features) || features.some((k) => !KEYS.has(k))) errors.features = 'Unknown part of Trackr.';
  if (Object.keys(errors).length) throw new HttpError(400, '', errors);
  return { name, description: String(b.description ?? current?.description ?? '').trim().slice(0, 300), allFeatures, features: [...new Set(features)] };
}

userTypesApi.post('/', (req, res) => {
  const v = readBody(req.body ?? {});
  const id = db.prepare('INSERT INTO user_types (name, description, all_features, features) VALUES (?, ?, ?, ?)')
    .run(v.name, v.description, v.allFeatures ? 1 : 0, JSON.stringify(v.features)).lastInsertRowid;
  if (req.body?.isDefault) makeDefault(id);
  res.status(201).json(serializeType(db.prepare('SELECT * FROM user_types WHERE id = ?').get(id)));
});

function makeDefault(id) {
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE user_types SET is_default = 0').run();
    db.prepare('UPDATE user_types SET is_default = 1 WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const getType = (id) => {
  const t = db.prepare('SELECT * FROM user_types WHERE id = ?').get(Number(id));
  if (!t) throw new HttpError(404, 'User type not found.');
  return t;
};

userTypesApi.put('/:id', (req, res) => {
  const t = getType(req.params.id);
  const v = readBody(req.body ?? {}, t);
  db.prepare('UPDATE user_types SET name = ?, description = ?, all_features = ?, features = ? WHERE id = ?')
    .run(v.name, v.description, v.allFeatures ? 1 : 0, JSON.stringify(v.features), t.id);
  if (req.body?.isDefault && !t.is_default) makeDefault(t.id);
  res.json(serializeType(getType(t.id)));
});

// its people get the default type
userTypesApi.delete('/:id', (req, res) => {
  const t = getType(req.params.id);
  if (t.is_default) throw new HttpError(400, 'The default user type cannot be deleted. Make another one the default first.');
  db.prepare('UPDATE users SET user_type_id = NULL WHERE user_type_id = ?').run(t.id);
  db.prepare('DELETE FROM user_types WHERE id = ?').run(t.id);
  res.status(204).end();
});
