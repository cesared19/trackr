// Confluence's REST API on Trackr Docs, at the same paths as Confluence Cloud (site/wiki/...): tools that talk to
// Confluence (co-bord, scripts, CI) work with Trackr's address, the person's email and a Trackr API token.
//   v1  /wiki/rest/api/content, /content/{id}/child/attachment, /content/{id}/label, /search?cql=, /space, /user/current
//   v2  /wiki/api/v2/pages, /pages/{id}, /spaces, /pages/{id}/children|attachments|labels|versions|footer-comments
// Bodies are Confluence storage format (XHTML with ac:/ri: macros), turned into Trackr's page HTML and back (docsHtml.js).
import { Router } from 'express';
import fs from 'node:fs';
import { db, HttpError } from '../db.js';
import { authenticate } from '../auth.js';
import { requireFeature, hasFeature } from '../userTypes.js';
import crypto from 'node:crypto';
import { runAs } from '../viewer.js';
import { serializeUser, publicUrl } from '../issues.js';
import * as docs from '../docs.js';
import { fromStorage, toStorage, excerpt, sanitizeBody } from '../docsHtml.js';
import { receiveFiles, sendDocFile } from './docs.js';

const base = () => `${publicUrl()}/wiki`;
const slug = (t) => encodeURIComponent(String(t).replace(/\s+/g, '+'));
const webui = (p, spaceKey) => `/spaces/${spaceKey}/pages/${p.id}/${slug(p.title)}`;
const spaceKeyOf = (spaceId) => db.prepare('SELECT key FROM doc_spaces WHERE id = ?').get(spaceId)?.key;
const knownUser = (id) => {
  const u = serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
  return u ? { type: 'known', accountId: u.accountId, accountType: 'atlassian', email: u.emailAddress, publicName: u.displayName, displayName: u.displayName, profilePicture: { path: u.avatarUrls['48x48'], width: 48, height: 48, isDefault: false } } : { type: 'anonymous' };
};

/** Confluence storage (or plain HTML from "editor"/"view") as Trackr page HTML, for a page with this id. */
const incomingBody = (value, spaceId) => (pageId) => fromStorage(value ?? '', {
  pageId,
  findPage: (title, key) => {
    const sid = key ? db.prepare('SELECT id FROM doc_spaces WHERE key = ?').get(key)?.id : spaceId;
    return db.prepare("SELECT id FROM doc_pages WHERE space_id = ? AND title = ? COLLATE NOCASE AND status = 'current'").get(sid, title)?.id ?? null;
  },
});
function bodyIn(body, representation) {
  if (!body) return undefined;
  const rep = representation ?? body.representation ?? (body.storage ? 'storage' : body.editor ? 'editor' : body.view ? 'view' : null);
  const value = body.value ?? body[rep]?.value;
  if (rep === 'atlas_doc_format' || rep === 'wiki') throw new HttpError(400, `Trackr Docs takes page bodies in storage format, not ${rep}.`);
  return value ?? '';
}

// ---------- shapes ----------
function spaceV1(s) {
  return {
    id: s.id, key: s.key, name: s.name, type: 'global', status: s.archived ? 'archived' : 'current',
    description: { plain: { value: s.description, representation: 'plain' } },
    homepage: s.home_page_id ? { id: String(s.home_page_id), type: 'page', title: db.prepare('SELECT title FROM doc_pages WHERE id = ?').get(s.home_page_id)?.title } : undefined,
    _links: { webui: `/spaces/${s.key}`, self: `${base()}/rest/api/space/${s.key}` },
  };
}
function spaceV2(s) {
  return {
    id: String(s.id), key: s.key, name: s.name, type: 'global', status: s.archived ? 'archived' : 'current',
    authorId: String(s.created_by ?? ''), createdAt: s.created_at, homepageId: s.home_page_id ? String(s.home_page_id) : null,
    description: { plain: { value: s.description, representation: 'plain' } },
    _links: { webui: `/spaces/${s.key}`, base: base() },
  };
}
function contentV1(p, expand = '') {
  const want = (k) => expand.split(',').some((e) => e === k || e.startsWith(`${k}.`));
  const space = db.prepare('SELECT * FROM doc_spaces WHERE id = ?').get(p.space_id);
  const v = db.prepare('SELECT * FROM doc_page_versions WHERE page_id = ? AND version = ?').get(p.id, p.version);
  const out = {
    id: String(p.id), type: p.kind ?? 'page', status: p.status, title: p.title,
    space: spaceV1(space),
    version: { by: knownUser(p.updated_by), when: p.updated_at, number: p.version, message: v?.message ?? '', minorEdit: !!v?.minor },
    history: { latest: true, createdBy: knownUser(p.created_by), createdDate: p.created_at },
    _links: { webui: webui(p, space.key), edit: `/pages/resumedraft.action?draftId=${p.id}`, tinyui: `/x/${p.id}`, self: `${base()}/rest/api/content/${p.id}`, base: base(), context: '/wiki' },
    _expandable: { children: `/rest/api/content/${p.id}/child`, ancestors: '', body: '', metadata: '' },
  };
  if (want('body')) {
    out.body = {
      storage: { value: toStorage(p.body), representation: 'storage' },
      view: { value: p.body, representation: 'view' },
      export_view: { value: p.body, representation: 'export_view' },
    };
  }
  if (want('ancestors')) out.ancestors = docs.ancestorsOf(p).reverse().map((a) => ({ id: String(a.id), type: 'page', status: a.status, title: a.title }));
  if (want('metadata.labels') || want('metadata')) {
    const labels = db.prepare('SELECT label FROM doc_labels WHERE page_id = ? ORDER BY label').all(p.id);
    out.metadata = { labels: { results: labels.map((l) => ({ prefix: 'global', name: l.label, id: l.label, label: l.label })), size: labels.length } };
  }
  if (want('children.page') || want('children')) {
    const kids = db.prepare("SELECT * FROM doc_pages WHERE parent_id = ? AND status = 'current' ORDER BY position").all(p.id);
    out.children = { page: { results: kids.map((k) => ({ id: String(k.id), type: 'page', status: k.status, title: k.title })), size: kids.length } };
  }
  return out;
}
function pageV2(p, bodyFormat) {
  const v = db.prepare('SELECT * FROM doc_page_versions WHERE page_id = ? AND version = ?').get(p.id, p.version);
  const out = {
    id: String(p.id), status: p.status, title: p.title, spaceId: String(p.space_id),
    parentId: p.parent_id ? String(p.parent_id) : null, parentType: p.parent_id ? 'page' : null, position: p.position,
    authorId: String(p.created_by ?? ''), ownerId: String(p.created_by ?? ''), createdAt: p.created_at,
    version: { number: p.version, message: v?.message ?? '', minorEdit: !!v?.minor, authorId: String(p.updated_by ?? ''), createdAt: p.updated_at },
    body: {},
    _links: { webui: webui(p, spaceKeyOf(p.space_id)), editui: `/pages/resumedraft.action?draftId=${p.id}`, tinyui: `/x/${p.id}`, base: base() },
  };
  if (bodyFormat === 'storage') out.body.storage = { representation: 'storage', value: toStorage(p.body) };
  if (bodyFormat === 'view' || bodyFormat === 'export_view') out.body[bodyFormat] = { representation: bodyFormat, value: p.body };
  return out;
}
function attachmentV1(a, p) {
  return {
    id: `att${a.id}`, type: 'attachment', status: 'current', title: a.filename,
    version: { number: a.version, when: a.updated_at, by: knownUser(a.author_id), message: a.comment },
    container: { id: String(p.id), type: 'page', title: p.title },
    metadata: { mediaType: a.mime_type, comment: a.comment },
    extensions: { mediaType: a.mime_type, fileSize: a.size, comment: a.comment },
    _links: { download: `/download/attachments/${p.id}/${encodeURIComponent(a.filename)}?version=${a.version}`, webui: `${webui(p, spaceKeyOf(p.space_id))}?preview=${encodeURIComponent(a.filename)}`, self: `${base()}/rest/api/content/att${a.id}` },
  };
}
const attachmentV2 = (a, p) => ({
  id: `att${a.id}`, status: 'current', title: a.filename, pageId: String(p.id), mediaType: a.mime_type, fileSize: a.size, comment: a.comment, createdAt: a.created_at,
  version: { number: a.version, createdAt: a.updated_at, authorId: String(a.author_id ?? '') },
  downloadLink: `/download/attachments/${p.id}/${encodeURIComponent(a.filename)}?version=${a.version}`,
  _links: { download: `/download/attachments/${p.id}/${encodeURIComponent(a.filename)}`, base: base() },
});
const commentV1 = (c, p) => ({
  id: String(c.id), type: 'comment', status: 'current', title: `Re: ${p.title}`,
  container: { id: String(p.id), type: 'page', title: p.title },
  body: { storage: { value: `<p>${String(c.body).replace(/[&<>]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[x]).replace(/\n/g, '<br/>')}</p>`, representation: 'storage' } },
  version: { number: 1, when: c.updated_at, by: knownUser(c.author_id) },
  extensions: c.quote != null ? { location: 'inline', inlineProperties: { originalSelection: c.quote }, resolution: { status: c.resolved ? 'resolved' : 'open' } } : { location: 'footer' },
  _links: { webui: `${webui(p, spaceKeyOf(p.space_id))}?focusedCommentId=${c.id}` },
});

const pageRows = (user, where = "status = 'current'", args = []) => db.prepare(`SELECT * FROM doc_pages WHERE ${where} ORDER BY id`).all(...args).filter((p) => docs.canView(user, p));
const paged = (items, start, limit) => items.slice(start, start + limit);
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);

// ---------- CQL (the common part: type, space, title, text, label, ancestor/parent, id, creator, lastmodified; AND/OR/NOT; ORDER BY) ----------
function tokenize(cql) {
  const out = [];
  const re = /\s*(?:("(?:[^"\\]|\\.)*")|('(?:[^'\\]|\\.)*')|(!=|>=|<=|!~|[=~<>(),])|([^\s=~<>!(),"']+))/gy;
  let m;
  while ((m = re.exec(cql)) && m[0].trim() !== '') {
    if (m[1] || m[2]) out.push({ t: 'str', v: (m[1] ?? m[2]).slice(1, -1).replace(/\\(.)/g, '$1') });
    else if (m[3]) out.push({ t: 'op', v: m[3] });
    else out.push({ t: 'word', v: m[4] });
  }
  return out;
}
export function compileCql(cql, user) {
  const [query, orderPart] = String(cql ?? '').split(/\border\s+by\b/i);
  const toks = tokenize(query.trim());
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  const word = (w) => peek()?.t === 'word' && peek().v.toLowerCase() === w;
  const value = () => {
    const t = next();
    if (!t) throw new HttpError(400, 'CQL: a value is missing.');
    if (t.t === 'word' && peek()?.v === '(') { // functions: currentUser(), now("-7d")
      next(); const args = [];
      while (peek() && peek().v !== ')') { const a = next(); if (a.v !== ',') args.push(a.v); }
      next();
      return { fn: t.v.toLowerCase(), args };
    }
    return t.v;
  };
  const resolve = (v) => {
    if (v?.fn === 'currentuser') return String(user.id);
    if (v?.fn === 'now') {
      const m = /^([+-]?\d+)([dwhmy])$/.exec(v.args[0] ?? '0d') ?? [];
      const ms = { m: 6e4, h: 36e5, d: 864e5, w: 6048e5, y: 31536e6 }[m[2]] ?? 0;
      return new Date(Date.now() + Number(m[1] ?? 0) * ms).toISOString();
    }
    if (v?.fn === 'startofday') { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }
    return v;
  };
  const clause = () => {
    if (word('not')) { next(); const c = clause(); return (p) => !c(p); }
    if (peek()?.v === '(') { next(); const e = expr(); if (next()?.v !== ')') throw new HttpError(400, 'CQL: a ) is missing.'); return e; }
    const field = next()?.v?.toLowerCase();
    if (!field) throw new HttpError(400, 'CQL: a clause is missing.');
    let op = next()?.v?.toLowerCase();
    if (op === 'not' && word('in')) { next(); op = 'not in'; }
    let vals;
    if (op === 'in' || op === 'not in') {
      if (next()?.v !== '(') throw new HttpError(400, 'CQL: IN needs a list in brackets.');
      vals = [];
      while (peek() && peek().v !== ')') { const v = value(); if (v !== ',') vals.push(resolve(v)); }
      next();
    } else vals = [resolve(value())];
    const lower = vals.map((v) => String(v).toLowerCase());
    const match = (actual) => {
      const a = String(actual ?? '').toLowerCase();
      if (op === '=' || op === 'in') return lower.includes(a);
      if (op === '!=' || op === 'not in') return !lower.includes(a);
      if (op === '>' || op === '>=' || op === '<' || op === '<=') {
        const x = Date.parse(actual) || Number(actual); const y = Date.parse(vals[0]) || Number(vals[0]);
        return op === '>' ? x > y : op === '>=' ? x >= y : op === '<' ? x < y : x <= y;
      }
      throw new HttpError(400, `CQL: ${op} isn't supported for ${field}.`);
    };
    const contains = (actual) => {
      const words = lower[0].replace(/[*?]/g, ' ').split(/\s+/).filter(Boolean);
      const a = String(actual ?? '').toLowerCase();
      const hit = words.every((w) => a.includes(w));
      return op === '!~' ? !hit : hit;
    };
    switch (field) {
      case 'type': return (p) => match(p.kind ?? 'page');
      case 'space': case 'space.key': return (p) => match(spaceKeyOf(p.space_id));
      case 'space.id': return (p) => match(p.space_id);
      case 'id': case 'content': return (p) => match(p.id);
      case 'title': return op === '~' || op === '!~' ? (p) => contains(p.title) : (p) => match(p.title);
      case 'text': case 'siteSearch'.toLowerCase(): {
        const ids = new Set(docs.searchPages({ q: vals[0], limit: 10000 }, user).results.map((r) => Number(r.id)));
        return (p) => (op === '!~' ? !ids.has(p.id) : ids.has(p.id));
      }
      case 'label': return (p) => {
        const labels = db.prepare('SELECT label FROM doc_labels WHERE page_id = ?').all(p.id).map((r) => r.label);
        if (op === '!=' || op === 'not in') return !labels.some((l) => lower.includes(l));
        return labels.some((l) => lower.includes(l));
      };
      case 'parent': return (p) => match(p.parent_id);
      case 'ancestor': return (p) => { const anc = docs.ancestorsOf(p).map((a) => String(a.id)); return op === '=' || op === 'in' ? anc.some((a) => lower.includes(a)) : !anc.some((a) => lower.includes(a)); };
      case 'creator': return (p) => match(p.created_by);
      case 'contributor': return (p) => match(p.updated_by) || match(p.created_by);
      case 'lastmodified': case 'lastmodifieddate': return (p) => match(p.updated_at);
      case 'created': return (p) => match(p.created_at);
      default: throw new HttpError(400, `CQL: Trackr Docs can't search by ${field} yet.`);
    }
  };
  const and = () => {
    let left = clause();
    while (word('and')) { next(); const r = clause(); const l = left; left = (p) => l(p) && r(p); }
    return left;
  };
  function expr() {
    let left = and();
    while (word('or')) { next(); const r = and(); const l = left; left = (p) => l(p) || r(p); }
    return left;
  }
  const filter = toks.length ? expr() : () => true;
  if (i < toks.length) throw new HttpError(400, `CQL: didn't expect "${toks[i].v}".`);
  const sorts = (orderPart ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).map((s) => {
    const [f, dir] = s.split(/\s+/);
    const key = { lastmodified: 'updated_at', lastmodifieddate: 'updated_at', created: 'created_at', title: 'title', id: 'id' }[f];
    if (!key) throw new HttpError(400, `CQL: can't order by ${f}.`);
    return { key, desc: dir === 'desc' };
  });
  const sort = (a, b) => {
    for (const s of sorts) {
      const x = a[s.key]; const y = b[s.key];
      const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: 'base' });
      if (c) return s.desc ? -c : c;
    }
    return 0;
  };
  return { filter, sort: sorts.length ? sort : null };
}
function cqlPages(cql, user) {
  const { filter, sort } = compileCql(cql, user);
  const rows = pageRows(user).filter(filter);
  return sort ? rows.sort(sort) : rows.sort((a, b) => String(b.updated_at).localeCompare(a.updated_at));
}

// ---------- v1 ----------
export const wikiV1 = Router();
wikiV1.use(authenticate, requireFeature('docs'));

wikiV1.get('/user/current', (req, res) => res.json(knownUser(req.user.id)));
wikiV1.get('/user', (req, res) => res.json(knownUser(Number(req.query.accountId))));

wikiV1.get('/space', (req, res) => {
  const keys = [].concat(req.query.spaceKey ?? []).flatMap((k) => String(k).split(','));
  let rows = db.prepare('SELECT * FROM doc_spaces ORDER BY key').all().filter((s) => docs.canViewSpace(req.user, s));
  if (keys.length) rows = rows.filter((s) => keys.some((k) => k.toLowerCase() === s.key.toLowerCase()));
  const start = num(req.query.start, 0); const limit = num(req.query.limit, 25);
  res.json({ results: paged(rows, start, limit).map(spaceV1), start, limit, size: Math.min(limit, Math.max(0, rows.length - start)), _links: { base: base() } });
});
wikiV1.get('/space/:key', (req, res) => res.json(spaceV1(docs.viewableSpace(req.params.key, req.user))));
wikiV1.post('/space', (req, res) => {
  const b = req.body ?? {};
  res.json(spaceV1(docs.createSpace({ key: b.key, name: b.name, description: b.description?.plain?.value ?? '' }, req.user)));
});
wikiV1.get('/space/:key/content', (req, res) => {
  const s = docs.viewableSpace(req.params.key, req.user);
  const start = num(req.query.start, 0); const limit = num(req.query.limit, 25);
  const of = (kind) => {
    const rows = pageRows(req.user, "space_id = ? AND status = 'current' AND kind = ?", [s.id, kind]);
    return { results: paged(rows, start, limit).map((p) => contentV1(p, req.query.expand ?? '')), start, limit, size: rows.length };
  };
  res.json({ page: of('page'), blogpost: of('blogpost') });
});

wikiV1.get('/content', (req, res) => {
  const { spaceKey, title, type = 'page', status = 'current', expand = '' } = req.query;
  if (type !== 'page' && type !== 'blogpost') return res.json({ results: [], start: 0, limit: 25, size: 0 });
  let rows = pageRows(req.user, 'status = ? AND kind = ?', [status, type]);
  if (spaceKey) { const s = docs.viewableSpace(spaceKey, req.user); rows = rows.filter((p) => p.space_id === s.id); }
  if (title) rows = rows.filter((p) => p.title.toLowerCase() === String(title).toLowerCase());
  const start = num(req.query.start, 0); const limit = num(req.query.limit, 25);
  res.json({ results: paged(rows, start, limit).map((p) => contentV1(p, expand)), start, limit, size: Math.min(limit, Math.max(0, rows.length - start)), _links: { base: base() } });
});
wikiV1.get('/content/search', (req, res) => {
  const rows = cqlPages(req.query.cql, req.user);
  const start = num(req.query.start, 0); const limit = num(req.query.limit, 25);
  res.json({ results: paged(rows, start, limit).map((p) => contentV1(p, req.query.expand ?? '')), start, limit, size: Math.min(limit, Math.max(0, rows.length - start)), totalSize: rows.length, cqlQuery: req.query.cql, _links: { base: base() } });
});
wikiV1.get('/search', (req, res) => {
  const cql = String(req.query.cql ?? '');
  const start = num(req.query.start, 0); const limit = num(req.query.limit, 25);
  if (/\btype\s*=\s*"?space"?/i.test(cql)) {
    const spaces = db.prepare('SELECT * FROM doc_spaces ORDER BY name').all().filter((s) => docs.canViewSpace(req.user, s));
    return res.json({ results: paged(spaces, start, limit).map((s) => ({ space: spaceV1(s), title: s.name, excerpt: s.description, url: `/spaces/${s.key}`, entityType: 'space', lastModified: s.updated_at })), start, limit, size: spaces.length, totalSize: spaces.length, cqlQuery: cql, _links: { base: base() } });
  }
  const rows = cqlPages(cql, req.user);
  res.json({
    results: paged(rows, start, limit).map((p) => {
      const key = spaceKeyOf(p.space_id);
      return {
        content: { id: String(p.id), type: p.kind ?? 'page', status: p.status, title: p.title, _links: { webui: webui(p, key), self: `${base()}/rest/api/content/${p.id}` } },
        title: p.title, excerpt: excerpt(p.body, 200), url: webui(p, key), entityType: 'content',
        resultGlobalContainer: { title: db.prepare('SELECT name FROM doc_spaces WHERE id = ?').get(p.space_id)?.name, displayUrl: `/spaces/${key}` },
        lastModified: p.updated_at, friendlyLastModified: p.updated_at,
      };
    }),
    start, limit, size: Math.min(limit, Math.max(0, rows.length - start)), totalSize: rows.length, cqlQuery: cql, _links: { base: base() },
  });
});

// Confluence's page analytics: how many views, and how many different people, optionally since a date
wikiV1.get(['/analytics/content/:id/views', '/analytics/content/:id/viewers'], (req, res) => {
  req.params.what = req.path.endsWith('/viewers') ? 'viewers' : 'views';
  const p = docs.viewablePage(req.params.id, req.user);
  const since = req.query.fromDate ? String(req.query.fromDate).slice(0, 10) : '0000';
  const r = db.prepare('SELECT COALESCE(SUM(count),0) views, COUNT(DISTINCT user_id) viewers FROM doc_view_days WHERE page_id = ? AND day >= ?').get(p.id, since);
  // views from before per-day counting began are in the running totals
  const all = db.prepare('SELECT COALESCE(SUM(count),0) views, COUNT(*) viewers FROM doc_views WHERE page_id = ?').get(p.id);
  const n = req.query.fromDate ? r[req.params.what] : Math.max(r[req.params.what], all[req.params.what]);
  res.json({ id: Number(p.id), count: n });
});
wikiV1.get('/content/:id', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  if (req.query.version && Number(req.query.version) !== p.version) {
    const v = docs.pageVersion(p.id, req.query.version, req.user);
    return res.json(contentV1({ ...p, title: v.title, body: v.body, version: v.number }, req.query.expand ?? ''));
  }
  res.json(contentV1(p, req.query.expand ?? 'body.storage,version,space'));
});

wikiV1.post('/content', (req, res) => {
  const b = req.body ?? {};
  if (b.type === 'comment') {
    const pageId = b.container?.id;
    const text = String(bodyIn(b.body) ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p>/gi, '\n\n').replace(/<[^>]+>/g, '').trim();
    const c = docs.addPageComment(pageId, { body: text, parentId: b.ancestors?.at(-1)?.id }, req.user);
    const p = docs.getPageRow(pageId);
    return res.json(commentV1(db.prepare('SELECT * FROM doc_comments WHERE id = ?').get(Number(c.id)), p));
  }
  if (b.type && !['page', 'blogpost'].includes(b.type)) throw new HttpError(400, `Trackr Docs has pages and blog posts, not ${b.type}s.`);
  const s = docs.viewableSpace(b.space?.key ?? b.space?.id ?? '', req.user);
  const parentId = b.ancestors?.at(-1)?.id;
  const value = bodyIn(b.body);
  const page = docs.createPage({ spaceId: s.id, parentId, title: b.title, status: b.status === 'draft' ? 'draft' : 'current', body: incomingBody(value, s.id), kind: b.type === 'blogpost' ? 'blogpost' : 'page' }, req.user);
  res.json(contentV1(docs.getPageRow(page.id), 'body.storage,version,space,ancestors'));
});

wikiV1.put('/content/:id', (req, res) => {
  const b = req.body ?? {};
  const p = docs.editablePage(req.params.id, req.user);
  if (!b.version?.number) throw new HttpError(400, 'Send version.number: the current version plus one.');
  const value = bodyIn(b.body);
  const parentId = b.ancestors?.at(-1)?.id;
  if (parentId && String(parentId) !== String(p.parent_id)) docs.movePage(p.id, { parentId }, req.user);
  docs.updatePage(p.id, {
    title: b.title ?? p.title,
    body: value !== undefined ? incomingBody(value, p.space_id)(p.id) : undefined,
    version: b.version.number, message: b.version.message, minorEdit: b.version.minorEdit,
    status: b.status === 'current' || b.status === 'draft' ? b.status : undefined,
  }, req.user);
  res.json(contentV1(docs.getPageRow(p.id), 'body.storage,version,space,ancestors'));
});

wikiV1.delete('/content/:id', (req, res) => {
  const p = docs.getPageRow(req.params.id);
  if (req.query.status === 'trashed' || p.status === 'trashed') docs.purgePage(p.id, req.user);
  else docs.trashPage(p.id, req.user);
  res.status(204).end();
});

wikiV1.get('/content/:id/child', (req, res) => {
  const kids = docs.childrenOf(req.params.id, req.user).map((k) => contentV1(docs.getPageRow(k.id), ''));
  res.json({ page: { results: kids, start: 0, limit: kids.length, size: kids.length } });
});
wikiV1.get('/content/:id/child/page', (req, res) => {
  const kids = docs.childrenOf(req.params.id, req.user).map((k) => contentV1(docs.getPageRow(k.id), req.query.expand ?? ''));
  const start = num(req.query.start, 0); const limit = num(req.query.limit, 25);
  res.json({ results: paged(kids, start, limit), start, limit, size: Math.min(limit, Math.max(0, kids.length - start)) });
});
wikiV1.get('/content/:id/child/comment', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  const rows = db.prepare('SELECT * FROM doc_comments WHERE page_id = ? ORDER BY created_at').all(p.id);
  res.json({ results: rows.map((c) => commentV1(c, p)), start: 0, limit: rows.length, size: rows.length });
});
wikiV1.get('/content/:id/history', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  res.json({ latest: true, createdBy: knownUser(p.created_by), createdDate: p.created_at, lastUpdated: { by: knownUser(p.updated_by), when: p.updated_at, number: p.version } });
});
wikiV1.get('/content/:id/version', (req, res) => {
  const vs = docs.pageVersions(req.params.id, req.user);
  res.json({ results: vs.map((v) => ({ by: knownUser(Number(v.by?.accountId)), when: v.when, number: v.number, message: v.message, minorEdit: v.minorEdit })), size: vs.length });
});

// attachments: GET lists (?filename=), POST adds (a name the page has is refused), PUT adds or updates
wikiV1.get('/content/:id/child/attachment', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  let rows = db.prepare('SELECT * FROM doc_attachments WHERE page_id = ? ORDER BY filename').all(p.id);
  if (req.query.filename) rows = rows.filter((a) => a.filename === req.query.filename);
  res.json({ results: rows.map((a) => attachmentV1(a, p)), start: 0, limit: 50, size: rows.length });
});
const uploadAttachment = (replace) => async (req, res, next) => {
  try {
    const p = docs.editablePage(req.params.id, req.user);
    const files = await receiveFiles(req, res);
    if (!files.length) throw new HttpError(400, 'Send the file in the multipart field "file".');
    if (!replace) {
      for (const f of files) {
        const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
        if (db.prepare('SELECT 1 FROM doc_attachments WHERE page_id = ? AND filename = ?').get(p.id, name)) {
          throw new HttpError(400, 'Cannot add a new attachment with same file name as an existing attachment: ' + name);
        }
      }
    }
    const saved = docs.addAttachments(p.id, files, req.user, { comment: req.body?.comment });
    res.json({ results: saved.map((a) => attachmentV1(db.prepare('SELECT * FROM doc_attachments WHERE id = ?').get(Number(a.id)), p)), size: saved.length });
  } catch (e) {
    for (const f of req.files ?? []) fs.rm(f.path, { force: true }, () => {});
    next(e);
  }
};
wikiV1.post('/content/:id/child/attachment', uploadAttachment(false));
wikiV1.put('/content/:id/child/attachment', uploadAttachment(true));
wikiV1.get('/content/:id/label', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  const labels = db.prepare('SELECT label FROM doc_labels WHERE page_id = ? ORDER BY label').all(p.id);
  res.json({ results: labels.map((l) => ({ prefix: 'global', name: l.label, id: l.label, label: l.label })), start: 0, limit: 200, size: labels.length });
});
wikiV1.post('/content/:id/label', (req, res) => {
  const list = [].concat(req.body ?? []).map((l) => (typeof l === 'string' ? l : l.name));
  const labels = docs.addLabels(req.params.id, list, req.user);
  res.json({ results: labels.map((l) => ({ prefix: 'global', name: l, id: l, label: l })), start: 0, limit: 200, size: labels.length });
});
const removeLabel = (req, res) => {
  const p = docs.editablePage(req.params.id, req.user);
  const name = docs.normLabel(req.params.label ?? req.query.name);
  db.prepare('DELETE FROM doc_labels WHERE page_id = ? AND label = ?').run(p.id, name);
  res.status(204).end();
};
wikiV1.delete('/content/:id/label/:label', removeLabel);
wikiV1.delete('/content/:id/label', removeLabel);

// ---------- v2 ----------
export const wikiV2 = Router();
wikiV2.use(authenticate, requireFeature('docs'));
const cursorPage = (req, items, map) => {
  const limit = Math.min(num(req.query.limit, 25), 250);
  const start = req.query.cursor ? Number(Buffer.from(String(req.query.cursor), 'base64url').toString()) || 0 : 0;
  const slice = items.slice(start, start + limit);
  const next = start + limit < items.length ? Buffer.from(String(start + limit)).toString('base64url') : null;
  const out = { results: slice.map(map), _links: { base: base() } };
  if (next) {
    const q = new URLSearchParams({ ...req.query, cursor: next });
    out._links.next = `/wiki/api/v2${req.path}?${q}`;
  }
  return out;
};
const list = (v) => [].concat(v ?? []).flatMap((x) => String(x).split(',')).filter(Boolean);

wikiV2.get('/spaces', (req, res) => {
  const keys = list(req.query.keys).map((k) => k.toLowerCase());
  const ids = list(req.query.ids);
  let rows = db.prepare('SELECT * FROM doc_spaces ORDER BY key').all().filter((s) => docs.canViewSpace(req.user, s));
  if (keys.length) rows = rows.filter((s) => keys.includes(s.key.toLowerCase()));
  if (ids.length) rows = rows.filter((s) => ids.includes(String(s.id)));
  res.json(cursorPage(req, rows, spaceV2));
});
wikiV2.get('/spaces/:id', (req, res) => res.json(spaceV2(docs.viewableSpace(req.params.id, req.user))));
wikiV2.get('/spaces/:id/pages', (req, res) => {
  const s = docs.viewableSpace(req.params.id, req.user);
  res.json(cursorPage(req, pageRows(req.user, "space_id = ? AND status = 'current' AND kind = 'page'", [s.id]), (p) => pageV2(p, req.query['body-format'])));
});
wikiV2.get('/spaces/:id/blogposts', (req, res) => {
  const s = docs.viewableSpace(req.params.id, req.user);
  res.json(cursorPage(req, pageRows(req.user, "space_id = ? AND status = 'current' AND kind = 'blogpost'", [s.id]).reverse(), (p) => pageV2(p, req.query['body-format'])));
});

wikiV2.get(['/pages', '/blogposts'], (req, res) => {
  const spaceIds = list(req.query['space-id']);
  const ids = list(req.query.id);
  const statuses = list(req.query.status);
  let rows = pageRows(req.user, `kind = ${req.path.startsWith('/blogposts') ? "'blogpost'" : "'page'"} AND ${statuses.length ? `status IN (${statuses.map(() => '?').join(',')})` : "status = 'current'"}`, statuses);
  if (spaceIds.length) rows = rows.filter((p) => spaceIds.includes(String(p.space_id)));
  if (ids.length) rows = rows.filter((p) => ids.includes(String(p.id)));
  if (req.query.title) rows = rows.filter((p) => p.title.toLowerCase() === String(req.query.title).toLowerCase());
  res.json(cursorPage(req, rows, (p) => pageV2(p, req.query['body-format'])));
});
wikiV2.get(['/pages/:id', '/blogposts/:id'], (req, res) => {
  let p = docs.viewablePage(req.params.id, req.user);
  if (req.query.version && Number(req.query.version) !== p.version) {
    const v = docs.pageVersion(p.id, req.query.version, req.user);
    p = { ...p, title: v.title, body: v.body, version: v.number };
  }
  res.json(pageV2(p, req.query['body-format']));
});
wikiV2.post(['/pages', '/blogposts'], (req, res) => {
  const b = req.body ?? {};
  const s = docs.viewableSpace(b.spaceId ?? '', req.user);
  const value = bodyIn(b.body);
  const kind = req.path.startsWith('/blogposts') ? 'blogpost' : 'page';
  const page = docs.createPage({ spaceId: s.id, parentId: b.parentId, title: b.title, status: b.status === 'draft' ? 'draft' : 'current', body: incomingBody(value, s.id), kind }, req.user);
  res.json(pageV2(docs.getPageRow(page.id), 'storage'));
});
wikiV2.put(['/pages/:id', '/blogposts/:id'], (req, res) => {
  const b = req.body ?? {};
  const p = docs.editablePage(req.params.id, req.user);
  if (!b.version?.number) throw new HttpError(400, 'Send version.number: the current version plus one.');
  if (b.parentId && String(b.parentId) !== String(p.parent_id)) docs.movePage(p.id, { parentId: b.parentId }, req.user);
  if (b.spaceId && String(b.spaceId) !== String(p.space_id)) docs.movePage(p.id, { spaceKey: docs.viewableSpace(b.spaceId, req.user).key }, req.user);
  const value = bodyIn(b.body);
  docs.updatePage(p.id, {
    title: b.title ?? p.title,
    body: value !== undefined ? incomingBody(value, p.space_id)(p.id) : undefined,
    version: b.version.number, message: b.version.message, minorEdit: b.version.minorEdit,
    status: b.status === 'current' || b.status === 'draft' ? b.status : undefined,
  }, req.user);
  res.json(pageV2(docs.getPageRow(p.id), 'storage'));
});
wikiV2.delete(['/pages/:id', '/blogposts/:id'], (req, res) => {
  const p = docs.getPageRow(req.params.id);
  if (req.query.purge === 'true' || p.status === 'trashed') docs.purgePage(p.id, req.user, { force: p.status === 'draft' });
  else docs.trashPage(p.id, req.user);
  res.status(204).end();
});
wikiV2.get('/pages/:id/children', (req, res) => {
  const kids = docs.childrenOf(req.params.id, req.user).map((k) => docs.getPageRow(k.id));
  res.json(cursorPage(req, kids, (k) => ({ id: String(k.id), status: k.status, title: k.title, spaceId: String(k.space_id), childPosition: k.position })));
});
wikiV2.get('/pages/:id/attachments', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  let rows = db.prepare('SELECT * FROM doc_attachments WHERE page_id = ? ORDER BY filename').all(p.id);
  if (req.query.filename) rows = rows.filter((a) => a.filename === req.query.filename);
  res.json(cursorPage(req, rows, (a) => attachmentV2(a, p)));
});
wikiV2.get('/attachments/:id', (req, res) => {
  const a = docs.attachmentById(String(req.params.id).replace(/^att/, ''), req.user);
  res.json(attachmentV2(a, docs.getPageRow(a.page_id)));
});
wikiV2.get('/pages/:id/labels', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  res.json(cursorPage(req, db.prepare('SELECT label FROM doc_labels WHERE page_id = ? ORDER BY label').all(p.id), (l) => ({ id: l.label, name: l.label, prefix: 'global' })));
});
wikiV2.get('/labels', (req, res) => res.json(cursorPage(req, docs.spaceLabels(null), (l) => ({ id: l.label, name: l.label, prefix: 'global' }))));
wikiV2.get('/pages/:id/versions', (req, res) => {
  res.json(cursorPage(req, docs.pageVersions(req.params.id, req.user), (v) => ({ number: v.number, message: v.message, minorEdit: v.minorEdit, authorId: v.by?.accountId ?? '', createdAt: v.when })));
});
const commentsV2 = (inline) => (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  const rows = db.prepare(`SELECT * FROM doc_comments WHERE page_id = ? AND parent_id IS NULL AND quote IS ${inline ? 'NOT ' : ''}NULL ORDER BY created_at`).all(p.id);
  res.json(cursorPage(req, rows, (c) => ({
    id: String(c.id), status: 'current', title: `Re: ${p.title}`, pageId: String(p.id),
    version: { number: 1, authorId: String(c.author_id ?? ''), createdAt: c.created_at },
    body: { storage: { representation: 'storage', value: `<p>${sanitizeBody(String(c.body).replace(/[&<>]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[x]))}</p>` } },
    ...(inline ? { resolutionStatus: c.resolved ? 'resolved' : 'open', properties: { inlineOriginalSelection: c.quote } } : {}),
  })));
};
wikiV2.get('/pages/:id/footer-comments', commentsV2(false));
wikiV2.get('/pages/:id/inline-comments', commentsV2(true));

// ---------- downloads (/wiki/download/attachments/{pageId}/{filename}) ----------
export const wikiDownloads = Router();
// a space's blog as RSS, for feed readers: /wiki/feeds/blog/ENG.rss?token=<personal feed token>
wikiDownloads.get('/feeds/blog/:file', (req, res) => {
  const key = String(req.params.file).replace(/\.(rss|xml)$/i, '');
  const hash = crypto.createHash('sha256').update(String(req.query.token ?? '')).digest('hex');
  const user = req.query.token ? db.prepare("SELECT * FROM users WHERE feed_token = ? AND active = 1 AND kind = 'person'").get(hash) : null;
  if (!user || !hasFeature(user, 'docs')) throw new HttpError(401, 'This feed address is not valid any more. Make a new one in Trackr (Docs → a space → Blog → Feed).');
  res.type('application/rss+xml; charset=utf-8').send(runAs(user, () => docs.blogFeed(key, user)));
});
wikiDownloads.get('/download/attachments/:pageId/:name', authenticate, requireFeature('docs'), (req, res) => sendDocFile(req, res, docs.attachmentByName(req.params.pageId, req.params.name, req.user)));

/** Errors in Confluence's shapes: v1 `{ statusCode, message }`, v2 `{ errors: [{ status, code, title }] }`. */
export const wikiErrors = (version) => (err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  const message = status >= 500 ? 'Internal server error' : err.message;
  if (version === 2) {
    return res.status(status).json({ errors: [{ status, code: { 400: 'INVALID_REQUEST_PARAMETER', 401: 'UNAUTHORIZED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 409: 'CONFLICT' }[status] ?? 'ERROR', title: message, detail: null }] });
  }
  res.status(status).json({ statusCode: status, data: { authorized: status !== 401 && status !== 403, valid: status < 400, errors: [], successful: false }, message });
};
