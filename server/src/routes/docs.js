// Trackr's own Docs API (/rest/docs/1.0), used by the web app. The Confluence-compatible one is routes/wiki.js.
import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, ATTACHMENTS_DIR } from '../db.js';
import { authenticate } from '../auth.js';
import { requireFeature } from '../userTypes.js';
import { MAX_ATTACHMENT_MB } from './attachments.js';
import { publicUrl } from '../issues.js';
import { db } from '../db.js';
import * as docs from '../docs.js';
import { connectTools } from '../projectSidebar.js';

/** A space given to a project: the project's whiteboards publish to it from now on (in the background). */
function reconnectWhiteboards(space, user) {
  const p = space?.project_id ? db.prepare('SELECT * FROM projects WHERE id = ?').get(space.project_id) : null;
  if (p?.cobord_project_id) connectTools(p, user).catch((e) => console.error(`Connecting ${p.key}'s whiteboards to Docs: ${e.message}`));
}

export const docsApi = Router();
docsApi.use(authenticate, requireFeature('docs'));

export const docUpload = multer({
  storage: multer.diskStorage({
    destination: ATTACHMENTS_DIR,
    filename: (_req, _file, cb) => cb(null, `doc-${crypto.randomBytes(16).toString('hex')}`),
  }),
  limits: { fileSize: MAX_ATTACHMENT_MB * 1024 * 1024, files: 20 },
});
/** multer as a promise, with the size limit as a clear message. */
export const receiveFiles = (req, res, field = 'file') => new Promise((resolve, reject) => {
  docUpload.array(field)(req, res, (err) => {
    if (err) return reject(new HttpError(400, err.code === 'LIMIT_FILE_SIZE' ? `File is larger than the ${MAX_ATTACHMENT_MB} MB limit.` : err.message));
    resolve(req.files ?? []);
  });
});

const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain']);
/** Sends a stored file: only raster images, PDFs and text show in the browser, the rest downloads, all sandboxed. */
export function sendDocFile(req, res, a) {
  const file = path.join(ATTACHMENTS_DIR, path.basename(a.storage));
  if (!fs.existsSync(file)) throw new HttpError(404, 'The file is missing on the server.');
  const inline = INLINE.has(a.mime_type) && req.query.download === undefined;
  res.set({
    'Content-Type': INLINE.has(a.mime_type) ? a.mime_type : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    'Cache-Control': 'private, max-age=60',
  });
  res.sendFile(file);
}

const on = (req) => req.body?.on !== false;

// ---------- home, spaces ----------
docsApi.get('/overview', (req, res) => res.json(docs.overview(req.user)));
docsApi.get('/spaces', (req, res) => res.json(docs.listSpaces(req.user, { includeArchived: req.query.archived === 'true' })));
docsApi.post('/spaces', (req, res) => {
  const space = docs.createSpace(req.body ?? {}, req.user);
  reconnectWhiteboards(space, req.user);
  res.status(201).json(docs.serializeSpace(space, req.user));
});
docsApi.get('/spaces/:key', (req, res) => res.json(docs.serializeSpace(docs.viewableSpace(req.params.key, req.user), req.user)));
// who has access: an access level, and roles for people and groups (anyone who sees the space may see who's in it)
docsApi.get('/spaces/:key/access', (req, res) => res.json(docs.spaceAccess(req.params.key, req.user)));
docsApi.put('/spaces/:key/access', (req, res) => res.json(docs.setSpaceAccess(req.params.key, req.body?.access, req.user)));
docsApi.put('/spaces/:key/access/members/:accountId', (req, res) => res.json(docs.setSpaceMember(req.params.key, req.params.accountId, req.body?.role, req.user)));
docsApi.delete('/spaces/:key/access/members/:accountId', (req, res) => res.json(docs.removeSpaceMember(req.params.key, req.params.accountId, req.user)));
docsApi.put('/spaces/:key/access/groups/:groupId', (req, res) => res.json(docs.setSpaceGroup(req.params.key, req.params.groupId, req.body?.role, req.user)));
docsApi.delete('/spaces/:key/access/groups/:groupId', (req, res) => res.json(docs.removeSpaceGroup(req.params.key, req.params.groupId, req.user)));
docsApi.put('/spaces/:key', (req, res) => {
  const space = docs.updateSpace(req.params.key, req.body ?? {}, req.user);
  if (req.body?.projectKey !== undefined) reconnectWhiteboards(space, req.user);
  res.json(docs.serializeSpace(space, req.user));
});
docsApi.delete('/spaces/:key', (req, res) => { docs.deleteSpace(req.params.key, req.user); res.status(204).end(); });
docsApi.post('/spaces/:key/watch', (req, res) => res.json({ watching: docs.watchSpace(req.params.key, on(req), req.user) }));
docsApi.get('/spaces/:key/tree', (req, res) => res.json(docs.pageTree(req.params.key, req.user)));
docsApi.get('/spaces/:key/blog', (req, res) => res.json(docs.blogPosts(req.params.key, req.user, { start: Number(req.query.start) || 0, limit: Math.min(Number(req.query.limit) || 30, 100) })));
docsApi.post('/spaces/:key/blog/follow', (req, res) => res.json({ following: docs.followBlog(req.params.key, req.body?.on !== false, req.user) }));
// a personal feed address for feed readers: a new token each time (the old one stops working)
docsApi.post('/feed-token', (req, res) => {
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('UPDATE users SET feed_token = ? WHERE id = ?').run(crypto.createHash('sha256').update(token).digest('hex'), req.user.id);
  res.json({ token, blogFeed: `${publicUrl()}/wiki/feeds/blog/{SPACE}.rss?token=${token}` });
});
docsApi.get('/spaces/:key/analytics', (req, res) => res.json(docs.spaceAnalytics(req.params.key, req.user, { days: req.query.days })));
docsApi.get('/spaces/:key/trash', (req, res) => res.json(docs.trash(req.params.key, req.user)));
docsApi.get('/spaces/:key/labels', (req, res) => { docs.viewableSpace(req.params.key, req.user); res.json(docs.spaceLabels(req.params.key)); });
docsApi.get('/labels', (_req, res) => res.json(docs.spaceLabels(null)));

// ---------- templates, search ----------
docsApi.get('/templates', (req, res) => res.json(docs.templates(req.query.space || null, req.user)));
docsApi.post('/templates', (req, res) => res.status(201).json(docs.saveTemplate(req.body ?? {}, req.user)));
docsApi.delete('/templates/:id', (req, res) => { docs.deleteTemplate(req.params.id, req.user); res.status(204).end(); });
docsApi.get('/search', (req, res) => res.json(docs.searchPages({
  q: req.query.q, spaceKey: req.query.space || undefined, label: req.query.label || undefined, author: req.query.author || undefined,
  start: Number(req.query.start) || 0, limit: Math.min(Number(req.query.limit) || 25, 100), order: req.query.order,
}, req.user)));

// ---------- pages ----------
docsApi.post('/pages', (req, res) => res.status(201).json(docs.createPage(req.body ?? {}, req.user)));
docsApi.get('/pages/:id', (req, res) => {
  const p = docs.viewablePage(req.params.id, req.user);
  if (p.status === 'current' && req.query.view !== 'false') docs.recordView(p, req.user);
  res.json({ ...docs.serializePage(p, req.user, { body: true }), editors: docs.editorsOf(p.id, req.user) });
});
docsApi.put('/pages/:id', (req, res) => res.json(docs.updatePage(req.params.id, req.body ?? {}, req.user)));
docsApi.delete('/pages/:id', (req, res) => { docs.trashPage(req.params.id, req.user); res.status(204).end(); });
docsApi.post('/pages/:id/restore', (req, res) => res.json(docs.restorePage(req.params.id, req.user)));
docsApi.delete('/pages/:id/purge', (req, res) => { docs.purgePage(req.params.id, req.user); res.status(204).end(); });
docsApi.get('/pages/:id/analytics', (req, res) => res.json(docs.pageAnalytics(req.params.id, req.user, { days: req.query.days })));
docsApi.get('/pages/:id/children', (req, res) => res.json(docs.childrenOf(req.params.id, req.user)));
docsApi.post('/pages/:id/move', (req, res) => res.json(docs.movePage(req.params.id, req.body ?? {}, req.user)));
docsApi.post('/pages/:id/copy', (req, res) => res.status(201).json(docs.copyPage(req.params.id, req.body ?? {}, req.user)));

docsApi.get('/pages/:id/draft', (req, res) => res.json(docs.getDraft(req.params.id, req.user)));
docsApi.put('/pages/:id/draft', (req, res) => res.json(docs.saveDraft(req.params.id, req.body ?? {}, req.user)));
docsApi.delete('/pages/:id/draft', (req, res) => { docs.discardDraft(req.params.id, req.user); res.status(204).end(); });
docsApi.post('/pages/:id/editing', (req, res) => res.json(docs.heartbeat(req.params.id, req.user)));
docsApi.delete('/pages/:id/editing', (req, res) => { docs.stopEditing(req.params.id, req.user); res.status(204).end(); });

docsApi.get('/pages/:id/versions', (req, res) => res.json(docs.pageVersions(req.params.id, req.user)));
docsApi.get('/pages/:id/versions/:n', (req, res) => res.json(docs.pageVersion(req.params.id, req.params.n, req.user)));
docsApi.post('/pages/:id/versions/:n/restore', (req, res) => res.json(docs.restoreVersion(req.params.id, req.params.n, req.user)));

docsApi.put('/pages/:id/labels', (req, res) => res.json(docs.setLabels(req.params.id, req.body?.labels ?? [], req.user)));
docsApi.post('/pages/:id/like', (req, res) => res.json(docs.likePage(req.params.id, on(req), req.user)));
docsApi.post('/pages/:id/star', (req, res) => res.json({ starred: docs.starPage(req.params.id, on(req), req.user) }));
docsApi.post('/pages/:id/watch', (req, res) => res.json({ watching: docs.watchPage(req.params.id, on(req), req.user) }));
docsApi.put('/pages/:id/restrictions', (req, res) => res.json(docs.setRestrictions(req.params.id, req.body ?? {}, req.user)));

// ---------- comments ----------
docsApi.get('/pages/:id/comments', (req, res) => res.json(docs.pageComments(req.params.id, req.user)));
docsApi.post('/pages/:id/comments', (req, res) => res.status(201).json(docs.addPageComment(req.params.id, req.body ?? {}, req.user)));
docsApi.put('/comments/:id', (req, res) => res.json(docs.editPageComment(req.params.id, req.body?.body, req.user)));
docsApi.delete('/comments/:id', (req, res) => { docs.deletePageComment(req.params.id, req.user); res.status(204).end(); });
docsApi.post('/comments/:id/resolve', (req, res) => res.json(docs.resolvePageComment(req.params.id, req.body?.resolved !== false, req.user)));

// ---------- files ----------
docsApi.get('/pages/:id/attachments', (req, res) => res.json(docs.pageAttachments(req.params.id, req.user)));
docsApi.post('/pages/:id/attachments', async (req, res, next) => {
  try {
    docs.editablePage(req.params.id, req.user); // before taking any bytes
    const files = await receiveFiles(req, res);
    if (!files.length) throw new HttpError(400, 'Send one or more files in the multipart field "file".');
    res.json(docs.addAttachments(req.params.id, files, req.user, { comment: req.body?.comment }));
  } catch (e) {
    for (const f of req.files ?? []) fs.rm(f.path, { force: true }, () => {});
    next(e);
  }
});
docsApi.get('/pages/:id/files/:name', (req, res) => sendDocFile(req, res, docs.attachmentByName(req.params.id, req.params.name, req.user)));
docsApi.delete('/attachments/:id', (req, res) => { docs.deleteAttachment(req.params.id, req.user); res.status(204).end(); });

// ---------- Trackr issues ----------
docsApi.get('/pages/:id/issues', (req, res) => res.json(docs.issuesOfPage(req.params.id, req.user)));
docsApi.post('/pages/:id/issues', (req, res) => { docs.linkIssue(req.params.id, req.body?.key, req.body?.kind ?? 'link', req.user); res.status(204).end(); });
docsApi.delete('/pages/:id/issues/:key', (req, res) => { docs.unlinkIssue(req.params.id, req.params.key, req.user); res.status(204).end(); });
docsApi.get('/issue/:key/pages', (req, res) => res.json(docs.pagesForIssue(req.params.key, req.user)));
