import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { api, setToken } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner } from '../components/ui.jsx';
import { tr } from '../i18n.js';

/** Google's "G", as its sign-in branding asks for on a "Continue with Google" button. */
export function GoogleMark({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
/**
 * Inside Trackr's apps, Google doesn't allow signing in in the app's own window: the app does it in the system browser.
 * The desktop app offers window.trackrNative.signIn; the iOS and Android apps (user agent "TrackrApp/2 (mobile)")
 * do it from their own start page. Returns null in a normal browser.
 */
function appSignIn() {
  if (window.trackrNative?.signIn) return (id, next) => window.trackrNative.signIn(id, next);
  if (/TrackrApp\/\d+ \(mobile\)/.test(navigator.userAgent)) {
    const local = /Android/i.test(navigator.userAgent) ? 'https://localhost' : 'capacitor://localhost';
    return (id, next) => window.location.assign(`${local}/index.html?${new URLSearchParams({ sso: id, server: window.location.origin, next })}`);
  }
  return null;
}

const ProviderIcon = ({ id }) => (id === 'google' ? <GoogleMark /> : <KeyRound size={18} />);

export default function Login() {
  const { setUser } = useApp();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const [mode, setMode] = useState('login');
  const [cfg, setCfg] = useState({ signupAllowed: true, hasUsers: true, sso: [], passwordSignIn: 'everyone' });
  const [f, setF] = useState({ email: '', password: '', displayName: '' });
  const [error, setError] = useState(params.get('ssoError') ? new Error(params.get('ssoError')) : null);
  const [busy, setBusy] = useState(params.has('sso'));
  const [showPassword, setShowPassword] = useState(false);
  const exchanged = useRef(false);
  const next = params.get('next') || '/';

  const finish = (r) => {
    setToken(r.session.value);
    setUser(r.user);
    nav(next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true }); // / goes to their start page
  };

  useEffect(() => {
    api.config().then((c) => {
      // a new server goes through the setup screen first
      if (c.needsSetup) { nav('/setup', { replace: true }); return; }
      setCfg({ sso: [], passwordSignIn: 'everyone', ...c });
      if (c.siteName) document.title = c.siteName;
    });
  }, [nav]);

  // back from Google (or another provider): swap the one-time code for a session, and take it out of the address bar
  useEffect(() => {
    const code = params.get('sso');
    if (!code || exchanged.current) return;
    exchanged.current = true;
    // from an app, the code comes with the app's secret verifier after # (never sent to the server in the address)
    const verifier = new URLSearchParams(window.location.hash.slice(1)).get('verifier') ?? undefined;
    const keep = new URLSearchParams(params); keep.delete('sso'); keep.delete('ssoError');
    setParams(keep, { replace: true });
    api.ssoExchange(code, verifier).then(finish).catch((e) => { setError(e); setBusy(false); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      finish(mode === 'login' ? await api.login(f.email, f.password) : await api.register(f));
    } catch (err) { setError(err); setBusy(false); }
  };
  const sso = async (id) => {
    setBusy(true); setError(null);
    try {
      const inApp = appSignIn();
      if (inApp) { await inApp(id, next); setBusy(false); return; }
      const { url } = await api.ssoStart(id, { returnTo: next });
      window.location.assign(url);
    } catch (err) { setError(err); setBusy(false); }
  };

  const ssoOnly = cfg.passwordSignIn === 'admins' && cfg.sso.length > 0;
  const passwordForm = mode === 'register' || !ssoOnly || showPassword;
  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">
          <svg width="40" height="40" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="var(--primary)" /><path d="M9 10h14M16 10v13" stroke="white" strokeWidth="3.5" strokeLinecap="round" /></svg>
          <span>{cfg.siteName || tr("Trackr")}</span>
        </div>
        <h1>{mode === 'login' ? tr("Log in to continue") : cfg.hasUsers ? tr("Sign up to continue") : tr("Create the first admin account")}</h1>
        <ErrorBanner error={error} />
        {mode === 'login' && cfg.sso.map((p) => (
          <button key={p.id} type="button" className="btn btn-block sso-btn" disabled={busy} onClick={() => sso(p.id)}>
            <ProviderIcon id={p.id} /> {tr("Continue with")} {p.label}
          </button>
        ))}
        {mode === 'login' && cfg.sso.length > 0 && passwordForm && <div className="login-or"><span>{tr("or")}</span></div>}
        {passwordForm && (
          <>
            {mode === 'register' && <input aria-label={tr("Full name")} placeholder={tr("Full name")} value={f.displayName} onChange={set('displayName')} required autoFocus />}
            <input type="email" aria-label={tr("Email")} placeholder={tr("Enter your email")} value={f.email} onChange={set('email')} required autoFocus={mode === 'login' && !cfg.sso.length} autoComplete="username" />
            <input type="password" aria-label={tr("Password")} placeholder={mode === 'login' ? tr("Enter password") : tr("Password (min. 8 characters)")} value={f.password} onChange={set('password')} required
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            <button className={`btn btn-block ${cfg.sso.length && mode === 'login' ? '' : 'btn-primary'}`} disabled={busy}>{mode === 'login' ? tr("Log in") : tr("Sign up")}</button>
          </>
        )}
        {ssoOnly && !showPassword && mode === 'login' && (
          <button type="button" className="link-btn small" onClick={() => setShowPassword(true)}>{tr("Administrator? Log in with a password")}</button>
        )}
        {cfg.signupAllowed && cfg.hasUsers && (
          <button type="button" className="link-btn" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }}>
            {mode === 'login' ? tr("Create an account") : tr("Already have an account? Log in")}
          </button>
        )}
      </form>
    </div>
  );
}
