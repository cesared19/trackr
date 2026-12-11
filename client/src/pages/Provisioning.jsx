// System settings → Sign-in → Provisioning (SCIM) and how long sign-ins last. Server side: server/src/scim.js.
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

export function Provisioning() {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [label, setLabel] = useState('');
  const [fresh, setFresh] = useState(null); // a token just made: shown this once
  useEffect(() => { api.scimTokens().then(setD).catch(setError); }, []);
  if (!d) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const copy = (v) => { navigator.clipboard?.writeText(v); toast('Copied'); };
  const make = async (e) => {
    e.preventDefault();
    try { const r = await api.createScimToken(label); setFresh(r.token); setD({ ...d, tokens: r.tokens }); setLabel(''); setError(null); } catch (err) { setError(err); }
  };
  return (
    <section className="settings-card">
      <h2>Automatic provisioning (SCIM)</h2>
      <p className="muted small">
        Let your identity provider (Okta, Microsoft Entra ID, OneLogin, JumpCloud…) create Trackr accounts when people join, keep their names and
        emails up to date, deactivate them when they leave, and push groups. People it creates sign in with single sign-on; groups it pushes are
        read-only here and can be given project roles like any other.
      </p>
      <ErrorBanner error={error} />
      <label htmlFor="scim-base" className="small">SCIM base URL (tenant URL)</label>
      <div className="copy-field">
        <input id="scim-base" readOnly value={d.baseUrl} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn" onClick={() => copy(d.baseUrl)} aria-label="Copy SCIM base URL"><Copy size={15} /></button>
      </div>
      {fresh && (
        <div className="test-result ok" role="status" style={{ marginTop: 10 }}>
          <strong>Copy this token now</strong> <span className="muted small">It won't be shown again.</span>
          <div className="copy-field" style={{ marginTop: 6 }}>
            <input readOnly value={fresh} onFocus={(e) => e.target.select()} aria-label="New SCIM token" />
            <button type="button" className="btn" onClick={() => copy(fresh)} aria-label="Copy SCIM token"><Copy size={15} /></button>
          </div>
        </div>
      )}
      <form className="add-member" onSubmit={make}>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Token name, e.g. Okta" aria-label="Token name" maxLength={60} />
        <button className="btn btn-primary" disabled={!label.trim()}>Make a token</button>
      </form>
      {d.tokens.length > 0 && (
        <table className="table members-table">
          <tbody>
            {d.tokens.map((t) => (
              <tr key={t.id}>
                <td>{t.label}</td>
                <td className="muted small">made {timeAgo(t.created)} · {t.lastUsed ? `last used ${timeAgo(t.lastUsed)}` : 'not used yet'}</td>
                <td><button className="link-btn danger" onClick={async () => {
                  if (!confirm(`Revoke the token "${t.label}"? Provisioning with it stops at once.`)) return;
                  setD({ ...d, ...(await api.revokeScimToken(t.id)) });
                }}>Revoke</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details>
        <summary className="small">Setting it up in Okta or Microsoft Entra ID</summary>
        <ul className="steps small">
          <li><strong>Okta:</strong> in your Trackr app (or a SCIM 2.0 app), <em>Provisioning → Integration</em>: SCIM connector base URL as above, unique identifier <code>userName</code>, actions Push New Users, Push Profile Updates, Push Groups; authentication HTTP Header with the token. Then turn on Create Users, Update User Attributes and Deactivate Users.</li>
          <li><strong>Microsoft Entra ID:</strong> in the enterprise application, <em>Provisioning → Automatic</em>: tenant URL as above, secret token as above, <em>Test connection</em>, then start provisioning.</li>
          <li>People already in Trackr with the same email are taken over, not duplicated. Removing someone in the provider deactivates them in Trackr (their work stays), and signs them out.</li>
        </ul>
      </details>
    </section>
  );
}

const DAYS = [['0', 'Never (until they sign out)'], ['1', 'After 1 day'], ['7', 'After 7 days'], ['14', 'After 14 days'], ['30', 'After 30 days'], ['90', 'After 90 days']];
export function Sessions({ days, locked, onSaved }) {
  const { toast } = useApp();
  const value = DAYS.some(([k]) => k === String(days)) ? String(days) : String(days);
  return (
    <section className="settings-card">
      <h2>Sign-ins</h2>
      <label>Sign people out
        <Select value={value} disabled={locked} aria-label="Sign people out" onChange={async (e) => {
          try { onSaved(await api.saveSessionDays(e.target.value)); toast('Saved. Longer sign-ins end at their next request.', 'success'); } catch (err) { toast(err.message, 'error'); }
        }}>
          {!DAYS.some(([k]) => k === value) && <option value={value}>After {value} days</option>}
          {DAYS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <span className="muted small">{locked ? 'Set by the TRACKR_SESSION_DAYS environment variable.' : 'Applies to the web and the apps; people then sign in again (with Google, quickly). API tokens don\'t expire.'}</span>
      </label>
      <p className="muted small">Trackr also slows down password guessing: after 10 wrong passwords for an account within 15 minutes, it waits before trying again.</p>
    </section>
  );
}
