// The signed-in person's own account (Profile → Security and Preferences):
//
// GET  /rest/trackr/1.0/myself/security        how they sign in (password, Google or SSO links) and their other sign-ins
// PUT  /rest/trackr/1.0/myself/password        { current, password }: the current password is needed when there is one
// POST /rest/trackr/1.0/myself/sign-out-others ends every sign-in but this one (the web, the apps); API tokens stay
import { Router } from 'express';
import { db, HttpError, addColumn } from './db.js';
import { authenticate, hashPassword, verifyPassword, sessionKey } from './auth.js';
import { identitiesOf, passwordAllowedFor } from './sso.js';

// each person's theme, so it follows them to every browser and app (Light, Dark or the system's)
addColumn('users', 'theme', "TEXT NOT NULL DEFAULT 'system'");
export const THEMES = ['system', 'light', 'dark'];

export const myAccount = Router();
myAccount.use(authenticate);

const otherSessions = (req) => db.prepare('SELECT created_at FROM sessions WHERE user_id = ? AND token != ? ORDER BY created_at DESC')
  .all(req.user.id, req.token ? sessionKey(req.token) : '');

myAccount.get('/myself/security', (req, res) => {
  const others = otherSessions(req);
  res.json({
    hasPassword: !!req.user.password_hash,
    passwordSignIn: passwordAllowedFor(req.user),
    signIn: identitiesOf(req.user.id),
    otherSessions: others.length,
    lastOtherSession: others[0]?.created_at ?? null,
  });
});

myAccount.put('/myself/password', (req, res) => {
  const { current, password } = req.body ?? {};
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.', { password: 'At least 8 characters.' });
  if (req.user.password_hash && !verifyPassword(String(current ?? ''), req.user.password_hash)) {
    throw new HttpError(400, 'Your current password is not right.', { current: 'Not your current password.' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), req.user.id);
  res.json({ ok: true });
});

myAccount.post('/myself/sign-out-others', (req, res) => {
  const r = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(req.user.id, req.token ? sessionKey(req.token) : '');
  res.json({ signedOut: r.changes });
});
