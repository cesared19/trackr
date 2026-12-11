// Authentication — same path family as Jira Server's /rest/auth/1/session
import { Router } from 'express';
import { db, HttpError } from '../db.js';
import { hashPassword, verifyPassword, createSession, pickColor, authenticate } from '../auth.js';
import { serializeUser } from '../issues.js';
import { serializeMe } from '../userTypes.js';
import { getSetting } from '../settings.js';
import { setupRequiredFor } from './setup.js';
import { wrongPasswordByAccount, wrongPasswordByAddress, minutes } from '../rateLimit.js';
import { enabledProviders, passwordAllowedFor } from '../sso.js';

export const session = Router();

const signupAllowed = () =>
  getSetting('allowSignup') || db.prepare("SELECT COUNT(*) AS n FROM users WHERE kind = 'person'").get().n === 0;

session.get('/config', (_req, res) => {
  const hasUsers = db.prepare("SELECT COUNT(*) AS n FROM users WHERE kind = 'person'").get().n > 0;
  const sso = enabledProviders();
  const passwordSignIn = sso.length ? getSetting('passwordSignIn') : 'everyone';
  res.json({ signupAllowed: signupAllowed() && passwordSignIn === 'everyone', hasUsers, needsSetup: !hasUsers, siteName: getSetting('siteName'), sso, passwordSignIn });
});

session.post('/session', (req, res) => {
  const { username, email, password } = req.body ?? {};
  const account = String(email ?? username ?? '');
  const wait = wrongPasswordByAccount.blocked(account.toLowerCase()) || wrongPasswordByAddress.blocked(req.ip);
  if (wait) throw new HttpError(429, `Too many wrong passwords. Try again in ${minutes(wait)}.`);
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(account);
  if (!u || !u.active || !verifyPassword(String(password ?? ''), u.password_hash)) {
    wrongPasswordByAccount.hit(account.toLowerCase());
    wrongPasswordByAddress.hit(req.ip);
    throw new HttpError(401, 'Sorry, your email or password is incorrect.');
  }
  wrongPasswordByAccount.clear(account.toLowerCase());
  if (!passwordAllowedFor(u)) throw new HttpError(403, 'Sign in with your organization\'s account instead: passwords are for administrators only here.');
  res.json({ session: { name: 'token', value: createSession(u.id) }, user: serializeMe(u) });
});

session.post('/register', (req, res) => {
  // The first account (the admin) is made in the setup screen, unless the request comes from this machine
  if (setupRequiredFor(req)) throw new HttpError(403, 'Finish setting up this server first: open /setup.');
  if (!signupAllowed() || getSetting('passwordSignIn') === 'admins') throw new HttpError(403, 'Sign-up is disabled. Ask an administrator to create your account.');
  const { email, displayName, password } = req.body ?? {};
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'A valid email is required.');
  if (!displayName?.trim()) throw new HttpError(400, 'Full name is required.');
  if (!password || password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(400, 'An account with that email already exists.');
  const isFirst = db.prepare("SELECT COUNT(*) AS n FROM users WHERE kind = 'person'").get().n === 0;
  const info = db.prepare('INSERT INTO users (email, display_name, password_hash, role, avatar_color) VALUES (?,?,?,?,?)')
    .run(email, displayName.trim(), hashPassword(password), isFirst ? 'admin' : 'member', pickColor(email));
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ session: { name: 'token', value: createSession(u.id) }, user: serializeMe(u) });
});

session.get('/session', authenticate, (req, res) => res.json(serializeUser(req.user)));
session.delete('/session', authenticate, (req, res) => {
  if (req.token) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
  res.status(204).end();
});
