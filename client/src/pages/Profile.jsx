import { useCallback, useEffect, useRef, useState } from 'react';
import { ImageUp, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, formatDate, timeAgo } from '../components/ui.jsx';
import { tr } from '../i18n.js';

export default function Profile() {
  const { user, setUser, toast, loadMeta } = useApp();
  const [f, setF] = useState({ displayName: user.displayName, password: '' });
  const [error, setError] = useState(null);
  const [tokens, setTokens] = useState([]);
  const [newToken, setNewToken] = useState(null);
  const [label, setLabel] = useState('');
  const loadTokens = useCallback(() => api.tokens().then(setTokens), []);
  useEffect(() => { loadTokens(); }, [loadTokens]);

  const saveProfile = async (e) => {
    e.preventDefault();
    setError(null);
    if (f.password && f.password.length < 8) return setError(new Error(tr("Password must be at least 8 characters.")));
    try {
      const u = await api.updateUser(user.accountId, { displayName: f.displayName, ...(f.password ? { password: f.password } : {}) });
      setUser({ ...user, ...u }); setF({ ...f, password: '' }); loadMeta(); toast(tr("Profile saved"), 'success');
    } catch (err) { setError(err); }
  };
  const mode = user.emailNotifications === false ? 'off' : user.emailDigest ? 'digest' : 'each';
  const setMode = async (m) => {
    const patch = { emailNotifications: m !== 'off', emailDigest: m === 'digest' };
    await api.updateUser(user.accountId, patch);
    setUser({ ...user, ...patch });
    toast(m === 'off' ? tr("Email notifications off") : m === 'digest' ? tr("You'll get one email a day") : tr("You'll get an email for each change"), 'success');
  };

  const setLanguage = async (language) => {
    try {
      await api.updateUser(user.accountId, { language });
      setUser({ ...user, language }); // Trackr then reloads in it
    } catch (err) { toast(err.message, 'error'); }
  };

  return (
    <div className="page narrow">
      <div className="profile-head"><Avatar user={user} size={56} /><div><h1>{user.displayName}</h1><div className="muted">{user.emailAddress} · {user.role === 'admin' ? tr("Administrator") : tr("Member")}</div></div></div>

      <PhotoSection user={user} onChange={(u) => { setUser({ ...user, avatarImage: u.avatarImage, avatarUrls: u.avatarUrls }); loadMeta?.(); }} toast={toast} />

      <section className="report-card">
        <h3>{tr("Profile")}</h3>
        <form className="form" onSubmit={saveProfile}>
          <ErrorBanner error={error} />
          <label>{tr("Full name")} <input required value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
          <label>{tr("New password")} <input type="password" autoComplete="new-password" placeholder={tr("Leave blank to keep your current password")} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          <div><button className="btn btn-primary">{tr("Save")}</button></div>
        </form>
      </section>

      <section className="report-card">
        <h3>{tr("Language")}</h3>
        <p className="muted small">{tr("One setting for all of Trackr, Stock and Insights included.")}</p>
        <div className="radio-row" role="radiogroup" aria-label={tr("Language")}>
          {[['en', 'English'], ['es', 'Español']].map(([v, l]) => (
            <label key={v} className="check" lang={v}><input type="radio" name="language" checked={(user.language ?? 'en') === v} onChange={() => setLanguage(v)} /> {l}</label>
          ))}
        </div>
      </section>

      <section className="report-card">
        <h3>{tr("Notifications")}</h3>
        <p className="muted small">{tr("About issues you're assigned to, reported or watch (or that the project's notification settings send you), and when someone @mentions you.")}</p>
        <div className="radio-row" role="radiogroup" aria-label={tr("Email notifications")}>
          <label className="check"><input type="radio" name="notify-mode" checked={mode === 'each'} onChange={() => setMode('each')} /> {tr("Email me as things happen")}</label>
          <label className="check"><input type="radio" name="notify-mode" checked={mode === 'digest'} onChange={() => setMode('digest')} /> {tr("One email a day: a digest of everything since the last one")}</label>
          <label className="check"><input type="radio" name="notify-mode" checked={mode === 'off'} onChange={() => setMode('off')} /> {tr("No emails")}</label>
        </div>
      </section>

      <section className="report-card">
        <h3>{tr("API tokens")}</h3>
        <p className="muted small">{tr("Use a token instead of your password for scripts and integrations: HTTP Basic auth with your email as the username and the token as the password. For example:")} <code>curl -u {user.emailAddress}:TOKEN {location.origin}/rest/api/2/myself</code></p>
        <form className="inline-create" onSubmit={async (e) => { e.preventDefault(); try { setNewToken(await api.createToken(label)); setLabel(''); loadTokens(); } catch (err) { toast(err.message, 'error'); } }}>
          <input placeholder={tr("Label, e.g. CI pipeline")} value={label} onChange={(e) => setLabel(e.target.value)} required />
          <button className="btn">{tr("Create token")}</button>
        </form>
        <table className="table">
          <thead><tr><th>{tr("Label")}</th><th>{tr("Created")}</th><th>{tr("Last used")}</th><th /></tr></thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id}>
                <td>{t.label}</td><td>{formatDate(t.created)}</td><td>{t.lastUsed ? timeAgo(t.lastUsed) : <span className="muted">{tr("Never")}</span>}</td>
                <td><button className="link-btn" onClick={async () => { if (confirm(tr("Revoke \"{0}\"? Anything using it stops working.", [t.label]))) { await api.deleteToken(t.id); loadTokens(); } }}>{tr("Revoke")}</button></td>
              </tr>
            ))}
            {!tokens.length && <tr><td colSpan={4} className="muted empty">{tr("No tokens.")}</td></tr>}
          </tbody>
        </table>
      </section>
      {newToken && (
        <Modal title={tr("Copy your new API token")} onClose={() => setNewToken(null)} width={560}>
          <p>{tr("Copy it now. For security it won't be shown again.")}</p>
          <pre className="secret">{newToken.token}</pre>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(newToken.token); toast(tr("Copied")); }}>{tr("Copy")}</button>
        </Modal>
      )}
    </div>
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
function PhotoSection({ user, onChange, toast }) {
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
    <section className="report-card photo-section">
      <h3>{tr("Photo")}</h3>
      <ErrorBanner error={error} />
      <div className="photo-row">
        <Avatar user={user} size={72} />
        <div className="photo-actions">
          <div className="btn-row">
            <button type="button" className="btn" disabled={busy} onClick={() => input.current.click()}><ImageUp size={16} /> {user.avatarImage ? tr("Change photo") : tr("Upload photo")}</button>
            {user.avatarImage && <button type="button" className="btn btn-subtle" disabled={busy} onClick={remove}><Trash2 size={16} /> {tr("Remove")}</button>}
          </div>
          <span className="muted small">{tr("Shown next to your name everywhere in Trackr. A square from the middle of the picture is used.")}</span>
        </div>
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label={tr("Photo file")} onChange={(e) => { pick(e.target.files[0]); e.target.value = ''; }} />
      </div>
    </section>
  );
}
