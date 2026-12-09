// Generated avatars, so users, projects, issue types and priorities have the image URLs Jira's API returns.
import { Router } from 'express';
import { db } from '../db.js';

export const avatars = Router();

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (name) => String(name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const svg = (res, body, size = 48) => {
  res.set('Content-Type', 'image/svg+xml').set('Cache-Control', 'public, max-age=3600').set('X-Content-Type-Options', 'nosniff');
  res.send(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">${body}</svg>`);
};
const badge = (color, text, rx = 24) =>
  `<rect width="48" height="48" rx="${rx}" fill="${esc(color)}"/><text x="24" y="24" dy=".35em" text-anchor="middle" font-family="system-ui,sans-serif" font-size="19" font-weight="600" fill="#fff">${esc(text)}</text>`;

avatars.get('/avatar/:id.svg', (req, res) => {
  const u = db.prepare('SELECT display_name, avatar_color FROM users WHERE id = ?').get(Number(req.params.id));
  svg(res, badge(u?.avatar_color ?? '#8590a2', initials(u?.display_name)));
});
avatars.get('/project-avatar/:key.svg', (req, res) => {
  const p = db.prepare('SELECT key FROM projects WHERE key = ?').get(req.params.key);
  svg(res, badge('#4c3fd1', (p?.key ?? '?').slice(0, 2), 12));
});
const TYPES = { epic: ['#6a4ce2', 'E'], story: ['#00b894', 'S'], task: ['#257de0', 'T'], bug: ['#ec4647', 'B'], subtask: ['#5b6475', 's'] };
avatars.get('/issuetype/:name.svg', (req, res) => { const [c, t] = TYPES[req.params.name] ?? ['#8590a2', '?']; svg(res, badge(c, t, 10), 16); });
const PRIOS = { highest: '#c9372c', high: '#f47230', medium: '#f2a600', low: '#257de0', lowest: '#5b6475' };
avatars.get('/priority/:name.svg', (req, res) => svg(res, `<circle cx="24" cy="24" r="16" fill="${PRIOS[req.params.name] ?? '#8590a2'}"/>`, 16));
avatars.get('/status.svg', (_req, res) => svg(res, '<circle cx="24" cy="24" r="16" fill="#8590a2"/>', 16));
