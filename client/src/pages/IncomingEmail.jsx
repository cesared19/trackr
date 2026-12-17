import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, Inbox, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { tr } from '../i18n.js';

const STATUS = { issue: tr("New issue"), comment: tr("Comment"), rejected: tr("Turned away"), ignored: tr("Ignored"), error: tr("Error") };
const TYPES = ['Task', 'Bug', 'Story', 'Epic'];

/**
 * System settings → Incoming email: the address people write to, how mail reaches Trackr (a mailbox it reads, or a
 * webhook a mail service posts to), where it goes, whether mail from outside is filed, and what became of recent mail.
 */
export default function IncomingEmail() {
  const { toast, projects } = useApp();
  const [data, setData] = useState(null);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ inboundAddress: '', imapUrl: '', inboundProject: '', inboundUnknown: 'reject' });
  const [route, setRoute] = useState({ address: '', projectKey: '', issueType: 'Task' });
  const [hook, setHook] = useState(null); // the new webhook address, shown once
  const [checking, setChecking] = useState(false);
  const load = useCallback(async () => {
    const [d, s] = await Promise.all([api.incomingEmail(), api.serverSettings()]);
    setData(d); setSettings(s.settings);
    setForm({ inboundAddress: d.address ?? '', imapUrl: '', inboundProject: d.defaultProject ?? '', inboundUnknown: d.unknown ?? 'reject' });
  }, []);
  useEffect(() => { load().catch(setError); }, [load]);
  if (!data || !settings) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const locked = (k) => settings[k]?.locked;
  const save = async (patch, msg) => {
    try { await api.saveServerSettings(patch); setError(null); toast(msg, 'success'); await load(); } catch (e) { setError(e); }
  };
  const copy = (text) => { navigator.clipboard?.writeText(text); toast(tr("Copied")); };

  return (
    <div className="incoming-email narrow-col">
      <p className="muted">
        {tr("Email")} <code>{data.plusExample ?? tr("trackr+WEB@example.com")}</code> {tr("to create an issue in that project; replies to notifications become comments. Senders need a Trackr account with the same rights as on the web.")}
      </p>
      <ErrorBanner error={error} />

      <section className="settings-card">
        <h2>{tr("Address")}</h2>
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ inboundAddress: form.inboundAddress }, tr("Address saved.")); }}>
          <label>{tr("The address people write to")}
            <input value={form.inboundAddress} disabled={locked('inboundAddress')} onChange={(e) => setForm({ ...form, inboundAddress: e.target.value })} placeholder={tr("trackr@example.com")} />
            <span className="muted small">{tr("Notification emails say to reply to it. Your mail provider must deliver")} <code>address+anything@</code> {tr("to the same mailbox (Gmail, Google Workspace, Microsoft 365 and Fastmail do).")}{locked('inboundAddress') && tr(" Set by {0}.", [settings.inboundAddress.env])}</span>
          </label>
          <div><button className="btn btn-primary" disabled={locked('inboundAddress')}>{tr("Save")}</button></div>
        </form>
      </section>

      <section className="settings-card">
        <h2>{tr("How mail reaches Trackr")}</h2>
        <h3>{tr("A mailbox Trackr reads")}</h3>
        <form className="form" onSubmit={(e) => { e.preventDefault(); if (form.imapUrl) save({ imapUrl: form.imapUrl }, tr("Mailbox saved. Trackr checks it every minute.")); }}>
          <label>{tr("IMAP address")}
            <input value={form.imapUrl} disabled={locked('imapUrl')} onChange={(e) => setForm({ ...form, imapUrl: e.target.value })}
              placeholder={data.mailboxSet ? tr("•••••• (set; type to replace)") : tr("imaps://trackr%40example.com:app-password@imap.example.com:993/INBOX")} type="password" autoComplete="off" />
            <span className="muted small">{tr("Trackr reads unread mail every minute and marks it read. Use an account only Trackr uses; with Google, an app password (or Gmail's IMAP with 2-step verification). Characters like @ in the user name are written %40.")}</span>
          </label>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!form.imapUrl || locked('imapUrl')}>{tr("Save mailbox")}</button>
            {data.mailboxSet && <button type="button" className="btn" disabled={checking} onClick={async () => {
              setChecking(true);
              try { const r = await api.checkIncomingEmail(); toast(r.ok ? tr("Checked: {0} new message{1}.", [r.handled, r.handled === 1 ? '' : 's']) : tr("Couldn't read the mailbox: {0}", [r.error]), r.ok ? 'success' : 'error'); await load(); } catch (e) { setError(e); } finally { setChecking(false); }
            }}><RefreshCw size={14} /> {tr("Check now")}</button>}
            {data.mailboxSet && !locked('imapUrl') && <button type="button" className="btn btn-subtle" onClick={() => save({ imapUrl: '' }, tr("Mailbox removed."))}>{tr("Stop reading it")}</button>}
          </div>
          {data.lastCheck && <p className={`small ${data.lastCheck.ok ? 'muted' : 'danger-text'}`}>{tr("Last checked")} {timeAgo(data.lastCheck.at)}: {data.lastCheck.ok ? tr("{0} new", [data.lastCheck.handled]) : data.lastCheck.error}</p>}
        </form>
        <h3>{tr("Or a mail service posts to Trackr")}</h3>
        <p className="muted small">{tr("For Mailgun, SendGrid (inbound parse, \"post the raw, full MIME message\"), Postmark or a Cloudflare Email Worker: they post each message, raw, to this address.")}</p>
        {hook ? (
          <div className="copy-field">
            <input readOnly value={hook} aria-label={tr("Webhook address")} onFocus={(e) => e.target.select()} />
            <button type="button" className="btn" aria-label={tr("Copy the webhook address")} onClick={() => copy(hook)}><Copy size={15} /></button>
          </div>
        ) : null}
        {hook && <p className="muted small">{tr("Shown once: it holds the secret token. Making a new one stops the old one working.")}</p>}
        <div className="btn-row">
          <button className="btn" onClick={async () => { try { const r = await api.newIncomingEmailToken(); setHook(r.url); await load(); } catch (e) { setError(e); } }}>{data.webhookSet ? tr("Make a new webhook address") : tr("Make a webhook address")}</button>
          {data.webhookSet && <button className="btn btn-subtle" onClick={async () => { await api.deleteIncomingEmailToken(); setHook(null); toast(tr("Webhook turned off.")); load(); }}>{tr("Turn the webhook off")}</button>}
        </div>
      </section>

      <section className="settings-card">
        <h2>{tr("Where mail goes")}</h2>
        <div className="form">
          <label>{tr("Mail to the plain address goes to")}
            <Select value={form.inboundProject} disabled={locked('inboundProject')} onChange={(e) => { setForm({ ...form, inboundProject: e.target.value }); save({ inboundProject: e.target.value }, e.target.value ? tr("Plain mail goes to {0}.", [e.target.value]) : tr("Plain mail is turned away.")); }} aria-label={tr("Default project")}>
              <option value="">{tr("Nowhere: turn it away")}</option>
              {projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
            </Select>
          </label>
        </div>
        <h3>{tr("Other addresses")}</h3>
        <p className="muted small">{tr("Addresses your mail provider delivers to the same mailbox, such as support@, each going to a project as an issue type.")}</p>
        {data.routes.length > 0 && (
          <table className="table">
            <thead><tr><th>{tr("Address")}</th><th>{tr("Project")}</th><th>{tr("Becomes")}</th><th /></tr></thead>
            <tbody>{data.routes.map((r) => (
              <tr key={r.address}><td>{r.address}</td><td>{r.project ? <Link to={`/projects/${r.project.key}`}>{r.project.name}</Link> : '—'}</td><td>{r.issueType}</td>
                <td><button className="icon-btn" aria-label={tr("Remove {0}", [r.address])} onClick={async () => { await api.deleteIncomingEmailRoute(r.address); load(); }}><Trash2 size={15} /></button></td></tr>
            ))}</tbody>
          </table>
        )}
        <form className="add-member" onSubmit={async (e) => {
          e.preventDefault();
          try { await api.saveIncomingEmailRoute(route.address, { projectKey: route.projectKey, issueType: route.issueType }); setRoute({ address: '', projectKey: '', issueType: 'Task' }); setError(null); load(); } catch (err) { setError(err); }
        }}>
          <input value={route.address} onChange={(e) => setRoute({ ...route, address: e.target.value })} placeholder={tr("support@example.com")} aria-label={tr("Address")} />
          <Select value={route.projectKey} onChange={(e) => setRoute({ ...route, projectKey: e.target.value })} aria-label={tr("Project for this address")}>
            <option value="">{tr("Project…")}</option>
            {projects.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </Select>
          <Select value={route.issueType} onChange={(e) => setRoute({ ...route, issueType: e.target.value })} aria-label={tr("Issue type for this address")}>
            {TYPES.map((t) => <option key={t} value={t}>{tr(t)}</option>)}
          </Select>
          <button className="btn" disabled={!route.address || !route.projectKey}>{tr("Add")}</button>
        </form>
      </section>

      <section className="settings-card">
        <h2>{tr("People without an account")}</h2>
        <div className="radio-cards" role="radiogroup" aria-label={tr("Mail from people without an account")}>
          {[['reject', tr("Turn it away"), tr("Only people with a Trackr account can file issues by email. Nobody is answered, so spoofed mail gets nowhere.")],
            ['accept', tr("File it"), tr("Issues are reported by the Email account, with the sender written at the top; replies from the same address comment on them. Good for a support address.")]].map(([k, l, about]) => (
            <label key={k} className={`radio-card ${form.inboundUnknown === k ? 'active' : ''}`}>
              <input type="radio" name="unknown" checked={form.inboundUnknown === k} disabled={locked('inboundUnknown')}
                onChange={() => { setForm({ ...form, inboundUnknown: k }); save({ inboundUnknown: k }, k === 'accept' ? tr("Mail from outside is filed.") : tr("Mail from outside is turned away.")); }} />
              <span><strong>{l}</strong><small>{about}</small></span>
            </label>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <h2><Inbox size={16} /> {tr("Recent mail")}</h2>
        {data.recent.length === 0 ? <p className="muted">{tr("No mail yet.")}</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{tr("When")}</th><th>{tr("From")}</th><th>{tr("Subject")}</th><th>{tr("Became")}</th></tr></thead>
            <tbody>{data.recent.map((m) => (
              <tr key={m.id}>
                <td className="nowrap small">{timeAgo(m.received)}</td>
                <td className="small">{m.from}</td>
                <td className="small">{m.subject || <span className="muted">{tr("(no subject)")}</span>}</td>
                <td className="small">
                  <span className={`mail-status ${m.status}`}>{STATUS[m.status] ?? m.status}</span>{' '}
                  {m.issueKey && <Link to={`/browse/${m.issueKey}`}>{m.issueKey}</Link>}
                  {m.reason && <div className="muted">{m.reason}</div>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
