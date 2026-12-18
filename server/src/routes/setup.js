// First-run setup (the /setup screen) and the server settings admins change later (System settings → Server).
//
// Until the first admin exists, anyone who can reach the server could take it over, so setup asks for a
// one-time setup code printed in the server's log (like Jenkins) — unless the browser runs on the server itself.
// TRACKR_SETUP_CODE sets the code instead of a random one.
import crypto from 'node:crypto';
import net from 'node:net';
import { Router } from 'express';
import nodemailer from 'nodemailer';
import { db, tx, HttpError } from '../db.js';
import { authenticate, requireAdmin, hashPassword, createSession, pickColor } from '../auth.js';
import { serializeMe } from '../userTypes.js';
import { describeSettings, getSetting, saveSettings, randomSecret, lockedByEnv } from '../settings.js';
import { cobordUrl } from '../cobord.js';
import { builtinCobord } from '../builtinCobord.js';

export const setup = Router();

const hasUsers = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE kind = 'person'").get().n > 0;
let setupCode = null;
/** The current setup code (made on first use), or null once the server is set up. */
export function currentSetupCode() {
  if (hasUsers()) return null;
  if (!setupCode) setupCode = (process.env.TRACKR_SETUP_CODE || '').trim() || crypto.randomBytes(5).toString('hex').toUpperCase().match(/.{1,5}/g).join('-');
  return setupCode;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const localPage = (v) => { try { return LOCAL_HOSTS.has(new URL(v).hostname); } catch { return false; } };
/**
 * A browser on the server itself, not through a reverse proxy, doesn't need the code. A proxy that adds no
 * X-Forwarded-For (nginx's default) still shows: the browser names the public address it's on in Origin/Referer,
 * and a request that names no page at all is never taken as local.
 */
const isLocal = (req) => {
  if (!LOOPBACK.has(req.socket.remoteAddress) || req.get('x-forwarded-for') || req.get('forwarded')) return false;
  // a browser always names its page (Origin on a POST, Referer on a fetch); a request through a proxy on this machine
  // that adds no X-Forwarded-For, without either, could come from anywhere: it needs the code
  const pages = [req.get('origin'), req.get('referer')].filter(Boolean);
  return pages.length > 0 && pages.every(localPage);
};
/** Whether creating the first account from this request must go through the setup screen (with the code). */
export const setupRequiredFor = (req) => !hasUsers() && !isLocal(req);

const sameCode = (a, b) => {
  const norm = (v) => Buffer.from(String(v ?? '').toUpperCase().replace(/[\s-]+/g, ''));
  const x = norm(a);
  const y = norm(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
let failures = [];
function checkCode(req) {
  if (hasUsers()) throw new HttpError(409, 'This server is already set up. Sign in instead.');
  if (isLocal(req)) return;
  failures = failures.filter((t) => Date.now() - t < 15 * 60_000);
  if (failures.length >= 20) throw new HttpError(429, 'Too many wrong setup codes. Wait 15 minutes, or restart the server for a new code.');
  if (!sameCode(req.body?.setupCode ?? req.get('x-setup-code'), currentSetupCode())) {
    failures.push(Date.now());
    throw new HttpError(403, 'That setup code is not right. It is in the server log: the line that starts with "Setup code".', { setupCode: 'Wrong setup code.' });
  }
}
/** Setup-time checks (before the admin exists) or admin-only once set up. */
function setupOrAdmin(req, res, next) {
  if (!hasUsers()) { try { checkCode(req); return next(); } catch (e) { return next(e); } }
  authenticate(req, res, (err) => (err ? next(err) : requireAdmin(req, res, next)));
}

setup.get('/status', (req, res) => {
  const needsSetup = !hasUsers();
  res.json({
    needsSetup,
    codeRequired: needsSetup && !isLocal(req),
    siteName: getSetting('siteName'),
    // the address the browser used: a good default for the public address
    suggestedUrl: `${req.protocol}://${req.get('host')}`,
    cobordBuiltin: !!builtinCobord(),
    ...(needsSetup ? { settings: describeSettings(), timeZones: Intl.supportedValuesOf?.('timeZone') ?? [] } : {}),
  });
});

setup.post('/verify-code', (req, res) => { checkCode(req); res.json({ ok: true }); });

/** Sends a test email with the given (unsaved) settings, or the saved ones when left empty. */
setup.post('/test-email', setupOrAdmin, async (req, res) => {
  const b = req.body ?? {};
  const url = (b.smtpUrl || '').trim() || getSetting('smtpUrl');
  const from = (b.mailFrom || '').trim() || getSetting('mailFrom') || 'Trackr <no-reply@localhost>';
  const to = (b.to || req.user?.email || '').trim();
  if (!url) throw new HttpError(400, 'Enter the mail server address first.', { smtpUrl: 'Required to send email.' });
  if (!/^smtps?:\/\/\S+$/i.test(url)) throw new HttpError(400, 'Use smtp://… or smtps://user:password@host:port.', { smtpUrl: 'Not a mail server address.' });
  if (!/^\S+@\S+\.\S+$/.test(to)) throw new HttpError(400, 'Enter where to send the test email.', { to: 'A valid email address is required.' });
  try {
    const transport = nodemailer.createTransport(url, { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 });
    await transport.sendMail({ from, to, subject: '[Trackr] Test email', text: 'If you can read this, Trackr can send email notifications.' });
    res.json({ ok: true, to });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

/** Whether Trackr's server reaches co-bord's server at the given (or saved) address. */
setup.post('/check-cobord', setupOrAdmin, async (req, res) => {
  const url = ((req.body?.url || '').trim() || cobordUrl()).replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/?#]+$/i.test(url)) throw new HttpError(400, 'Use an address like http://cobord:8080.', { cobordUrl: 'Not an http(s) address.' });
  try {
    const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(6000), redirect: 'manual' });
    const body = await r.json().catch(() => null);
    if (r.ok && body) return res.json({ ok: true });
    res.json({ ok: false, error: r.ok ? 'That server answered, but it is not co-bord.' : `co-bord answered ${r.status}${body?.error ? `: ${body.error}` : ''}.` });
  } catch (e) {
    const reason = e.name === 'TimeoutError' ? 'no answer in 6 seconds' : e.cause?.code || e.cause?.errors?.[0]?.code || e.cause?.message || e.message;
    res.json({ ok: false, error: `Can't reach ${url} (${reason}).` });
  }
});

setup.get('/secret', setupOrAdmin, (_req, res) => res.json({ secret: randomSecret() }));

/** Finishes setup: the admin account, the settings and an optional first project, all at once. */
setup.post('/', (req, res) => {
  checkCode(req);
  const { admin = {}, settings = {}, project } = req.body ?? {};
  const errors = {};
  const email = String(admin.email ?? '').trim();
  const displayName = String(admin.displayName ?? '').trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = 'A valid email is required.';
  if (!displayName) errors.displayName = 'Your name is required.';
  if (String(admin.password ?? '').length < 8) errors.password = 'Use at least 8 characters.';
  let projectKey = null;
  if (project) {
    projectKey = String(project.key ?? '').trim().toUpperCase();
    if (!String(project.name ?? '').trim()) errors.projectName = 'Name the project, or skip this step.';
    if (!/^[A-Z][A-Z0-9]{1,9}$/.test(projectKey)) errors.projectKey = '2–10 letters or digits, starting with a letter.';
  }
  if (Object.keys(errors).length) throw new HttpError(400, 'Some fields need attention.', errors);
  // Only settings not fixed by environment variables are saved
  const editable = Object.fromEntries(Object.entries(settings).filter(([k]) => !lockedByEnv(k)));
  const user = tx(() => {
    if (hasUsers()) throw new HttpError(409, 'This server is already set up. Sign in instead.');
    saveSettings(editable);
    const info = db.prepare('INSERT INTO users (email, display_name, password_hash, role, avatar_color) VALUES (?,?,?,?,?)')
      .run(email, displayName, hashPassword(String(admin.password)), 'admin', pickColor(email));
    const uid = Number(info.lastInsertRowid);
    if (project) {
      const type = project.type === 'kanban' ? 'kanban' : 'scrum';
      const p = db.prepare('INSERT INTO projects (key, name, description, type, lead_id) VALUES (?,?,?,?,?)')
        .run(projectKey, String(project.name).trim(), '', type, uid);
      if (type === 'scrum') db.prepare('INSERT INTO sprints (project_id, name) VALUES (?, ?)').run(Number(p.lastInsertRowid), `${projectKey} Sprint 1`);
    }
    return db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  });
  setupCode = null;
  res.status(201).json({ session: { name: 'token', value: createSession(user.id) }, user: serializeMe(user), project: projectKey });
});

// ---------------- System settings → Server (admins) ----------------
setup.get('/settings', authenticate, requireAdmin, (_req, res) => res.json({ settings: describeSettings(), cobordBuiltin: !!builtinCobord(), timeZones: Intl.supportedValuesOf?.('timeZone') ?? [] }));
setup.put('/settings', authenticate, requireAdmin, (req, res) => {
  // password sign-in is changed in System settings → Sign-in, which makes sure nobody gets locked out (sso.js)
  const { passwordSignIn: _ignored, ...patch } = req.body ?? {};
  saveSettings(patch);
  res.json({ settings: describeSettings(), cobordBuiltin: !!builtinCobord() });
});
