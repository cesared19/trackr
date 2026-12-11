// System settings → Sign-in: "Continue with Google" (and any other OpenID Connect provider), who may still use a
// password, an admin's test sign-in, and the recent sign-ins. Server side: server/src/sso.js; plan: docs/SSO-PLAN.md.
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Copy, KeyRound } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { GoogleMark } from './Login.jsx';
import GoogleGroupsSync from './GoogleGroupsSync.jsx';
import { Provisioning, Sessions } from './Provisioning.jsx';

const OUTCOME = { 'signed-in': 'Signed in', linked: 'Linked', created: 'Account created', refused: 'Refused', failed: 'Failed', tested: 'Test' };

export default function SignInSettings() {
  const { toast } = useApp();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [types, setTypes] = useState([]);
  const [testResult, setTestResult] = useState(null);
  const load = useCallback(() => api.signInSettings().then(setData).catch(setError), []);
  useEffect(() => { load(); api.userTypes().then((d) => setTypes(d.types)).catch(() => {}); }, [load]);
  // back from a test sign-in
  useEffect(() => {
    const code = params.get('ssoTest');
    if (!code) return;
    setParams({}, { replace: true });
    api.signInTestResult(code).then(setTestResult).catch((e) => setTestResult({ ok: false, error: e.message }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;

  const setPassword = async (v) => {
    try { setData(await api.savePasswordSignIn(v)); toast(v === 'admins' ? 'Only administrators can use passwords now.' : 'Everyone can use passwords again.', 'success'); } catch (e) { toast(e.message, 'error'); }
  };
  const anyOn = data.providers.some((p) => p.enabled && p.ready);
  return (
    <div className="signin-settings">
      <p className="muted">
        Let people sign in with the account they already use. Trackr links someone the first time they sign in, by their verified email address, so
        existing people keep their work. API tokens keep working for scripts. More about the plan in <code>docs/SSO-PLAN.md</code>.
      </p>
      {!data.appUrlOk && (
        <div className="banner">Single sign-on needs Trackr's public address to start with <strong>https://</strong> (it is {data.appUrl} now). Set it in <Link to="/admin/server">Server</Link>.</div>
      )}
      {testResult && <TestResult r={testResult} onClose={() => setTestResult(null)} />}
      {data.providers.map((p) => <ProviderCard key={p.id} p={p} types={types} onSaved={(d) => { setData(d); toast(`${p.id === 'google' ? 'Google' : 'Sign-in'} settings saved.`, 'success'); }} />)}

      <GoogleGroupsSync />

      <Provisioning />

      <section className="settings-card">
        <h2>Passwords</h2>
        <div className="radio-cards" role="radiogroup" aria-label="Password sign-in">
          <label className={`radio-card ${data.passwordSignIn === 'everyone' ? 'active' : ''}`}>
            <input type="radio" name="pw" checked={data.passwordSignIn === 'everyone'} disabled={data.passwordSignInLocked} onChange={() => setPassword('everyone')} />
            <span><strong>Everyone can also use a password</strong> <small className="muted">Single sign-on is offered next to it.</small></span>
          </label>
          <label className={`radio-card ${data.passwordSignIn === 'admins' ? 'active' : ''}`}>
            <input type="radio" name="pw" checked={data.passwordSignIn === 'admins'} disabled={data.passwordSignInLocked || !anyOn} onChange={() => setPassword('admins')} />
            <span><strong>Single sign-on for everyone; passwords for administrators only</strong> <small className="muted">
              Administrators keep a password so a provider problem can never lock Trackr. Sign-up is turned off.{!anyOn && ' Turn on a provider first.'}
            </small></span>
          </label>
        </div>
        {data.passwordSignInLocked && <p className="muted small">Set by the TRACKR_PASSWORD_SIGNIN environment variable.</p>}
      </section>

      <Sessions days={data.sessionMaxDays} locked={data.sessionMaxDaysLocked} onSaved={setData} />

      <section className="settings-card">
        <h2>Recent sign-ins</h2>
        {data.log.length ? (
          <div className="table-wrap">
            <table className="table signin-log">
              <thead><tr><th>When</th><th>Account</th><th>Result</th><th>Details</th></tr></thead>
              <tbody>
                {data.log.map((l, i) => (
                  <tr key={i}>
                    <td title={l.at}>{timeAgo(l.at)}</td>
                    <td>{l.email ?? '—'}{l.user && l.outcome !== 'tested' && <div className="muted">{l.user}</div>}</td>
                    <td><span className={`outcome outcome-${l.outcome}`}>{OUTCOME[l.outcome] ?? l.outcome}</span> <span className="muted">{l.provider}</span></td>
                    <td className="muted">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted small">Nobody has signed in with single sign-on yet.</p>}
      </section>
    </div>
  );
}

function ProviderCard({ p, types, onSaved }) {
  const { toast } = useApp();
  const google = p.id === 'google';
  const [f, setF] = useState({
    enabled: p.enabled, clientId: p.clientId, clientSecret: '', allowedDomains: p.allowedDomains.join(', '),
    autoCreate: p.autoCreate, userTypeId: p.userTypeId ?? '', label: p.label, issuer: p.issuer,
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async (e) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const body = { ...f, clientSecret: f.clientSecret || undefined };
      onSaved(await api.saveSignInProvider(p.id, body));
      setF((x) => ({ ...x, clientSecret: '' }));
      setError(null);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const test = async () => {
    try {
      const { url } = await api.ssoStart(p.id, { test: true });
      window.location.assign(url);
    } catch (err) { toast(err.message, 'error'); }
  };
  const copy = () => { navigator.clipboard?.writeText(p.redirectUri); toast('Copied'); };
  const id = (k) => `${p.id}-${k}`;
  return (
    <section className="settings-card">
      <form className="form" onSubmit={save}>
        <h2>{google ? <GoogleMark size={20} /> : <KeyRound size={20} />} {google ? 'Google' : 'Another OpenID Connect provider'}
          {p.enabled && p.ready && <span className="lozenge lozenge-done">On</span>}
        </h2>
        <ErrorBanner error={error} />
        {google ? (
          <details>
            <summary className="small">How to get a client ID and secret</summary>
            <ol className="steps small">
              <li>In Google Cloud Console, open <strong>APIs &amp; Services → OAuth consent screen</strong> and set it up (for one company, choose <em>Internal</em>).</li>
              <li>Open <strong>Credentials → Create credentials → OAuth client ID</strong>, type <em>Web application</em>.</li>
              <li>Under <strong>Authorized redirect URIs</strong>, add the address below.</li>
              <li>Paste the client ID and secret here, name your Workspace domain, save, then <strong>Test sign-in</strong> before turning it on.</li>
            </ol>
          </details>
        ) : (
          <p className="muted small">Microsoft Entra ID, Okta, Keycloak, Authentik and others: register Trackr as a web application with the redirect address below, then give its issuer address, client ID and secret.</p>
        )}
        <label htmlFor={id('redirect')}>Redirect address <span className="muted small">(give this to {google ? 'Google' : 'the provider'})</span></label>
        <div className="copy-field">
          <input id={id('redirect')} readOnly value={p.redirectUri} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn" onClick={copy} aria-label="Copy redirect address"><Copy size={15} /></button>
        </div>
        {!google && <>
          <label>Name on the sign-in button <input value={f.label} onChange={set('label')} placeholder="e.g. Acme SSO" maxLength={40} /></label>
          <label>Issuer address <input value={f.issuer} onChange={set('issuer')} placeholder="https://login.example.com/realms/acme" /></label>
        </>}
        <label>Client ID <input value={f.clientId} onChange={set('clientId')} autoComplete="off" spellCheck={false} /></label>
        <label>Client secret <input type="password" value={f.clientSecret} onChange={set('clientSecret')} autoComplete="new-password"
          placeholder={p.hasClientSecret ? 'Saved; type a new one to replace it' : ''} /></label>
        <label>Allowed {google ? 'Google Workspace domains' : 'email domains'}
          <input value={f.allowedDomains} onChange={set('allowedDomains')} placeholder="acme.com, acme.mx" />
          <span className="muted small">{google
            ? 'Only accounts of these Workspace domains may sign in. Leave empty to accept any Google account that matches an existing person by email.'
            : 'Only these email domains may sign in. Leave empty to accept any account that matches an existing person by email.'}</span>
        </label>
        <label className="checkbox"><input type="checkbox" checked={f.autoCreate} onChange={set('autoCreate')} /> Create a Trackr account the first time someone from an allowed domain signs in</label>
        {f.autoCreate && (
          <label>New people get the user type
            <Select value={f.userTypeId ?? ''} onChange={(e) => setF({ ...f, userTypeId: e.target.value })} aria-label="User type for new people">
              <option value="">The default user type</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </label>
        )}
        {!f.autoCreate && <p className="muted small">Otherwise only people already in Trackr (People) can sign in; others are told to ask an administrator.</p>}
        <label className="checkbox"><input type="checkbox" checked={f.enabled} onChange={set('enabled')} /> Show “Continue with {google ? 'Google' : (f.label || 'single sign-on')}” on the sign-in page</label>
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy}>Save</button>
          <button type="button" className="btn" onClick={test} disabled={!p.ready} title={p.ready ? 'Sign in with it now and see what comes back; nobody gets signed in' : 'Save the client ID and secret first'}>Test sign-in</button>
        </div>
      </form>
    </section>
  );
}

function TestResult({ r, onClose }) {
  return (
    <div className={`test-result ${r.ok && r.allowed ? 'ok' : 'bad'}`} role="status">
      <strong>{r.ok ? 'Test sign-in worked' : 'Test sign-in failed'}</strong>{' '}
      <button className="link-btn small" onClick={onClose}>Dismiss</button>
      {r.ok ? (
        <dl>
          <dt>Account</dt><dd>{r.email ?? 'no email'} {r.emailVerified ? '' : '(not verified)'}</dd>
          {r.name && <><dt>Name</dt><dd>{r.name}</dd></>}
          <dt>Domain</dt><dd>{r.domain ?? 'none (not a Workspace account)'}{r.allowed ? '' : ' — not allowed'}</dd>
          <dt>In Trackr</dt><dd>{r.wouldBe}</dd>
        </dl>
      ) : <p className="small">{r.error}</p>}
    </div>
  );
}
