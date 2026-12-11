import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, setToken } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner } from '../components/ui.jsx';

export default function Login() {
  const { setUser } = useApp();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [mode, setMode] = useState('login');
  const [cfg, setCfg] = useState({ signupAllowed: true, hasUsers: true });
  const [f, setF] = useState({ email: '', password: '', displayName: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.config().then((c) => {
      // a new server goes through the setup screen first
      if (c.needsSetup) { nav('/setup', { replace: true }); return; }
      setCfg(c);
      if (c.siteName) document.title = c.siteName;
    });
  }, [nav]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = mode === 'login' ? await api.login(f.email, f.password) : await api.register(f);
      setToken(r.session.value);
      setUser(r.user);
      nav(params.get('next') || '/', { replace: true }); // / goes to their start page
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">
          <svg width="40" height="40" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="var(--primary)" /><path d="M9 10h14M16 10v13" stroke="white" strokeWidth="3.5" strokeLinecap="round" /></svg>
          <span>{cfg.siteName || 'Trackr'}</span>
        </div>
        <h1>{mode === 'login' ? 'Log in to continue' : cfg.hasUsers ? 'Sign up to continue' : 'Create the first admin account'}</h1>
        <ErrorBanner error={error} />
        {mode === 'register' && <input aria-label="Full name" placeholder="Full name" value={f.displayName} onChange={set('displayName')} required autoFocus />}
        <input type="email" aria-label="Email" placeholder="Enter your email" value={f.email} onChange={set('email')} required autoFocus={mode === 'login'} autoComplete="username" />
        <input type="password" aria-label="Password" placeholder={mode === 'login' ? 'Enter password' : 'Password (min. 8 characters)'} value={f.password} onChange={set('password')} required
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        <button className="btn btn-primary btn-block" disabled={busy}>{mode === 'login' ? 'Log in' : 'Sign up'}</button>
        {cfg.signupAllowed && cfg.hasUsers && (
          <button type="button" className="link-btn" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }}>
            {mode === 'login' ? 'Create an account' : 'Already have an account? Log in'}
          </button>
        )}
      </form>
    </div>
  );
}
