import crypto from 'node:crypto';
import { db, HttpError } from './db.js';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, userId);
  return token;
}

const COLORS = ['#0052cc', '#00875a', '#de350b', '#6554c0', '#ff8b00', '#00a3bf', '#5243aa', '#bf2600'];
export const pickColor = (seed) => COLORS[[...seed].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

/**
 * Accepts either `Authorization: Bearer <session token>` (web UI)
 * or `Authorization: Basic base64(email:password)` (scripts/CLI, like Jira's REST API).
 */
export function authenticate(req, _res, next) {
  const header = req.get('authorization') || '';
  let user;
  if (header.startsWith('Bearer ')) {
    user = db.prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1`
    ).get(header.slice(7));
  } else if (header.startsWith('Basic ')) {
    const [email, ...rest] = Buffer.from(header.slice(6), 'base64').toString().split(':');
    const u = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(email);
    if (u && verifyPassword(rest.join(':'), u.password_hash)) user = u;
  }
  if (!user) throw new HttpError(401, 'You are not authenticated.');
  req.user = user;
  req.token = header.startsWith('Bearer ') ? header.slice(7) : null;
  next();
}

export function requireAdmin(req, _res, next) {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Administrator permission required.');
  next();
}
