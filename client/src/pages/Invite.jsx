import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { api, setToken } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import { GoogleMark } from './Login.jsx';
import { tr } from '../i18n.js';

/** /invite/<token>: someone was invited; they make their account with a password, or with Google (same address). */
export default function Invite() {
  const { token } = useParams();
  const { user, setUser, logout } = useApp();
  const nav = useNavigate();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [f, setF] = useState({ displayName: '', password: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.invitationInfo(token).then(setInfo).catch(setError); }, [token]);

  const accept = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api.acceptInvitation(token, f);
      setToken(r.session.value);
      setUser(r.user);
      nav('/', { replace: true });
    } catch (err) { setError(err); setBusy(false); }
  };
  const sso = async (id) => {
    setBusy(true); setError(null);
    try { window.location.assign((await api.ssoStart(id, { invite: token, returnTo: '/' })).url); } catch (err) { setError(err); setBusy(false); }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={accept}>
        <div className="login-logo">
          <svg width="40" height="40" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="var(--primary)" /><path d="M9 10h14M16 10v13" stroke="white" strokeWidth="3.5" strokeLinecap="round" /></svg>
          <span>{info?.siteName || tr("Trackr")}</span>
        </div>
        {!info && !error && <Spinner />}
        {!info && error && <><h1>{tr("Invitation")}</h1><ErrorBanner error={error} /><a className="link-btn" href="/login">{tr("Go to sign in")}</a></>}
        {info && user && (
          <>
            <h1>{tr("You're signed in as")} {user.displayName}</h1>
            <p className="muted small center">{tr("This invitation is for")} {info.email}{tr(". Sign out to accept it with that address.")}</p>
            <button type="button" className="btn btn-block" onClick={logout}>{tr("Sign out")}</button>
          </>
        )}
        {info && !user && (
          <>
            <h1>{info.invitedBy ? tr("{0} invited you", [info.invitedBy]) : tr("You're invited")}</h1>
            <p className="muted small center">
              {tr("Join")} {info.siteName}{info.projects.length ? tr(" to work on {0}", [info.projects.join(', ')]) : ''}{info.kind === 'guest' ? tr(", as a guest") : ''}{tr(". Your account will be")} <strong>{info.email}</strong>.
            </p>
            {info.message && <blockquote className="invite-message">{info.message}</blockquote>}
            <ErrorBanner error={error} />
            {info.sso.map((p) => (
              <button key={p.id} type="button" className="btn btn-block sso-btn" disabled={busy} onClick={() => sso(p.id)}>
                {p.id === 'google' ? <GoogleMark /> : <KeyRound size={18} />} {tr("Continue with")} {p.label}
              </button>
            ))}
            {info.sso.length > 0 && <div className="login-or"><span>{tr("or choose a password")}</span></div>}
            <input aria-label={tr("Your name")} placeholder={tr("Your name")} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required autoFocus={!info.sso.length} autoComplete="name" />
            <input type="password" aria-label={tr("Password")} placeholder={tr("Password (at least 8 characters)")} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} autoComplete="new-password" />
            <button className="btn btn-primary btn-block" disabled={busy}>{tr("Join")}</button>
          </>
        )}
      </form>
    </div>
  );
}
