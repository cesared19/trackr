import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, useParams } from 'react-router-dom';
import {
  Bell, BellOff, CalendarClock, Fingerprint, ImageUp, KeyRound, Languages, LogOut, Mail, ShieldCheck, SlidersHorizontal, Trash2, UserRound,
} from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, Spinner, formatDate, timeAgo } from '../components/ui.jsx';
import { useTheme } from '../lib/theme.js';
import { tr, trn } from '../i18n.js';

// Profile settings, in sections like other tools' account settings: a list on the left, one section at a time.
const SECTIONS = [
  ['', 'Profile', UserRound], ['preferences', 'Preferences', SlidersHorizontal], ['notifications', 'Notifications', Bell],
  ['security', 'Security', ShieldCheck], ['tokens', 'API tokens', KeyRound],
];

export default function Profile() {
  const { section = '' } = useParams();
  const { user } = useApp();
  const current = SECTIONS.find(([k]) => k === section) ?? SECTIONS[0];
  const Body = { '': ProfileSection, preferences: PreferencesSection, notifications: NotificationsSection, security: SecuritySection, tokens: TokensSection }[current[0]];
  return (
    <div className="page settings-page">
      <div className="settings-shell">
        <aside className="settings-nav" aria-label={tr("Your settings")}>
          <div className="settings-who">
            <Avatar user={user} size={40} />
            <div className="settings-who-text"><strong>{user.displayName}</strong><span className="muted small">{user.emailAddress}</span></div>
          </div>
          <nav>
            {SECTIONS.map(([k, label, Icon]) => (
              <NavLink key={k} end to={k ? `/profile/${k}` : '/profile'} className="side-link"><span className="side-icon"><Icon size={17} /></span>{tr(label)}</NavLink>
            ))}
          </nav>
        </aside>
        <main className="settings-main">
          <Body />
        </main>
      </div>
    </div>
  );
}

/** A section's title and what it's for. */
const Head = ({ title, children }) => (
  <header className="settings-head"><h1>{title}</h1>{children && <p className="muted">{children}</p>}</header>
);
/** A row: what the setting is on the left, its control on the right. */
const Row = ({ label, hint, children, htmlFor }) => (
  <div className="setting-row">
    <div className="setting-label">{htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}{hint && <span className="muted small">{hint}</span>}</div>
    <div className="setting-control">{children}</div>
  </div>
);
/** A choice shown as cards: [value, title, description, Icon]. */
const ChoiceCards = ({ name, label, value, options, onChange, columns = options.length }) => (
  <div className="choice-cards" role="radiogroup" aria-label={label} style={{ '--cols': columns }}>
    {options.map(([v, title, about, Icon, lang]) => (
      <label key={v} className={`choice-card${value === v ? ' on' : ''}`} lang={lang}>
        <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />
        {Icon && <span className="choice-icon"><Icon size={18} /></span>}
        <span className="choice-title">{title}</span>
        {about && <span className="choice-about muted small">{about}</span>}
      </label>
    ))}
  </div>
);

function ProfileSection() {
  const { user, setUser, toast, loadMeta } = useApp();
  const [name, setName] = useState(user.displayName);
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault(); setError(null);
    try {
      const u = await api.updateUser(user.accountId, { displayName: name.trim() });
      setUser({ ...user, ...u }); loadMeta(); toast(tr("Profile saved"), 'success');
    } catch (err) { setError(err); }
  };
  return (
    <>
      <Head title={tr("Profile")}>{tr("How you appear to everyone in Trackr.")}</Head>
      <section className="settings-panel">
        <PhotoRow user={user} onChange={(u) => { setUser({ ...user, avatarImage: u.avatarImage, avatarUrls: u.avatarUrls }); loadMeta?.(); }} toast={toast} />
        <form onSubmit={save}>
          <ErrorBanner error={error} />
          <Row label={tr("Full name")} htmlFor="profile-name">
            <div className="inline-save">
              <input id="profile-name" required value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn btn-primary" disabled={!name.trim() || name.trim() === user.displayName}>{tr("Save")}</button>
            </div>
          </Row>
        </form>
        <Row label={tr("Email")} hint={tr("Used to sign in and for notifications. An administrator can change it.")}><span>{user.emailAddress}</span></Row>
        <Row label={tr("Role")}><span>{user.role === 'admin' ? tr("Administrator") : tr("Member")}{user.userType && <span className="muted"> · {tr(user.userType.name)}</span>}</span></Row>
      </section>
    </>
  );
}

function PreferencesSection() {
  const { user, setUser, toast } = useApp();
  const [theme, setTheme] = useTheme();
  const setLanguage = async (language) => {
    try {
      await api.updateUser(user.accountId, { language });
      setUser({ ...user, language }); // Trackr then reloads in it
    } catch (err) { toast(err.message, 'error'); }
  };
  const chooseTheme = (v) => { setTheme(v); setUser({ ...user, theme: v }); api.updateUser(user.accountId, { theme: v }).catch((e) => toast(e.message, 'error')); };
  return (
    <>
      <Head title={tr("Preferences")}>{tr("How Trackr looks and speaks to you, on every device you sign in on.")}</Head>
      <section className="settings-panel">
        <h2>{tr("Language")}</h2>
        <p className="muted small">{tr("One setting for all of Trackr, Stock and Insights included.")}</p>
        <ChoiceCards name="language" label={tr("Language")} value={user.language ?? 'en'} onChange={setLanguage} options={[
          ['en', 'English', null, Languages, 'en'], ['es', 'Español', null, Languages, 'es'],
        ]} />
      </section>
      <section className="settings-panel">
        <h2>{tr("Theme")}</h2>
        <p className="muted small">{tr("Also in the top bar. Whiteboards follow it.")}</p>
        <div className="choice-cards theme-cards" role="radiogroup" aria-label={tr("Theme")} style={{ '--cols': 3 }}>
          {[['light', tr("Light")], ['dark', tr("Dark")], ['system', tr("System")]].map(([v, label]) => (
            <label key={v} className={`choice-card theme-card${theme === v ? ' on' : ''}`}>
              <input type="radio" name="theme" checked={theme === v} onChange={() => chooseTheme(v)} />
              <span className={`theme-preview theme-preview-${v}`} aria-hidden="true"><i /><i /><i /></span>
              <span className="choice-title">{label}</span>
            </label>
          ))}
        </div>
      </section>
    </>
  );
}

function NotificationsSection() {
  const { user, setUser, toast } = useApp();
  const mode = user.emailNotifications === false ? 'off' : user.emailDigest ? 'digest' : 'each';
  const setMode = async (m) => {
    const patch = { emailNotifications: m !== 'off', emailDigest: m === 'digest' };
    const before = user;
    setUser({ ...user, ...patch }); // at once; put back if the server says no
    try { await api.updateUser(user.accountId, patch); } catch (e) { setUser(before); toast(e.message, 'error'); return; }
    toast(m === 'off' ? tr("Email notifications off") : m === 'digest' ? tr("You'll get one email a day") : tr("You'll get an email for each change"), 'success');
  };
  return (
    <>
      <Head title={tr("Notifications")}>{tr("About issues you're assigned to, reported or watch (or that the project's notification settings send you), and when someone @mentions you.")}</Head>
      <section className="settings-panel">
        <h2>{tr("Email")}</h2>
        <ChoiceCards name="notify-mode" label={tr("Email notifications")} value={mode} onChange={setMode} columns={1} options={[
          ['each', tr("Email me as things happen"), tr("One email for each change, a few minutes after it."), Mail],
          ['digest', tr("One email a day"), tr("A digest of everything since the last one."), CalendarClock],
          ['off', tr("No emails"), tr("You still see everything in Trackr."), BellOff],
        ]} />
      </section>
    </>
  );
}

function SecuritySection() {
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.mySecurity().then(setData).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const signOutOthers = async () => {
    if (!confirm(tr("Sign out of Trackr everywhere else? This browser stays signed in; API tokens keep working."))) return;
    try { const r = await api.signOutOthers(); toast(trn(r.signedOut, 'Signed out of {0} other place.', 'Signed out of {0} other places.'), 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  };
  const provider = (p) => (p === 'google' ? 'Google' : tr("Single sign-on"));
  return (
    <>
      <Head title={tr("Security")}>{tr("How you sign in to Trackr, and where you're signed in.")}</Head>
      <ErrorBanner error={error} />
      {!data ? <Spinner /> : (
        <>
          <section className="settings-panel">
            <h2>{tr("Ways to sign in")}</h2>
            <ul className="signin-list">
              {data.hasPassword && (
                <li><span className="choice-icon"><KeyRound size={18} /></span><div><strong>{tr("Password")}</strong>
                  <span className="muted small">{data.passwordSignIn ? tr("You can sign in with your email and password.") : tr("Only administrators sign in with a password here; yours still works for the apps' API tokens.")}</span></div></li>
              )}
              {data.signIn.map((i) => (
                <li key={i.provider}><span className="choice-icon"><Fingerprint size={18} /></span><div><strong>{provider(i.provider)}</strong>
                  <span className="muted small">{i.email}{i.lastLogin ? ` · ${tr('last used {0}', [timeAgo(i.lastLogin)])}` : ''}</span></div></li>
              ))}
              {!data.hasPassword && !data.signIn.length && <li className="muted">{tr("No sign-in methods yet.")}</li>}
            </ul>
          </section>
          <PasswordPanel hasPassword={data.hasPassword} onDone={load} />
          <section className="settings-panel">
            <h2>{tr("Where you're signed in")}</h2>
            <Row label={data.otherSessions ? trn(data.otherSessions, '{0} other sign-in', '{0} other sign-ins') : tr("Only this one")}
              hint={data.otherSessions ? tr("Other browsers, and the desktop and mobile apps. The latest from {0}.", [timeAgo(data.lastOtherSession)]) : tr("No other browser or app is signed in as you.")}>
              <button type="button" className="btn" disabled={!data.otherSessions} onClick={signOutOthers}><LogOut size={16} /> {tr("Sign out everywhere else")}</button>
            </Row>
          </section>
        </>
      )}
    </>
  );
}

function PasswordPanel({ hasPassword, onDone }) {
  const { toast } = useApp();
  const [f, setF] = useState({ current: '', password: '', confirm: '' });
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setError(null);
    if (f.password.length < 8) return setError(new Error(tr("Password must be at least 8 characters.")));
    if (f.password !== f.confirm) return setError(new Error(tr("The two new passwords are different.")));
    try {
      await api.changePassword({ current: f.current, password: f.password });
      setF({ current: '', password: '', confirm: '' }); toast(tr("Password changed."), 'success'); onDone();
    } catch (err) { setError(err); }
  };
  return (
    <section className="settings-panel">
      <h2>{hasPassword ? tr("Change password") : tr("Set a password")}</h2>
      <form onSubmit={submit} className="password-form">
        <ErrorBanner error={error} />
        {hasPassword && <Row label={tr("Current password")} htmlFor="pw-current"><input id="pw-current" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Row>}
        <Row label={tr("New password")} hint={tr("At least 8 characters.")} htmlFor="pw-new"><input id="pw-new" type="password" autoComplete="new-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Row>
        <Row label={tr("Confirm new password")} htmlFor="pw-confirm"><input id="pw-confirm" type="password" autoComplete="new-password" required value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></Row>
        <div className="settings-actions"><button className="btn btn-primary">{hasPassword ? tr("Change password") : tr("Set password")}</button></div>
      </form>
    </section>
  );
}

function TokensSection() {
  const { user, toast } = useApp();
  const [tokens, setTokens] = useState(null);
  const [newToken, setNewToken] = useState(null);
  const [label, setLabel] = useState('');
  const loadTokens = useCallback(() => api.tokens().then(setTokens), []);
  useEffect(() => { loadTokens(); }, [loadTokens]);
  return (
    <>
      <Head title={tr("API tokens")}>{tr("Use a token instead of your password for scripts and integrations: HTTP Basic auth with your email as the username and the token as the password. For example:")}</Head>
      <pre className="settings-example"><code>curl -u {user.emailAddress}:TOKEN {location.origin}/rest/api/2/myself</code></pre>
      <section className="settings-panel">
        <h2>{tr("Create a token")}</h2>
        <form className="inline-save" onSubmit={async (e) => { e.preventDefault(); try { setNewToken(await api.createToken(label)); setLabel(''); loadTokens(); } catch (err) { toast(err.message, 'error'); } }}>
          <input aria-label={tr("Label")} placeholder={tr("Label, e.g. CI pipeline")} value={label} onChange={(e) => setLabel(e.target.value)} required />
          <button className="btn btn-primary">{tr("Create token")}</button>
        </form>
      </section>
      <section className="settings-panel">
        <h2>{tr("Your tokens")}</h2>
        {!tokens ? <Spinner /> : !tokens.length ? <p className="muted">{tr("No tokens.")}</p> : (
          <ul className="token-list">
            {tokens.map((t) => (
              <li key={t.id}>
                <span className="choice-icon"><KeyRound size={18} /></span>
                <div className="grow"><strong>{t.label}</strong>
                  <span className="muted small">{tr("Created {0}", [formatDate(t.created)])} · {t.lastUsed ? tr('last used {0}', [timeAgo(t.lastUsed)]) : tr("never used")}</span></div>
                <button type="button" className="btn btn-subtle btn-small danger-text" onClick={async () => { if (confirm(tr("Revoke \"{0}\"? Anything using it stops working.", [t.label]))) { await api.deleteToken(t.id); loadTokens(); } }}>{tr("Revoke")}</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {newToken && (
        <Modal title={tr("Copy your new API token")} onClose={() => setNewToken(null)} width={560}>
          <p>{tr("Copy it now. For security it won't be shown again.")}</p>
          <pre className="secret">{newToken.token}</pre>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(newToken.token); toast(tr("Copied")); }}>{tr("Copy")}</button>
        </Modal>
      )}
    </>
  );
}

/** A picture → a 256 × 256 square from its middle, as WebP (PNG where the browser can't make WebP). */
export async function squarePhoto(file, size = 256) {
  if (!/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(file.type)) throw new Error(tr("Choose a PNG, JPEG, WebP or GIF picture."));
  if (file.size > 20 * 1024 * 1024) throw new Error(tr("That picture is too large (20 MB at most)."));
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error(tr("That file can't be opened as a picture."))); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    const webp = canvas.toDataURL('image/webp', 0.88);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

/** Profile → Photo: upload a picture (cropped to a square from its middle), or go back to initials. */
function PhotoRow({ user, onChange, toast }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pick = async (file) => {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      onChange(await api.setPhoto(await squarePhoto(file)));
      toast(tr("Photo saved."), 'success');
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const remove = async () => {
    setBusy(true); setError(null);
    try { onChange(await api.removePhoto()); toast(tr("Photo removed."), 'success'); } catch (e) { setError(e); }
    setBusy(false);
  };
  return (
    <div className="photo-section">
      <ErrorBanner error={error} />
      <Row label={tr("Photo")} hint={tr("Shown next to your name everywhere in Trackr. A square from the middle of the picture is used.")}>
        <div className="photo-row">
          <Avatar user={user} size={64} />
          <div className="btn-row">
            <button type="button" className="btn" disabled={busy} onClick={() => input.current.click()}><ImageUp size={16} /> {user.avatarImage ? tr("Change photo") : tr("Upload photo")}</button>
            {user.avatarImage && <button type="button" className="btn btn-subtle" disabled={busy} onClick={remove}><Trash2 size={16} /> {tr("Remove")}</button>}
          </div>
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label={tr("Photo file")} onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />
        </div>
      </Row>
    </div>
  );
}
