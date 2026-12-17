// System settings → Sign-in → Provisioning (SCIM) and how long sign-ins last. Server side: server/src/scim.js.
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { tr } from '../i18n.js';

export function Provisioning() {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [label, setLabel] = useState('');
  const [fresh, setFresh] = useState(null); // a token just made: shown this once
  useEffect(() => { api.scimTokens().then(setD).catch(setError); }, []);
  if (!d) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const copy = (v) => { navigator.clipboard?.writeText(v); toast(tr("Copied")); };
  const make = async (e) => {
    e.preventDefault();
    try { const r = await api.createScimToken(label); setFresh(r.token); setD({ ...d, tokens: r.tokens }); setLabel(''); setError(null); } catch (err) { setError(err); }
  };
  return (
    <section className="settings-card">
      <h2>{tr("Automatic provisioning (SCIM)")}</h2>
      <p className="muted small">
        {tr("Let your identity provider (Okta, Microsoft Entra ID, OneLogin…) create, update and deactivate accounts, and push groups.")}
      </p>
      <ErrorBanner error={error} />
      <label htmlFor="scim-base" className="small">{tr("SCIM base URL (tenant URL)")}</label>
      <div className="copy-field">
        <input id="scim-base" readOnly value={d.baseUrl} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn" onClick={() => copy(d.baseUrl)} aria-label={tr("Copy SCIM base URL")}><Copy size={15} /></button>
      </div>
      {fresh && (
        <div className="test-result ok" role="status" style={{ marginTop: 10 }}>
          <strong>{tr("Copy this token now")}</strong> <span className="muted small">{tr("It won't be shown again.")}</span>
          <div className="copy-field" style={{ marginTop: 6 }}>
            <input readOnly value={fresh} onFocus={(e) => e.target.select()} aria-label={tr("New SCIM token")} />
            <button type="button" className="btn" onClick={() => copy(fresh)} aria-label={tr("Copy SCIM token")}><Copy size={15} /></button>
          </div>
        </div>
      )}
      <form className="add-member" onSubmit={make}>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tr("Token name, e.g. Okta")} aria-label={tr("Token name")} maxLength={60} />
        <button className="btn btn-primary" disabled={!label.trim()}>{tr("Make a token")}</button>
      </form>
      {d.tokens.length > 0 && (
        <table className="table members-table">
          <tbody>
            {d.tokens.map((t) => (
              <tr key={t.id}>
                <td>{t.label}</td>
                <td className="muted small">{tr("made")} {timeAgo(t.created)} · {t.lastUsed ? tr("last used {0}", [timeAgo(t.lastUsed)]) : tr("not used yet")}</td>
                <td><button className="link-btn danger" onClick={async () => {
                  if (!confirm(tr("Revoke the token \"{0}\"? Provisioning with it stops at once.", [t.label]))) return;
                  setD({ ...d, ...(await api.revokeScimToken(t.id)) });
                }}>{tr("Revoke")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details>
        <summary className="small">{tr("Setting it up in Okta or Microsoft Entra ID")}</summary>
        <ul className="steps small">
          <li><strong>{tr("Okta:")}</strong> {tr("in your Trackr app (or a SCIM 2.0 app),")} <em>{tr("Provisioning → Integration")}</em>{tr(": SCIM connector base URL as above, unique identifier")} <code>userName</code>{tr(", actions Push New Users, Push Profile Updates, Push Groups; authentication HTTP Header with the token. Then turn on Create Users, Update User Attributes and Deactivate Users.")}</li>
          <li><strong>{tr("Microsoft Entra ID:")}</strong> {tr("in the enterprise application,")} <em>{tr("Provisioning → Automatic")}</em>{tr(": tenant URL as above, secret token as above,")} <em>{tr("Test connection")}</em>{tr(", then start provisioning.")}</li>
          <li>{tr("People already in Trackr with the same email are taken over, not duplicated. Removing someone in the provider deactivates them in Trackr (their work stays), and signs them out.")}</li>
        </ul>
      </details>
    </section>
  );
}

const DAYS = [['0', tr("Never (until they sign out)")], ['1', tr("After 1 day")], ['7', tr("After 7 days")], ['14', tr("After 14 days")], ['30', tr("After 30 days")], ['90', tr("After 90 days")]];
export function Sessions({ days, locked, onSaved }) {
  const { toast } = useApp();
  const value = DAYS.some(([k]) => k === String(days)) ? String(days) : String(days);
  return (
    <section className="settings-card">
      <h2>{tr("Sign-ins")}</h2>
      <label>{tr("Sign people out")}
        <Select value={value} disabled={locked} aria-label={tr("Sign people out")} onChange={async (e) => {
          try { onSaved(await api.saveSessionDays(e.target.value)); toast(tr("Saved. Longer sign-ins end at their next request."), 'success'); } catch (err) { toast(err.message, 'error'); }
        }}>
          {!DAYS.some(([k]) => k === value) && <option value={value}>{tr("After")} {value} {tr("days")}</option>}
          {DAYS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <span className="muted small">{locked ? tr("Set by the TRACKR_SESSION_DAYS environment variable.") : tr("Applies to the web and the apps; people then sign in again (with Google, quickly). API tokens don't expire.")}</span>
      </label>
      <p className="muted small">{tr("Trackr also slows down password guessing: after 10 wrong passwords for an account within 15 minutes, it waits before trying again.")}</p>
    </section>
  );
}
