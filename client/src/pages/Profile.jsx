import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, formatDate, timeAgo } from '../components/ui.jsx';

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
    if (f.password && f.password.length < 8) return setError(new Error('Password must be at least 8 characters.'));
    try {
      const u = await api.updateUser(user.accountId, { displayName: f.displayName, ...(f.password ? { password: f.password } : {}) });
      setUser({ ...user, ...u }); setF({ ...f, password: '' }); loadMeta(); toast('Profile saved', 'success');
    } catch (err) { setError(err); }
  };
  const setNotify = async (on) => {
    await api.updateUser(user.accountId, { emailNotifications: on });
    setUser({ ...user, emailNotifications: on });
    toast(on ? 'Email notifications on' : 'Email notifications off');
  };

  return (
    <div className="page narrow">
      <div className="profile-head"><Avatar user={user} size={56} /><div><h1>{user.displayName}</h1><div className="muted">{user.emailAddress} · {user.role === 'admin' ? 'Administrator' : 'Member'}</div></div></div>

      <section className="report-card">
        <h3>Profile</h3>
        <form className="form" onSubmit={saveProfile}>
          <ErrorBanner error={error} />
          <label>Full name <input required value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label>
          <label>New password <input type="password" autoComplete="new-password" placeholder="Leave blank to keep your current password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
          <div><button className="btn btn-primary">Save</button></div>
        </form>
      </section>

      <section className="report-card">
        <h3>Notifications</h3>
        <label className="checkbox"><input type="checkbox" checked={user.emailNotifications !== false} onChange={(e) => setNotify(e.target.checked)} />
          Email me when issues I'm assigned to, reported or watch are changed or commented on, and when someone @mentions me</label>
      </section>

      <section className="report-card">
        <h3>API tokens</h3>
        <p className="muted small">Use a token instead of your password for scripts and integrations: HTTP Basic auth with your email as the username and the token as the password.
          For example: <code>curl -u {user.emailAddress}:TOKEN {location.origin}/rest/api/2/myself</code></p>
        <form className="inline-create" onSubmit={async (e) => { e.preventDefault(); try { setNewToken(await api.createToken(label)); setLabel(''); loadTokens(); } catch (err) { toast(err.message, 'error'); } }}>
          <input placeholder="Label, e.g. CI pipeline" value={label} onChange={(e) => setLabel(e.target.value)} required />
          <button className="btn">Create token</button>
        </form>
        <table className="table">
          <thead><tr><th>Label</th><th>Created</th><th>Last used</th><th /></tr></thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id}>
                <td>{t.label}</td><td>{formatDate(t.created)}</td><td>{t.lastUsed ? timeAgo(t.lastUsed) : <span className="muted">Never</span>}</td>
                <td><button className="link-btn" onClick={async () => { if (confirm(`Revoke "${t.label}"? Anything using it stops working.`)) { await api.deleteToken(t.id); loadTokens(); } }}>Revoke</button></td>
              </tr>
            ))}
            {!tokens.length && <tr><td colSpan={4} className="muted empty">No tokens.</td></tr>}
          </tbody>
        </table>
      </section>
      {newToken && (
        <Modal title="Copy your new API token" onClose={() => setNewToken(null)} width={560}>
          <p>Copy it now. For security it won't be shown again.</p>
          <pre className="secret">{newToken.token}</pre>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(newToken.token); toast('Copied'); }}>Copy</button>
        </Modal>
      )}
    </div>
  );
}
