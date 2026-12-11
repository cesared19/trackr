// Single sign-on with OpenID Connect: "Continue with Google", and any other OIDC provider (Microsoft Entra, Okta,
// Keycloak…) through the same settings. The authorization code flow with PKCE, state and nonce; the ID token's
// signature (from the provider's published keys), issuer, audience, expiry and nonce are checked here with Node's
// crypto, without a library. Plan and decisions: docs/SSO-PLAN.md.
//
//   web app ──POST /rest/auth/1/sso/:provider/start──▶ { url } (+ a cookie that ties the flow to this browser)
//   browser ──▶ provider ──▶ GET /auth/callback/:provider?code&state ──▶ Trackr checks it all, finds or makes the user
//   ──▶ redirect to /login?sso=<one-time code> ──POST /rest/auth/1/sso/exchange──▶ the usual Trackr session
//
// After that nothing changes: the session covers Docs, Whiteboards, Tests and the live editing sockets as before.
import crypto from 'node:crypto';
import { Router } from 'express';
import { db, tx, HttpError } from './db.js';
import { authenticate, requireAdmin, createSession, pickColor } from './auth.js';
import { publicUrl, serializeUser } from './issues.js';
import { serializeMe } from './userTypes.js';
import { getSetting, saveSettings, lockedByEnv } from './settings.js';
import { seal, open } from './secretBox.js';
import { limiter } from './rateLimit.js';
import { openInvitation, acceptInvitation } from './invitations.js';

const GOOGLE_ISSUER = 'https://accounts.google.com';
/** What each kind of provider is. `oidc` takes its issuer and name from the admin's settings. */
export const PROVIDERS = {
  google: {
    label: () => 'Google',
    // TRACKR_TEST_GOOGLE_ISSUER points Google at a stand-in provider, for Trackr's own tests only
    issuer: () => process.env.TRACKR_TEST_GOOGLE_ISSUER || GOOGLE_ISSUER,
    // Google's ID tokens name the issuer with or without https://
    issuers: (iss) => (iss === GOOGLE_ISSUER ? [GOOGLE_ISSUER, 'accounts.google.com'] : [iss]),
    // a Google Workspace account carries its domain in "hd"; an email address alone doesn't prove the organization
    domainOf: (claims) => claims.hd ?? null,
    authParams: (cfg) => ({ prompt: 'select_account', ...(cfg.allowedDomains.length === 1 ? { hd: cfg.allowedDomains[0] } : {}) }),
  },
  oidc: {
    label: (cfg) => cfg.label || 'single sign-on',
    issuer: (cfg) => cfg.issuer || null,
    issuers: (iss) => [iss],
    domainOf: (claims) => String(claims.email ?? '').split('@')[1]?.toLowerCase() ?? null,
    authParams: () => ({}),
  },
};
const FLOW_TTL = 10 * 60 * 1000; // a sign-in must finish within 10 minutes
const HANDOFF_TTL = 60 * 1000;   // the one-time code in the redirect is good for a minute
const COOKIE = 'trackr_sso';
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const random = (n = 32) => crypto.randomBytes(n).toString('base64url');

// ---------------- provider settings ----------------
const DEFAULTS = { enabled: false, clientId: '', allowedDomains: [], autoCreate: false, userTypeId: null, label: '', issuer: '' };
export function providerConfig(id) {
  const row = db.prepare('SELECT * FROM sso_providers WHERE id = ?').get(id);
  const cfg = { ...DEFAULTS, ...(row ? JSON.parse(row.config) : {}) };
  return { ...cfg, hasClientSecret: !!row?.client_secret_enc, clientSecret: () => (row?.client_secret_enc ? open(row.client_secret_enc) : null) };
}
const redirectUri = (id) => `${publicUrl()}/auth/callback/${id}`;
const isLocalUrl = (u) => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(u);
const urlOk = () => publicUrl().startsWith('https://') || isLocalUrl(publicUrl());
const ready = (cfg, id) => !!(cfg.clientId && cfg.hasClientSecret && PROVIDERS[id].issuer(cfg));
export const enabledProviders = () => Object.keys(PROVIDERS)
  .map((id) => [id, providerConfig(id)])
  .filter(([id, cfg]) => cfg.enabled && ready(cfg, id))
  .map(([id, cfg]) => ({ id, label: PROVIDERS[id].label(cfg) }));

// ---------------- discovery, keys, tokens ----------------
const cache = new Map(); // url → { at, value }
async function getJson(url, maxAge) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < maxAge) return hit.value;
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const value = await res.json();
  cache.set(url, { at: Date.now(), value });
  return value;
}
async function discover(issuer) {
  const doc = await getJson(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, 3600_000);
  if (doc.issuer !== issuer.replace(/\/$/, '') && doc.issuer !== issuer) throw new Error(`The provider says its issuer is ${doc.issuer}, not ${issuer}.`);
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) if (!doc[k]) throw new Error(`The provider's settings lack ${k}.`);
  return doc;
}
let lastKeyRefresh = 0;
async function signingKey(jwksUri, kid) {
  const find = (jwks) => jwks.keys?.find((k) => k.kid === kid && k.kty === 'RSA' && (!k.use || k.use === 'sig'));
  let jwk = find(await getJson(jwksUri, 3600_000));
  if (!jwk && Date.now() - lastKeyRefresh > 60_000) { // keys rotate: look again, at most once a minute
    lastKeyRefresh = Date.now();
    cache.delete(jwksUri);
    jwk = find(await getJson(jwksUri, 0));
  }
  if (!jwk) throw new Error('The ID token is signed with a key the provider doesn\'t publish.');
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}
/** Checks an ID token and returns its claims. */
export async function verifyIdToken(idToken, { jwksUri, issuers, clientId, nonce, now = Date.now() }) {
  const parts = String(idToken ?? '').split('.');
  if (parts.length !== 3) throw new Error('The provider sent no valid ID token.');
  const [h, p, s] = parts;
  const header = JSON.parse(Buffer.from(h, 'base64url').toString());
  if (header.alg !== 'RS256') throw new Error(`ID tokens signed with ${header.alg} aren't accepted.`);
  const key = await signingKey(jwksUri, header.kid);
  if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) throw new Error('The ID token\'s signature is wrong.');
  const c = JSON.parse(Buffer.from(p, 'base64url').toString());
  const t = Math.floor(now / 1000), skew = 120;
  if (!issuers.includes(c.iss)) throw new Error(`The ID token comes from ${c.iss}, not the provider.`);
  const aud = [].concat(c.aud);
  if (!aud.includes(clientId) || (aud.length > 1 && c.azp !== clientId)) throw new Error('The ID token is for another application.');
  if (typeof c.exp !== 'number' || c.exp < t - skew) throw new Error('The ID token has expired.');
  if (typeof c.iat === 'number' && c.iat > t + skew) throw new Error('The ID token is dated in the future; check this server\'s clock.');
  if (!nonce || c.nonce !== nonce) throw new Error('The ID token doesn\'t belong to this sign-in.');
  if (!c.sub) throw new Error('The ID token names no account.');
  return c;
}

// ---------------- who signs in ----------------
const log = (provider, outcome, { email = null, userId = null, detail = '', ip = null } = {}) => {
  db.prepare('INSERT INTO sign_in_log (provider, email, user_id, outcome, detail, ip) VALUES (?, ?, ?, ?, ?, ?)').run(provider, email, userId, outcome, detail, ip);
  db.prepare('DELETE FROM sign_in_log WHERE id <= (SELECT MAX(id) - 1000 FROM sign_in_log)').run();
};
class Refused extends Error {}
const verified = (c) => c.email_verified === true || c.email_verified === 'true';

/** Finds (or, when allowed, creates) the Trackr person for a provider's account. Returns { user, outcome }. */
export function resolveUser(providerId, cfg, c, { inviteHash = null } = {}) {
  const kind = PROVIDERS[providerId];
  // signing up from an invitation: the account it was sent to, from any domain (someone chose to invite them)
  const invite = inviteHash && db.prepare('SELECT * FROM invitations WHERE token_hash = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?')
    .get(inviteHash, new Date().toISOString());
  if (inviteHash && !invite) throw new Refused('This invitation is no longer valid. Ask the person who invited you for a new one.');
  if (invite) {
    if (!verified(c) || String(c.email ?? '').toLowerCase() !== invite.email.toLowerCase()) {
      throw new Refused(`This invitation is for ${invite.email}. Choose that ${kind.label(cfg)} account.`);
    }
    if (!db.prepare('SELECT 1 FROM users WHERE lower(email) = lower(?)').get(invite.email)) {
      const name = String(c.name || [c.given_name, c.family_name].filter(Boolean).join(' ') || invite.email.split('@')[0]).slice(0, 120);
      const user = acceptInvitation(invite, { displayName: name });
      db.prepare(`INSERT INTO identities (provider, subject, user_id, email, last_login_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
        .run(providerId, String(c.sub), user.id, invite.email);
      return { user, outcome: 'created' };
    }
  }
  const domain = kind.domainOf(c);
  if (!invite && cfg.allowedDomains.length && !cfg.allowedDomains.includes(String(domain ?? '').toLowerCase())) {
    throw new Refused(`Use your ${cfg.allowedDomains.join(' or ')} ${kind.label(cfg)} account.`);
  }
  const subject = String(c.sub);
  const ident = db.prepare('SELECT * FROM identities WHERE provider = ? AND subject = ?').get(providerId, subject);
  const email = c.email ? String(c.email).trim() : null;
  let user, outcome = 'signed-in';
  if (ident) {
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(ident.user_id);
  } else {
    if (!email || !verified(c)) throw new Refused(`Your ${kind.label(cfg)} account has no verified email address.`);
    user = db.prepare("SELECT * FROM users WHERE lower(email) = lower(?) AND kind = 'person'").get(email);
    if (user) outcome = 'linked';
    else if (cfg.autoCreate) {
      const name = String(c.name || [c.given_name, c.family_name].filter(Boolean).join(' ') || email.split('@')[0]).slice(0, 120);
      const type = cfg.userTypeId && db.prepare('SELECT 1 FROM user_types WHERE id = ?').get(Number(cfg.userTypeId)) ? Number(cfg.userTypeId) : null;
      // no password: they sign in with the provider (an admin can still set one in People)
      const id = Number(db.prepare("INSERT INTO users (email, display_name, password_hash, role, avatar_color, user_type_id) VALUES (?, ?, '', 'member', ?, ?)")
        .run(email, name, pickColor(email), type).lastInsertRowid);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      outcome = 'created';
    } else {
      throw new Refused(`There's no Trackr account for ${email}. Ask an administrator to add you.`);
    }
  }
  if (!user || user.kind !== 'person') throw new Refused('This account can\'t sign in.');
  if (!user.active) throw new Refused('Your Trackr account is deactivated. Ask an administrator.');
  db.prepare(`INSERT INTO identities (provider, subject, user_id, email, last_login_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT (provider, subject) DO UPDATE SET email = excluded.email, last_login_at = excluded.last_login_at`).run(providerId, subject, user.id, email);
  return { user, outcome };
}

// ---------------- the flow ----------------
const cookies = (req) => Object.fromEntries(String(req.headers.cookie ?? '').split(';').map((p) => p.trim().split('=')).filter(([k]) => k).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const safeReturn = (v) => (typeof v === 'string' && /^\/(?![/\\])/.test(v) ? v.slice(0, 500) : '/');

// The deep link the iOS, Android, macOS and Windows apps register, to get back from the system browser
const APP_SCHEME = /^[a-z][a-z0-9+.-]{1,30}$/.test(process.env.TRACKR_APP_SCHEME ?? '') ? process.env.TRACKR_APP_SCHEME : 'trackr';
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/; // base64url of a SHA-256

/** Records a new sign-in and returns the provider's address to send the browser to. */
async function beginFlow(req, res, { id, test = false, returnTo = '/', appChallenge = null, invite = null }) {
  // from an invitation's page: checked now, so a bad link says so before going to the provider
  const inviteHash = invite ? sha256(String(invite)) : null;
  if (invite) openInvitation(String(invite));
  const kind = PROVIDERS[id];
  if (!kind) throw new HttpError(404, 'Unknown sign-in provider.');
  const cfg = providerConfig(id);
  if (!ready(cfg, id)) throw new HttpError(400, `Sign-in with ${kind.label(cfg)} isn't set up yet.`);
  if (!cfg.enabled && !test) throw new HttpError(400, `Sign-in with ${kind.label(cfg)} is turned off.`);
  if (!urlOk()) throw new HttpError(400, 'Single sign-on needs Trackr\'s address (System settings → Server) to start with https://.');
  let doc;
  try { doc = await discover(kind.issuer(cfg)); } catch (e) { throw new HttpError(502, `Couldn't reach ${kind.label(cfg)}: ${e.message}`); }
  const state = random(), verifier = random(48), nonce = random(), browser = random();
  db.prepare('DELETE FROM sso_states WHERE created_at < ?').run(Date.now() - FLOW_TTL);
  db.prepare('INSERT INTO sso_states (state, provider, verifier, nonce, browser, return_to, test_by, app_challenge, invite_hash, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(state, id, verifier, nonce, sha256(browser), safeReturn(returnTo), test ? req.user.id : null, appChallenge, inviteHash, Date.now());
  // the callback must come back to the browser that started (stops someone signing you in to their account)
  res.setHeader('Set-Cookie', `${COOKIE}=${browser}; Path=/auth/callback; HttpOnly; SameSite=Lax; Max-Age=600${publicUrl().startsWith('https://') ? '; Secure' : ''}`);
  const url = new URL(doc.authorization_endpoint);
  const params = {
    response_type: 'code', client_id: cfg.clientId, redirect_uri: redirectUri(id), scope: 'openid email profile',
    state, nonce, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    // an invited guest's account is usually from another domain: don't narrow Google's account chooser to ours
    ...(invite ? {} : kind.authParams(cfg)),
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

// the web app: POST, answers with the address (and sets the cookie in this browser)
async function start(req, res) {
  const test = req.body?.test === true;
  if (test) { authenticate(req, res, () => {}); requireAdmin(req, res, () => {}); }
  res.json({ url: await beginFlow(req, res, { id: req.params.provider, test, returnTo: req.body?.returnTo, invite: req.body?.invite ?? null }) });
}

// The apps open this in the system browser (Google doesn't allow signing in inside an app's web view). The app keeps a
// secret verifier and sends only its SHA-256 here; the one-time code comes back through the app's deep link and is
// only good together with that verifier, so another app catching the deep link gets nothing.
async function appStart(req, res) {
  const challenge = String(req.query.challenge ?? '');
  if (!CHALLENGE.test(challenge)) throw new HttpError(400, 'Update the Trackr app to sign in this way.');
  res.redirect(302, await beginFlow(req, res, { id: req.params.provider, returnTo: req.query.returnTo, appChallenge: challenge }));
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** The page the system browser shows at the end of an app's sign-in: it hands over to the app through its deep link. */
function backToApp(res, params) {
  const link = `${APP_SCHEME}://signed-in?${new URLSearchParams(params)}`;
  const ok = !!params.code;
  res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer').type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Back to Trackr</title>
<style>body{font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f7f7fb;color:#1d1d2c}
main{max-width:340px;padding:28px;text-align:center}a{display:inline-block;margin-top:14px;padding:10px 18px;border-radius:8px;background:#4c3fd1;color:#fff;text-decoration:none;font-weight:600}
p{color:#5b5b70}@media(prefers-color-scheme:dark){body{background:#11121a;color:#e9e9f2}p{color:#a5a5b8}}</style></head>
<body><main><h1>${ok ? 'Signed in' : 'Couldn\'t sign in'}</h1><p>${ok ? 'Going back to the Trackr app…' : esc(params.error)}</p>
<a id="back" href="${esc(link)}">${ok ? 'Open Trackr' : 'Back to Trackr'}</a>
<p style="font-size:13px">You can close this window afterwards.</p></main>
<script>setTimeout(function(){location.replace(document.getElementById('back').href)},150)</script></body></html>`);
}

async function callback(req, res) {
  const id = req.params.provider;
  const kind = PROVIDERS[id];
  let app = false; // known once the flow is found: an app's sign-in goes back to the app, not to /login
  const refuse = (msg) => (app ? backToApp(res, { error: msg }) : res.redirect(303, `/login?ssoError=${encodeURIComponent(msg)}`));
  const fail = (msg, extra = {}) => {
    log(id ?? 'unknown', 'failed', { detail: msg, ip: req.ip, ...extra });
    refuse(msg);
  };
  const clear = `${COOKIE}=; Path=/auth/callback; HttpOnly; SameSite=Lax; Max-Age=0`;
  res.setHeader('Set-Cookie', clear);
  if (!kind) return res.redirect(303, '/login');
  const flow = db.prepare('SELECT * FROM sso_states WHERE state = ?').get(String(req.query.state ?? ''));
  if (flow) db.prepare('DELETE FROM sso_states WHERE state = ?').run(flow.state); // one use
  app = !!flow?.app_challenge;
  if (!flow || flow.provider !== id || Date.now() - flow.created_at > FLOW_TTL) return fail('This sign-in link has expired. Try again.');
  if (sha256(cookies(req)[COOKIE] ?? '') !== flow.browser) return fail('Start signing in from this browser\'s Trackr page.');
  const cfg = providerConfig(id);
  const label = kind.label(cfg);
  const done = (kindOf, payload) => {
    const code = random();
    db.prepare('DELETE FROM sso_handoffs WHERE created_at < ?').run(Date.now() - HANDOFF_TTL);
    db.prepare('INSERT INTO sso_handoffs (code, kind, payload, created_at) VALUES (?, ?, ?, ?)').run(sha256(code), kindOf, JSON.stringify(payload), Date.now());
    return code;
  };
  if (req.query.error) {
    const msg = req.query.error === 'access_denied' ? `Signing in with ${label} was cancelled.` : `${label} said: ${String(req.query.error_description || req.query.error).slice(0, 200)}`;
    if (flow.test_by) return res.redirect(303, `/admin/sign-in?ssoTest=${done('test', { ok: false, error: msg })}`);
    return fail(msg);
  }
  let claims;
  try {
    const doc = await discover(kind.issuer(cfg));
    const tokenRes = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: String(req.query.code ?? ''), redirect_uri: redirectUri(id),
        client_id: cfg.clientId, client_secret: cfg.clientSecret() ?? '', code_verifier: flow.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const tokens = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok) throw new Error(`${label} refused the sign-in: ${tokens.error_description || tokens.error || tokenRes.status}`);
    claims = await verifyIdToken(tokens.id_token, { jwksUri: doc.jwks_uri, issuers: kind.issuers(doc.issuer), clientId: cfg.clientId, nonce: flow.nonce });
  } catch (e) {
    if (flow.test_by) return res.redirect(303, `/admin/sign-in?ssoTest=${done('test', { ok: false, error: e.message })}`);
    return fail(`Couldn't sign in with ${label}. ${e.message}`);
  }

  // an admin's test: say what came back and who it would be, change nothing
  if (flow.test_by) {
    const domain = kind.domainOf(claims);
    const ident = db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').get(id, String(claims.sub));
    const match = ident ? db.prepare('SELECT * FROM users WHERE id = ?').get(ident.user_id)
      : claims.email && db.prepare("SELECT * FROM users WHERE lower(email) = lower(?) AND kind = 'person'").get(String(claims.email));
    const allowed = !cfg.allowedDomains.length || cfg.allowedDomains.includes(String(domain ?? '').toLowerCase());
    log(id, 'tested', { email: claims.email ?? null, userId: flow.test_by, detail: 'Test sign-in by an administrator', ip: req.ip });
    return res.redirect(303, `/admin/sign-in?ssoTest=${done('test', {
      ok: true, provider: id, email: claims.email ?? null, emailVerified: verified(claims), name: claims.name ?? null, domain, allowed,
      wouldBe: !allowed ? 'refused: not one of the allowed domains'
        : match ? `${match.display_name}${ident ? '' : ' (linked on first sign-in, by email)'}${match.active ? '' : ', but deactivated'}`
          : cfg.autoCreate ? 'a new Trackr account' : 'refused: no Trackr account with this email',
    })}`);
  }

  let user, outcome;
  try {
    ({ user, outcome } = tx(() => resolveUser(id, cfg, claims, { inviteHash: flow.invite_hash })));
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    log(id, 'refused', { email: claims.email ?? null, detail: e.message, ip: req.ip });
    return refuse(e.message);
  }
  log(id, outcome, { email: claims.email ?? null, userId: user.id, ip: req.ip });
  // the session itself is made when the code is swapped, so a code nobody swaps (or swaps wrongly) leaves nothing behind
  const code = done('session', { userId: user.id, appChallenge: flow.app_challenge ?? null });
  if (app) return backToApp(res, { code, next: flow.return_to });
  res.redirect(303, `/login?sso=${code}&next=${encodeURIComponent(flow.return_to)}`);
}

function takeHandoff(code, kindOf) {
  const row = db.prepare('SELECT * FROM sso_handoffs WHERE code = ? AND kind = ?').get(sha256(String(code ?? '')), kindOf);
  if (row) db.prepare('DELETE FROM sso_handoffs WHERE code = ?').run(row.code);
  if (!row || Date.now() - row.created_at > HANDOFF_TTL) return null;
  return JSON.parse(row.payload);
}

// a generous per-address limit on starting and finishing sign-ins (stops floods, not people)
const ssoRequests = limiter('sso', { max: 120, windowMs: 60_000 });
const ssoLimit = (req, _res, next) => {
  const wait = ssoRequests.blocked(req.ip);
  if (wait) throw new HttpError(429, `Too many sign-in attempts. Try again in ${wait} seconds.`);
  ssoRequests.hit(req.ip);
  next();
};

// /rest/auth/1/sso: start a sign-in, and swap the one-time code for a session
export const ssoAuth = Router();
ssoAuth.post('/sso/:provider/start', ssoLimit, start);
ssoAuth.post('/sso/exchange', ssoLimit, (req, res) => {
  const h = takeHandoff(req.body?.code, 'session');
  if (!h) throw new HttpError(400, 'This sign-in has expired. Try again.');
  // an app's sign-in: only the app that started it knows the verifier
  if (h.appChallenge && crypto.createHash('sha256').update(String(req.body?.verifier ?? '')).digest('base64url') !== h.appChallenge) {
    throw new HttpError(400, 'This sign-in was started by another app. Try again.');
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(h.userId);
  if (!user) throw new HttpError(401, 'Your Trackr account is deactivated.');
  res.json({ session: { name: 'token', value: createSession(user.id) }, user: serializeMe(user) });
});
/** GET /auth/callback/:provider, outside /rest: where providers send people back */
export const ssoCallback = (req, res, next) => {
  if (ssoRequests.blocked(req.ip)) return res.status(429).type('text').send('Too many sign-in attempts. Wait a minute and try again.');
  ssoRequests.hit(req.ip);
  callback(req, res).catch(next);
};
/** GET /auth/sso/:provider/app?challenge=…: where the apps start, in the system browser */
export const ssoAppStart = (req, res, next) => appStart(req, res).catch((e) => {
  if (!(e instanceof HttpError)) return next(e);
  backToApp(res.status(e.status), { error: e.message });
});

// ---------------- System settings → Sign-in (admins) ----------------
const passwordAdminsExist = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND kind = 'person' AND password_hash != ''").get().n > 0;
function describe() {
  return {
    appUrl: publicUrl(),
    appUrlOk: urlOk(),
    passwordSignIn: getSetting('passwordSignIn'),
    passwordSignInLocked: lockedByEnv('passwordSignIn'),
    sessionMaxDays: Number(getSetting('sessionMaxDays')) || 0,
    sessionMaxDaysLocked: lockedByEnv('sessionMaxDays'),
    providers: Object.keys(PROVIDERS).map((id) => {
      const { clientSecret, ...cfg } = providerConfig(id);
      return { id, name: PROVIDERS[id].label(cfg), ...cfg, ready: ready(cfg, id), redirectUri: redirectUri(id) };
    }),
    log: db.prepare(`SELECT l.*, u.display_name FROM sign_in_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 40`).all()
      .map((l) => ({ at: l.at, provider: l.provider, email: l.email, user: l.display_name ?? null, outcome: l.outcome, detail: l.detail })),
  };
}
export const signInAdmin = Router();
signInAdmin.use(authenticate, requireAdmin);
signInAdmin.get('/', (_req, res) => res.json(describe()));
signInAdmin.put('/sessions', (req, res) => {
  saveSettings({ sessionMaxDays: String(req.body?.sessionMaxDays ?? '0') });
  res.json(describe());
});

signInAdmin.put('/providers/:id', (req, res) => {
  const id = req.params.id;
  if (!PROVIDERS[id]) throw new HttpError(404, 'Unknown sign-in provider.');
  const b = req.body ?? {};
  const cur = providerConfig(id);
  const next = {
    enabled: b.enabled ?? cur.enabled,
    clientId: b.clientId !== undefined ? String(b.clientId).trim() : cur.clientId,
    allowedDomains: b.allowedDomains !== undefined
      ? [...new Set([].concat(b.allowedDomains).flatMap((d) => String(d).split(/[\s,]+/)).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean))]
      : cur.allowedDomains,
    autoCreate: b.autoCreate ?? cur.autoCreate,
    userTypeId: b.userTypeId !== undefined ? (b.userTypeId ? String(b.userTypeId) : null) : cur.userTypeId,
    label: b.label !== undefined ? String(b.label).trim().slice(0, 40) : cur.label,
    issuer: b.issuer !== undefined ? String(b.issuer).trim().replace(/\/+$/, '') : cur.issuer,
  };
  const errors = {};
  for (const d of next.allowedDomains) if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) errors.allowedDomains = `${d} isn't a domain like example.com.`;
  if (id === 'oidc' && next.issuer && !/^https:\/\/\S+$/.test(next.issuer) && !isLocalUrl(next.issuer)) errors.issuer = 'Use the provider\'s https:// issuer address.';
  const hasSecret = b.clientSecret ? true : cur.hasClientSecret;
  if (next.enabled) {
    if (!next.clientId) errors.clientId = 'Paste the client ID first.';
    if (!hasSecret) errors.clientSecret = 'Paste the client secret first.';
    if (id === 'oidc' && !next.issuer) errors.issuer = 'Give the provider\'s issuer address.';
    if (!urlOk()) errors.enabled = 'Trackr\'s address (System settings → Server) must start with https:// first.';
  }
  // making accounts for anyone with a Google account would open Trackr to the world
  if (next.autoCreate && !next.allowedDomains.length) errors.autoCreate = 'Name the allowed domains before letting Trackr create accounts.';
  if (!next.enabled && cur.enabled && getSetting('passwordSignIn') === 'admins' && enabledProviders().filter((p) => p.id !== id).length === 0) {
    errors.enabled = 'Turn password sign-in back on for everyone first, or people couldn\'t sign in at all.';
  }
  if (Object.keys(errors).length) throw new HttpError(400, '', errors);
  db.prepare(`INSERT INTO sso_providers (id, config, client_secret_enc) VALUES (?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET config = excluded.config, client_secret_enc = COALESCE(excluded.client_secret_enc, sso_providers.client_secret_enc),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
    .run(id, JSON.stringify(next), b.clientSecret ? seal(String(b.clientSecret).trim()) : null);
  cache.clear();
  res.json(describe());
});

signInAdmin.put('/password', (req, res) => {
  const v = req.body?.passwordSignIn;
  if (v === 'admins') {
    if (!enabledProviders().length) throw new HttpError(400, '', { passwordSignIn: 'Turn on a sign-in provider first.' });
    if (!passwordAdminsExist()) throw new HttpError(400, '', { passwordSignIn: 'At least one administrator needs a password, so Trackr can\'t be locked out.' });
  }
  saveSettings({ passwordSignIn: v });
  res.json(describe());
});

signInAdmin.get('/test/:code', (req, res) => {
  const h = takeHandoff(req.params.code, 'test');
  if (!h) throw new HttpError(404, 'This test result has expired. Run the test again.');
  res.json(h);
});

/** How each person signs in, for People (admins). */
export const identitiesOf = (userId) => db.prepare('SELECT provider, email, last_login_at FROM identities WHERE user_id = ? ORDER BY provider').all(userId)
  .map((i) => ({ provider: i.provider, email: i.email, lastLogin: i.last_login_at }));
signInAdmin.delete('/identities/:userId/:provider', (req, res) => {
  db.prepare('DELETE FROM identities WHERE user_id = ? AND provider = ?').run(Number(req.params.userId), req.params.provider);
  res.json({ identities: identitiesOf(Number(req.params.userId)), user: serializeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.userId))) });
});

/** Password sign-in may be for admins only: everyone else uses single sign-on (API tokens still work for all). */
export function passwordAllowedFor(user) {
  // guests come from outside, without the organization's sign-in: they keep their password
  return getSetting('passwordSignIn') !== 'admins' || user.role === 'admin' || !!user.is_guest;
}
