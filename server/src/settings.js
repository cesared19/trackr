// Server settings: set in the web UI (first-run setup, then System settings → Server) and kept in the database.
// An environment variable, when set to a non-empty value, wins and the UI shows that setting as locked.
import crypto from 'node:crypto';
import { db, HttpError } from './db.js';

const TIMEZONES = (() => { try { return new Set(Intl.supportedValuesOf('timeZone')); } catch { return null; } })();
const httpUrl = (v) => /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(v);

export const SETTINGS = {
  siteName: { env: 'TRACKR_SITE_NAME', default: 'Trackr', check: (v) => v.length <= 60 || 'Use at most 60 characters.' },
  appUrl: { env: 'APP_URL', check: (v) => httpUrl(v) || 'Use an http(s) address like https://trackr.example.com.', clean: (v) => v.replace(/\/+$/, '') },
  allowSignup: { env: 'ALLOW_SIGNUP', type: 'bool', default: true },
  smtpUrl: { env: 'SMTP_URL', secret: true, check: (v) => /^smtps?:\/\/\S+$/i.test(v) || 'Use smtp://… or smtps://user:password@host:port.' },
  mailFrom: { env: 'MAIL_FROM', check: (v) => /@/.test(v) || 'Use an address like Trackr <trackr@example.com>.' },
  timezone: { env: 'TIMEZONE', default: 'America/Mexico_City', check: (v) => !TIMEZONES || TIMEZONES.has(v) || 'Unknown time zone.' },
  cobordUrl: { env: 'COBORD_URL', check: (v) => httpUrl(v) || 'Use the address of co-bord’s server, e.g. http://cobord:8080.', clean: (v) => v.replace(/\/+$/, '') },
  // how long a sign-in lasts: after this many days people sign in again (0: until they sign out)
  sessionMaxDays: { env: 'TRACKR_SESSION_DAYS', default: '0', check: (v) => (/^\d+$/.test(v) && Number(v) <= 365) || 'Use a number of days from 0 to 365.' },
  // who may still sign in with a password once single sign-on is on: everyone, or admins only (sso.js keeps it safe)
  passwordSignIn: { env: 'TRACKR_PASSWORD_SIGNIN', default: 'everyone', check: (v) => ['everyone', 'admins'].includes(v) || 'Use everyone or admins.' },
  cobordSsoSecret: { env: 'COBORD_SSO_SECRET', secret: true, check: (v) => v.length >= 16 || 'Use at least 16 characters.' },
  // incoming email (inboundEmail.js): the address people write to (trackr+KEY@… files into project KEY; notifications
  // say to reply to it), the mailbox Trackr reads, the webhook's token, the project for mail to the plain address,
  // and whether mail from people without an account is filed (reported by the Email account) or turned away
  inboundAddress: { env: 'TRACKR_INBOUND_ADDRESS', check: (v) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v) || 'Use a plain address like trackr@example.com.', clean: (v) => v.trim().toLowerCase() },
  imapUrl: { env: 'TRACKR_IMAP_URL', secret: true, check: (v) => /^imaps?:\/\/\S+$/i.test(v) || 'Use imaps://user:password@imap.example.com:993/INBOX.' },
  inboundToken: { env: 'TRACKR_INBOUND_TOKEN', secret: true, check: (v) => v.length >= 24 || 'Use at least 24 characters.' },
  inboundProject: { env: 'TRACKR_INBOUND_PROJECT', check: (v) => /^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(v) || 'Use a project key.', clean: (v) => v.trim().toUpperCase() },
  inboundUnknown: { env: 'TRACKR_INBOUND_UNKNOWN', default: 'reject', check: (v) => ['reject', 'accept'].includes(v) || 'Use reject or accept.' },
};

const fromEnv = (key) => {
  const v = process.env[SETTINGS[key].env];
  return v === undefined || v === '' ? undefined : v;
};
const parse = (key, raw) => (SETTINGS[key].type === 'bool' ? raw !== 'false' && raw !== '0' : raw);

let cache = null;
const stored = () => {
  if (!cache) cache = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
  return cache;
};
const listeners = new Set();
/** Called with the changed keys after settings are saved (e.g. to rebuild the mail transport). */
export const onSettingsChange = (fn) => listeners.add(fn);

export function getSetting(key) {
  const def = SETTINGS[key];
  if (!def) throw new Error(`Unknown setting ${key}`);
  const env = fromEnv(key);
  if (env !== undefined) return parse(key, env);
  const v = stored()[key];
  if (v !== undefined && v !== null && v !== '') return parse(key, v);
  return def.default ?? null;
}
export const lockedByEnv = (key) => fromEnv(key) !== undefined;

/** Validates and saves a partial update. Empty string clears a setting; secrets left undefined keep their value. */
export function saveSettings(patch = {}) {
  const errors = {};
  const writes = [];
  for (const [key, raw] of Object.entries(patch)) {
    const def = SETTINGS[key];
    if (!def || raw === undefined) continue;
    if (lockedByEnv(key)) { errors[key] = `Set by the ${def.env} environment variable.`; continue; }
    let value;
    if (def.type === 'bool') value = raw ? 'true' : 'false';
    else {
      value = String(raw ?? '').trim();
      if (value && def.clean) value = def.clean(value);
      if (value && def.check) { const ok = def.check(value); if (ok !== true) { errors[key] = ok; continue; } }
    }
    writes.push([key, value]);
  }
  if (Object.keys(errors).length) throw new HttpError(400, 'Some settings are not valid.', errors);
  const up = db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
  for (const [k, v] of writes) up.run(k, v);
  cache = null;
  const changed = writes.map(([k]) => k);
  if (changed.length) for (const fn of listeners) fn(changed);
  return changed;
}

/** For the UI: values (secrets only say whether they are set), where each comes from, and defaults. */
export function describeSettings() {
  return Object.fromEntries(Object.entries(SETTINGS).map(([key, def]) => {
    const value = getSetting(key);
    return [key, {
      value: def.secret ? null : value,
      isSet: value !== null && value !== '',
      locked: lockedByEnv(key),
      env: def.env,
      default: def.default ?? null,
      secret: !!def.secret,
    }];
  }));
}

export const randomSecret = () => crypto.randomBytes(32).toString('hex');
