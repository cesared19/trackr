// Generated avatars, so users, projects, issue types and priorities have the image URLs Jira's API returns.
import { Router } from 'express';
import { db } from '../db.js';
import { readPhoto, initialsKeyOk } from '../avatarPhotos.js';

export const avatars = Router();

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (name) => String(name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const svg = (res, body, size = 48) => {
  res.set('Content-Type', 'image/svg+xml').set('Cache-Control', 'public, max-age=3600').set('X-Content-Type-Options', 'nosniff');
  res.send(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">${body}</svg>`);
};
const badge = (color, text, rx = 24) =>
  `<rect width="48" height="48" rx="${rx}" fill="${esc(color)}"/><text x="24" y="24" dy=".35em" text-anchor="middle" font-family="system-ui,sans-serif" font-size="19" font-weight="600" fill="#fff">${esc(text)}</text>`;

// with its key (issues.js gives it in avatarUrls) the person's initials; without, a plain grey circle
avatars.get('/avatar/:id.svg', (req, res) => {
  const u = initialsKeyOk(req.params.id, req.query.k) ? db.prepare('SELECT display_name, avatar_color FROM users WHERE id = ?').get(Number(req.params.id)) : null;
  svg(res, badge(u?.avatar_color ?? '#8590a2', u ? initials(u.display_name) : ''));
});
// the key's first letters, whether or not there's such a project: the image never tells which keys exist
avatars.get('/project-avatar/:key.svg', (req, res) => {
  svg(res, badge('#4c3fd1', String(req.params.key).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2) || '?', 12));
});
const TYPES = { epic: ['#6a4ce2', 'E'], story: ['#00b894', 'S'], task: ['#257de0', 'T'], bug: ['#ec4647', 'B'], subtask: ['#5b6475', 's'] };
avatars.get('/issuetype/:name.svg', (req, res) => { const [c, t] = TYPES[req.params.name] ?? ['#8590a2', '?']; svg(res, badge(c, t, 10), 16); });
const PRIOS = { highest: '#c9372c', high: '#f47230', medium: '#f2a600', low: '#257de0', lowest: '#5b6475' };
avatars.get('/priority/:name.svg', (req, res) => svg(res, `<circle cx="24" cy="24" r="16" fill="${PRIOS[req.params.name] ?? '#8590a2'}"/>`, 16));
avatars.get('/status.svg', (_req, res) => svg(res, '<circle cx="24" cy="24" r="16" fill="#8590a2"/>', 16));

// a profile photo: the key in the address is the photo's own, so a new photo gets a new address and this one never changes
avatars.get('/avatar/:id/photo/:key', (req, res) => {
  const photo = readPhoto(req.params.id, req.params.key);
  if (!photo) return res.status(404).type('text').send('No such photo.');
  res.set('Content-Type', photo.mime).set('Cache-Control', 'public, max-age=31536000, immutable')
    .set('X-Content-Type-Options', 'nosniff').set('Content-Security-Policy', "default-src 'none'; sandbox").send(photo.data);
});
