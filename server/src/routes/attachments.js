// Attachments — same paths as Jira: POST /rest/api/2/issue/{key}/attachments (multipart field "file"),
// GET /rest/api/2/attachment/{id}, GET /rest/api/2/attachment/content/{id}, DELETE /rest/api/2/attachment/{id}
import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, now, HttpError, ATTACHMENTS_DIR, bus } from '../db.js';
import { authenticate } from '../auth.js';
import { assertOwnOrAll } from '../permissions.js';
import { getIssueRow, serializeUser } from '../issues.js';

export const MAX_ATTACHMENT_MB = Number(process.env.MAX_ATTACHMENT_MB) || 25;

const upload = multer({
  storage: multer.diskStorage({
    destination: ATTACHMENTS_DIR,
    filename: (_req, _file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
  }),
  limits: { fileSize: MAX_ATTACHMENT_MB * 1024 * 1024, files: 10 },
});

export function removeStoredFiles(names) {
  for (const n of names) fs.rm(path.join(ATTACHMENTS_DIR, path.basename(n)), { force: true }, () => {});
}

export const serializeAttachment = (a) => ({
  id: String(a.id), filename: a.filename, mimeType: a.mime_type, size: a.size, created: a.created_at,
  ...(a.comment_id ? { commentId: String(a.comment_id) } : {}),
  author: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(a.author_id)),
  content: `/rest/api/2/attachment/content/${a.id}`,
  thumbnail: a.mime_type.startsWith('image/') && a.mime_type !== 'image/svg+xml' ? `/rest/api/2/attachment/content/${a.id}` : null,
});

export const attachments = Router();
attachments.use(authenticate);

attachments.get('/issue/:key/attachments', (req, res) => {
  const row = getIssueRow(req.params.key);
  res.json(db.prepare('SELECT * FROM attachments WHERE issue_id = ? ORDER BY created_at').all(row.id).map(serializeAttachment));
});

attachments.post('/issue/:key/attachments', (req, res, next) => {
  const row = getIssueRow(req.params.key); // 404 before accepting any bytes
  upload.array('file')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `File is larger than the ${MAX_ATTACHMENT_MB} MB limit.` : err.message;
      return next(new HttpError(400, msg));
    }
    if (!req.files?.length) return next(new HttpError(400, 'Send one or more files in the multipart field "file".'));
    const ts = now();
    const out = req.files.map((f) => {
      const filename = Buffer.from(f.originalname, 'latin1').toString('utf8').replace(/[\\/\0]/g, '_').slice(0, 255);
      const info = db.prepare('INSERT INTO attachments (issue_id, author_id, filename, mime_type, size, storage, created_at) VALUES (?,?,?,?,?,?,?)')
        .run(row.id, req.user.id, filename, f.mimetype || 'application/octet-stream', f.size, f.filename, ts);
      db.prepare('INSERT INTO changelog (issue_id, author_id, field, from_value, to_value, created_at) VALUES (?,?,?,?,?,?)').run(row.id, req.user.id, 'Attachment', null, filename, ts);
      const a = serializeAttachment(db.prepare('SELECT * FROM attachments WHERE id = ?').get(info.lastInsertRowid));
      bus.emit('attachment_created', { issueId: row.id, actorId: req.user.id, attachment: a });
      return a;
    });
    db.prepare('UPDATE issues SET updated_at = ? WHERE id = ?').run(ts, row.id);
    res.status(200).json(out);
  });
});

const getAttachment = (id) => {
  const a = db.prepare('SELECT * FROM attachments WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'Attachment not found.');
  return a;
};

attachments.get('/attachment/:id', (req, res) => res.json(serializeAttachment(getAttachment(req.params.id))));

// Files are served sandboxed: only raster images render inline; everything else downloads.
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain']);
attachments.get('/attachment/content/:id', (req, res) => {
  const a = getAttachment(req.params.id);
  const file = path.join(ATTACHMENTS_DIR, path.basename(a.storage));
  if (!fs.existsSync(file)) throw new HttpError(404, 'Attachment file is missing on the server.');
  const inline = INLINE.has(a.mime_type) && req.query.download === undefined;
  res.set({
    'Content-Type': inline ? a.mime_type : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    'Cache-Control': 'private, max-age=3600',
  });
  fs.createReadStream(file).pipe(res);
});

attachments.delete('/attachment/:id', (req, res) => {
  const a = getAttachment(req.params.id);
  const project = db.prepare('SELECT * FROM projects WHERE id = (SELECT project_id FROM issues WHERE id = ?)').get(a.issue_id);
  assertOwnOrAll(req.user, project, a.author_id, 'deleteOwnAttachments', 'deleteAllAttachments', 'files');
  db.prepare('DELETE FROM attachments WHERE id = ?').run(a.id);
  db.prepare('INSERT INTO changelog (issue_id, author_id, field, from_value, to_value) VALUES (?,?,?,?,?)').run(a.issue_id, req.user.id, 'Attachment', a.filename, null);
  removeStoredFiles([a.storage]);
  bus.emit('attachment_deleted', { issueId: a.issue_id, actorId: req.user.id, attachment: { id: String(a.id), filename: a.filename } });
  res.status(204).end();
});
