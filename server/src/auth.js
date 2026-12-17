import crypto from 'node:crypto';
import { db, HttpError } from './db.js';
import { setViewer } from './viewer.js';
import { getSetting } from './settings.js';
import { wrongPasswordByAccount, wrongPasswordByAddress, minutes } from './rateLimit.js';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored ?? '').split(':');
  if (!salt || !hash) return false; // e.g. people imported from Jira who haven't been given a password yet
  const test = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

export const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
export function createApiToken(userId, label) {
  const token = `trk_${crypto.randomBytes(24).toString('base64url')}`;
  const info = db.prepare('INSERT INTO api_tokens (user_id, label, token_hash) VALUES (?, ?, ?)').run(userId, label, hashToken(token));
  return { id: Number(info.lastInsertRowid), token };
}

// Sessions are kept as SHA-256 hashes of their tokens, so a copy of the database can't be used to sign in as anyone.
export const sessionKey = (token) => hashToken(String(token));
export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, hashed) VALUES (?, ?, 1)').run(sessionKey(token), userId);
  return token;
}
export const endSession = (token) => db.prepare('DELETE FROM sessions WHERE token = ?').run(sessionKey(token));
/** The active person a session token belongs to, or null; a sign-in older than the allowed days is ended. */
export function userForSession(token) {
  if (!token) return null;
  const row = db.prepare(
    `SELECT u.*, s.created_at AS session_created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1`,
  ).get(sessionKey(token));
  if (!row) return null;
  // sign-ins expire after System settings → Sign-in → "Sign people out"
  const days = Number(getSetting('sessionMaxDays')) || 0;
  if (days && Date.now() - Date.parse(row.session_created_at) > days * 86400_000) {
    endSession(token);
    return { expired: true };
  }
  delete row.session_created_at;
  return row;
}

const COLORS = ['#0052cc', '#00875a', '#de350b', '#6554c0', '#ff8b00', '#00a3bf', '#5243aa', '#bf2600'];
export const pickColor = (seed) => COLORS[[...seed].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

/**
 * Whiteboards built into Trackr call it as the person using the board: `Basic act-<accountId>:trkas.<payload>.<mac>`,
 * a pass for a minute signed with the secret Trackr shares with them (cobord.js gives it). Trackr then treats the call
 * as that person's own, with their permissions.
 */
let actAsSecret = () => null;
export function trustActAs(secret) { actAsSecret = secret; }
function actingPerson(who, pass) {
  const secret = actAsSecret();
  const m = /^act-(\d+)$/.exec(who);
  const parts = pass.split('.');
  if (!secret || !m || parts.length !== 3 || parts[0] !== 'trkas') return null;
  const want = crypto.createHmac('sha256', secret).update(`act-as.${parts[1]}`).digest();
  const got = Buffer.from(parts[2], 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let claim;
  try { claim = JSON.parse(Buffer.from(parts[1], 'base64url').toString()); } catch { return null; }
  if (claim.sub !== m[1] || !(claim.exp > Date.now())) return null;
  return db.prepare("SELECT * FROM users WHERE id = ? AND kind = 'person' AND active = 1").get(Number(m[1])) ?? null;
}

/**
 * Accepts either `Authorization: Bearer <session token>` (web UI)
 * or `Authorization: Basic base64(email:password)` (scripts/CLI, like Jira's REST API).
 */
export function authenticate(req, _res, next) {
  if (req.user) return next(); // already authenticated by an outer router
  const header = req.get('authorization') || '';
  let user;
  if (header.startsWith('Bearer ')) {
    const found = userForSession(header.slice(7));
    if (found?.expired) throw new HttpError(401, 'Your sign-in has expired. Sign in again.');
    if (found) user = found;
  } else if (header.startsWith('Basic ')) {
    // email:password, or email:api-token (preferred for integrations and scripts)
    const [email, ...rest] = Buffer.from(header.slice(6), 'base64').toString().split(':');
    const secret = rest.join(':');
    if (secret.startsWith('trkas.')) {
      user = actingPerson(email, secret);
      if (!user) throw new HttpError(401, 'The whiteboard\'s pass for Trackr was not accepted. Reload the board.');
    }
    const u = !user && db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(email);
    const wait = wrongPasswordByAccount.blocked(String(email).toLowerCase()) || wrongPasswordByAddress.blocked(req.ip);
    if (!user && wait && !secret.startsWith('trk_')) throw new HttpError(429, `Too many wrong passwords. Try again in ${minutes(wait)}, or use an API token.`);
    if (u) {
      const tok = secret.startsWith('trk_') && db.prepare('SELECT id FROM api_tokens WHERE user_id = ? AND token_hash = ?').get(u.id, hashToken(secret));
      if (tok) {
        user = u;
        db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), tok.id);
      } else if (verifyPassword(secret, u.password_hash)) {
        // with single sign-on for everyone but admins, scripts use API tokens (passwords stay admins-only)
        if (u.role !== 'admin' && !u.is_guest && getSetting('passwordSignIn') === 'admins') throw new HttpError(401, 'Use an API token: password sign-in is for administrators only here.');
        user = u;
      }
    }
  }
  if (!user && header.startsWith('Basic ')) {
    wrongPasswordByAccount.hit(Buffer.from(header.slice(6), 'base64').toString().split(':')[0].toLowerCase());
    wrongPasswordByAddress.hit(req.ip);
  }
  if (!user) throw new HttpError(401, 'You are not authenticated.');
  req.user = user;
  setViewer(user);
  req.token = header.startsWith('Bearer ') ? header.slice(7) : null;
  next();
}

export function requireAdmin(req, _res, next) {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Administrator permission required.');
  next();
}
