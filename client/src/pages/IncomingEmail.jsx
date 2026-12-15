import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, Inbox, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const STATUS = { issue: 'New issue', comment: 'Comment', rejected: 'Turned away', ignored: 'Ignored', error: 'Error' };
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
  const copy = (text) => { navigator.clipboard?.writeText(text); toast('Copied'); };

  return (
    <div className="incoming-email narrow-col">
      <p className="muted">
        People can file issues and comment by email. Mail to the address below with <code>+KEY</code> before the @ (for example <code>{data.plusExample ?? 'trackr+WEB@example.com'}</code>) becomes an issue in that project: the subject is the summary, the text the description, attachments its files. Replies to Trackr's notifications become comments, since their subject names the issue. Senders are matched to Trackr accounts by address, and need the same rights as on the web.
      </p>
      <ErrorBanner error={error} />

      <section className="settings-card">
        <h2>Address</h2>
        <form className="form" onSubmit={(e) => { e.preventDefault(); save({ inboundAddress: form.inboundAddress }, 'Address saved.'); }}>
          <label>The address people write to
            <input value={form.inboundAddress} disabled={locked('inboundAddress')} onChange={(e) => setForm({ ...form, inboundAddress: e.target.value })} placeholder="trackr@example.com" />
            <span className="muted small">Notification emails say to reply to it. Your mail provider must deliver <code>address+anything@</code> to the same mailbox (Gmail, Google Workspace, Microsoft 365 and Fastmail do).{locked('inboundAddress') && ` Set by ${settings.inboundAddress.env}.`}</span>
          </label>
          <div><button className="btn btn-primary" disabled={locked('inboundAddress')}>Save</button></div>
        </form>
      </section>

      <section className="settings-card">
        <h2>How mail reaches Trackr</h2>
        <h3>A mailbox Trackr reads</h3>
        <form className="form" onSubmit={(e) => { e.preventDefault(); if (form.imapUrl) save({ imapUrl: form.imapUrl }, 'Mailbox saved. Trackr checks it every minute.'); }}>
          <label>IMAP address
            <input value={form.imapUrl} disabled={locked('imapUrl')} onChange={(e) => setForm({ ...form, imapUrl: e.target.value })}
              placeholder={data.mailboxSet ? '•••••• (set; type to replace)' : 'imaps://trackr%40example.com:app-password@imap.example.com:993/INBOX'} type="password" autoComplete="off" />
            <span className="muted small">Trackr reads unread mail every minute and marks it read. Use an account only Trackr uses; with Google, an app password (or Gmail's IMAP with 2-step verification). Characters like @ in the user name are written %40.</span>
          </label>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!form.imapUrl || locked('imapUrl')}>Save mailbox</button>
            {data.mailboxSet && <button type="button" className="btn" disabled={checking} onClick={async () => {
              setChecking(true);
              try { const r = await api.checkIncomingEmail(); toast(r.ok ? `Checked: ${r.handled} new message${r.handled === 1 ? '' : 's'}.` : `Couldn't read the mailbox: ${r.error}`, r.ok ? 'success' : 'error'); await load(); } catch (e) { setError(e); } finally { setChecking(false); }
            }}><RefreshCw size={14} /> Check now</button>}
            {data.mailboxSet && !locked('imapUrl') && <button type="button" className="btn btn-subtle" onClick={() => save({ imapUrl: '' }, 'Mailbox removed.')}>Stop reading it</button>}
          </div>
          {data.lastCheck && <p className={`small ${data.lastCheck.ok ? 'muted' : 'danger-text'}`}>Last checked {timeAgo(data.lastCheck.at)}: {data.lastCheck.ok ? `${data.lastCheck.handled} new` : data.lastCheck.error}</p>}
        </form>
        <h3>Or a mail service posts to Trackr</h3>
        <p className="muted small">For Mailgun, SendGrid (inbound parse, "post the raw, full MIME message"), Postmark or a Cloudflare Email Worker: they post each message, raw, to this address.</p>
        {hook ? (
          <div className="copy-field">
            <input readOnly value={hook} aria-label="Webhook address" onFocus={(e) => e.target.select()} />
            <button type="button" className="btn" aria-label="Copy the webhook address" onClick={() => copy(hook)}><Copy size={15} /></button>
          </div>
        ) : null}
        {hook && <p className="muted small">Shown once: it holds the secret token. Making a new one stops the old one working.</p>}
        <div className="btn-row">
          <button className="btn" onClick={async () => { try { const r = await api.newIncomingEmailToken(); setHook(r.url); await load(); } catch (e) { setError(e); } }}>{data.webhookSet ? 'Make a new webhook address' : 'Make a webhook address'}</button>
          {data.webhookSet && <button className="btn btn-subtle" onClick={async () => { await api.deleteIncomingEmailToken(); setHook(null); toast('Webhook turned off.'); load(); }}>Turn the webhook off</button>}
        </div>
      </section>

      <section className="settings-card">
        <h2>Where mail goes</h2>
        <div className="form">
          <label>Mail to the plain address goes to
            <Select value={form.inboundProject} disabled={locked('inboundProject')} onChange={(e) => { setForm({ ...form, inboundProject: e.target.value }); save({ inboundProject: e.target.value }, e.target.value ? `Plain mail goes to ${e.target.value}.` : 'Plain mail is turned away.'); }} aria-label="Default project">
              <option value="">Nowhere: turn it away</option>
              {projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
            </Select>
          </label>
        </div>
        <h3>Other addresses</h3>
        <p className="muted small">Addresses your mail provider delivers to the same mailbox, such as support@, each going to a project as an issue type.</p>
        {data.routes.length > 0 && (
          <table className="table">
            <thead><tr><th>Address</th><th>Project</th><th>Becomes</th><th /></tr></thead>
            <tbody>{data.routes.map((r) => (
              <tr key={r.address}><td>{r.address}</td><td>{r.project ? <Link to={`/projects/${r.project.key}`}>{r.project.name}</Link> : '—'}</td><td>{r.issueType}</td>
                <td><button className="icon-btn" aria-label={`Remove ${r.address}`} onClick={async () => { await api.deleteIncomingEmailRoute(r.address); load(); }}><Trash2 size={15} /></button></td></tr>
            ))}</tbody>
          </table>
        )}
        <form className="add-member" onSubmit={async (e) => {
          e.preventDefault();
          try { await api.saveIncomingEmailRoute(route.address, { projectKey: route.projectKey, issueType: route.issueType }); setRoute({ address: '', projectKey: '', issueType: 'Task' }); setError(null); load(); } catch (err) { setError(err); }
        }}>
          <input value={route.address} onChange={(e) => setRoute({ ...route, address: e.target.value })} placeholder="support@example.com" aria-label="Address" />
          <Select value={route.projectKey} onChange={(e) => setRoute({ ...route, projectKey: e.target.value })} aria-label="Project for this address">
            <option value="">Project…</option>
            {projects.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </Select>
          <Select value={route.issueType} onChange={(e) => setRoute({ ...route, issueType: e.target.value })} aria-label="Issue type for this address">
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
          <button className="btn" disabled={!route.address || !route.projectKey}>Add</button>
        </form>
      </section>

      <section className="settings-card">
        <h2>People without an account</h2>
        <div className="radio-cards" role="radiogroup" aria-label="Mail from people without an account">
          {[['reject', 'Turn it away', 'Only people with a Trackr account can file issues by email. Nobody is answered, so spoofed mail gets nowhere.'],
            ['accept', 'File it', 'Issues are reported by the Email account, with the sender written at the top; replies from the same address comment on them. Good for a support address.']].map(([k, l, about]) => (
            <label key={k} className={`radio-card ${form.inboundUnknown === k ? 'active' : ''}`}>
              <input type="radio" name="unknown" checked={form.inboundUnknown === k} disabled={locked('inboundUnknown')}
                onChange={() => { setForm({ ...form, inboundUnknown: k }); save({ inboundUnknown: k }, k === 'accept' ? 'Mail from outside is filed.' : 'Mail from outside is turned away.'); }} />
              <span><strong>{l}</strong><small>{about}</small></span>
            </label>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <h2><Inbox size={16} /> Recent mail</h2>
        {data.recent.length === 0 ? <p className="muted">No mail yet.</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>When</th><th>From</th><th>Subject</th><th>Became</th></tr></thead>
            <tbody>{data.recent.map((m) => (
              <tr key={m.id}>
                <td className="nowrap small">{timeAgo(m.received)}</td>
                <td className="small">{m.from}</td>
                <td className="small">{m.subject || <span className="muted">(no subject)</span>}</td>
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
