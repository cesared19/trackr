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
import { tr } from '../i18n.js';

const OUTCOME = { 'signed-in': tr("Signed in"), linked: tr("Linked"), created: tr("Account created"), refused: tr("Refused"), failed: tr("Failed"), tested: tr("Test") };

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
    try { setData(await api.savePasswordSignIn(v)); toast(v === 'admins' ? tr("Only administrators can use passwords now.") : tr("Everyone can use passwords again."), 'success'); } catch (e) { toast(e.message, 'error'); }
  };
  const anyOn = data.providers.some((p) => p.enabled && p.ready);
  return (
    <div className="signin-settings">
      <p className="muted">
        {tr("Let people sign in with the account they already use. Existing people are matched by email, and API tokens keep working.")}
      </p>
      {!data.appUrlOk && (
        <div className="banner">{tr("Single sign-on needs Trackr's public address to start with")} <strong>{tr("https://")}</strong> {tr("(it is")} {data.appUrl} {tr("now). Set it in")} <Link to="/admin/server">{tr("Server")}</Link>.</div>
      )}
      {testResult && <TestResult r={testResult} onClose={() => setTestResult(null)} />}
      {data.providers.map((p) => <ProviderCard key={p.id} p={p} types={types} onSaved={(d) => { setData(d); toast(tr("{0} settings saved.", [p.id === 'google' ? 'Google' : tr('Sign-in')]), 'success'); }} />)}

      <GoogleGroupsSync />

      <Provisioning />

      <section className="settings-card">
        <h2>{tr("Passwords")}</h2>
        <div className="radio-cards" role="radiogroup" aria-label={tr("Password sign-in")}>
          <label className={`radio-card ${data.passwordSignIn === 'everyone' ? 'active' : ''}`}>
            <input type="radio" name="pw" checked={data.passwordSignIn === 'everyone'} disabled={data.passwordSignInLocked} onChange={() => setPassword('everyone')} />
            <span><strong>{tr("Everyone can also use a password")}</strong> <small className="muted">{tr("Single sign-on is offered next to it.")}</small></span>
          </label>
          <label className={`radio-card ${data.passwordSignIn === 'admins' ? 'active' : ''}`}>
            <input type="radio" name="pw" checked={data.passwordSignIn === 'admins'} disabled={data.passwordSignInLocked || !anyOn} onChange={() => setPassword('admins')} />
            <span><strong>{tr("Single sign-on for everyone; passwords for administrators only")}</strong> <small className="muted">
              {tr("Administrators keep a password so a provider problem can never lock Trackr. Sign-up is turned off.")}{!anyOn && tr(" Turn on a provider first.")}
            </small></span>
          </label>
        </div>
        {data.passwordSignInLocked && <p className="muted small">{tr("Set by the TRACKR_PASSWORD_SIGNIN environment variable.")}</p>}
      </section>

      <Sessions days={data.sessionMaxDays} locked={data.sessionMaxDaysLocked} onSaved={setData} />

      <section className="settings-card">
        <h2>{tr("Recent sign-ins")}</h2>
        {data.log.length ? (
          <div className="table-wrap">
            <table className="table signin-log">
              <thead><tr><th>{tr("When")}</th><th>{tr("Account")}</th><th>{tr("Result")}</th><th>{tr("Details")}</th></tr></thead>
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
        ) : <p className="muted small">{tr("Nobody has signed in with single sign-on yet.")}</p>}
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
  const copy = () => { navigator.clipboard?.writeText(p.redirectUri); toast(tr("Copied")); };
  const id = (k) => `${p.id}-${k}`;
  return (
    <section className="settings-card">
      <form className="form" onSubmit={save}>
        <h2>{google ? <GoogleMark size={20} /> : <KeyRound size={20} />} {google ? tr("Google") : tr("Another OpenID Connect provider")}
          {p.enabled && p.ready && <span className="lozenge lozenge-done">{tr("On")}</span>}
        </h2>
        <ErrorBanner error={error} />
        {google ? (
          <details>
            <summary className="small">{tr("How to get a client ID and secret")}</summary>
            <ol className="steps small">
              <li>{tr("In Google Cloud Console, open")} <strong>{tr("APIs & Services → OAuth consent screen")}</strong> {tr("and set it up (for one company, choose")} <em>{tr("Internal")}</em>).</li>
              <li>{tr("Open")} <strong>{tr("Credentials → Create credentials → OAuth client ID")}</strong>{tr(", type")} <em>{tr("Web application")}</em>.</li>
              <li>{tr("Under")} <strong>{tr("Authorized redirect URIs")}</strong>{tr(", add the address below.")}</li>
              <li>{tr("Paste the client ID and secret here, name your Workspace domain, save, then")} <strong>{tr("Test sign-in")}</strong> {tr("before turning it on.")}</li>
            </ol>
          </details>
        ) : (
          <p className="muted small">{tr("Microsoft Entra ID, Okta, Keycloak, Authentik and others: register Trackr as a web application with the redirect address below, then give its issuer address, client ID and secret.")}</p>
        )}
        <label htmlFor={id('redirect')}>{tr("Redirect address")} <span className="muted small">{tr("(give this to")} {google ? tr("Google") : tr("the provider")})</span></label>
        <div className="copy-field">
          <input id={id('redirect')} readOnly value={p.redirectUri} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn" onClick={copy} aria-label={tr("Copy redirect address")}><Copy size={15} /></button>
        </div>
        {!google && <>
          <label>{tr("Name on the sign-in button")} <input value={f.label} onChange={set('label')} placeholder={tr("e.g. Acme SSO")} maxLength={40} /></label>
          <label>{tr("Issuer address")} <input value={f.issuer} onChange={set('issuer')} placeholder="https://login.example.com/realms/acme" /></label>
        </>}
        <label>{tr("Client ID")} <input value={f.clientId} onChange={set('clientId')} autoComplete="off" spellCheck={false} /></label>
        <label>{tr("Client secret")} <input type="password" value={f.clientSecret} onChange={set('clientSecret')} autoComplete="new-password"
          placeholder={p.hasClientSecret ? tr("Saved; type a new one to replace it") : ''} /></label>
        <label>{tr("Allowed")} {google ? tr("Google Workspace domains") : tr("email domains")}
          <input value={f.allowedDomains} onChange={set('allowedDomains')} placeholder={tr("acme.com, acme.mx")} />
          <span className="muted small">{google
            ? tr("Only accounts of these Workspace domains may sign in. Leave empty to accept any Google account that matches an existing person by email.")
            : tr("Only these email domains may sign in. Leave empty to accept any account that matches an existing person by email.")}</span>
        </label>
        <label className="checkbox"><input type="checkbox" checked={f.autoCreate} onChange={set('autoCreate')} /> {tr("Create a Trackr account the first time someone from an allowed domain signs in")}</label>
        {f.autoCreate && (
          <label>{tr("New people get the user type")}
            <Select value={f.userTypeId ?? ''} onChange={(e) => setF({ ...f, userTypeId: e.target.value })} aria-label={tr("User type for new people")}>
              <option value="">{tr("The default user type")}</option>
              {types.map((t) => <option key={t.id} value={t.id}>{tr(t.name)}</option>)}
            </Select>
          </label>
        )}
        {!f.autoCreate && <p className="muted small">{tr("Otherwise only people already in Trackr (People) can sign in; others are told to ask an administrator.")}</p>}
        <label className="checkbox"><input type="checkbox" checked={f.enabled} onChange={set('enabled')} /> {tr("Show “Continue with")} {google ? tr("Google") : (f.label || tr("single sign-on"))}{tr("” on the sign-in page")}</label>
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy}>{tr("Save")}</button>
          <button type="button" className="btn" onClick={test} disabled={!p.ready} title={p.ready ? tr("Sign in with it now and see what comes back; nobody gets signed in") : tr("Save the client ID and secret first")}>{tr("Test sign-in")}</button>
        </div>
      </form>
    </section>
  );
}

function TestResult({ r, onClose }) {
  return (
    <div className={`test-result ${r.ok && r.allowed ? 'ok' : 'bad'}`} role="status">
      <strong>{r.ok ? tr("Test sign-in worked") : tr("Test sign-in failed")}</strong>{' '}
      <button className="link-btn small" onClick={onClose}>{tr("Dismiss")}</button>
      {r.ok ? (
        <dl>
          <dt>{tr("Account")}</dt><dd>{r.email ?? tr("no email")} {r.emailVerified ? '' : tr("(not verified)")}</dd>
          {r.name && <><dt>{tr("Name")}</dt><dd>{r.name}</dd></>}
          <dt>{tr("Domain")}</dt><dd>{r.domain ?? tr("none (not a Workspace account)")}{r.allowed ? '' : tr(" — not allowed")}</dd>
          <dt>{tr("In Trackr")}</dt><dd>{r.wouldBe}</dd>
        </dl>
      ) : <p className="small">{r.error}</p>}
    </div>
  );
}
