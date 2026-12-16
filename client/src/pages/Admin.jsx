import { useCallback, useEffect, useState } from 'react';
import { Mail, Webhook } from 'lucide-react';
import { NavLink, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, Spinner, timeAgo } from '../components/ui.jsx';
import JiraImport from './JiraImport.jsx';
import CobordImport from './CobordImport.jsx';
import SparkyImport from './SparkyImport.jsx';
import UserTypes from './UserTypes.jsx';
import Groups from './Groups.jsx';
import SignInSettings from './SignInSettings.jsx';
import IncomingEmail from './IncomingEmail.jsx';
import { CobordSection, EmailSection, GeneralSection, changedValues, initialValues } from '../components/ServerFields.jsx';
import Select from '../components/Select.jsx';
import AuditLog from './AuditLog.jsx';

export default function Admin() {
  const { section = 'server' } = useParams();
  const { user } = useApp();
  if (user.role !== 'admin') return <div className="page"><div className="banner">Only administrators can see system settings.</div></div>;
  return (
    <div className="page">
      <h1>System settings</h1>
      <div className="tabs">
        <NavLink to="/admin/server" className={({ isActive }) => (isActive ? 'active' : '')}>Server</NavLink>
        <NavLink to="/admin/user-types" className={({ isActive }) => (isActive ? 'active' : '')}>User types</NavLink>
        <NavLink to="/admin/groups" className={({ isActive }) => (isActive ? 'active' : '')}>Groups</NavLink>
        <NavLink to="/admin/sign-in" className={({ isActive }) => (isActive ? 'active' : '')}>Sign-in</NavLink>
        <NavLink to="/admin/import" className={({ isActive }) => (isActive ? 'active' : '')}>Import from Jira</NavLink>
        <NavLink to="/admin/import-boards" className={({ isActive }) => (isActive ? 'active' : '')}>Import from co-bord</NavLink>
        <NavLink to="/admin/import-tests" className={({ isActive }) => (isActive ? 'active' : '')}>Import from SparkyTC</NavLink>
        <NavLink to="/admin/webhooks" className={({ isActive }) => (isActive ? 'active' : '')}>Webhooks</NavLink>
        <NavLink to="/admin/email" className={({ isActive }) => (isActive ? 'active' : '')}>Email notifications</NavLink>
        <NavLink to="/admin/incoming-email" className={({ isActive }) => (isActive ? 'active' : '')}>Incoming email</NavLink>
        <NavLink to="/admin/delivery" className={({ isActive }) => (isActive ? 'active' : '')}>Delivery log</NavLink>
        <NavLink to="/admin/audit" className={({ isActive }) => (isActive ? 'active' : '')}>Audit log</NavLink>
      </div>
      {section === 'server' && <ServerSettings />}
      {section === 'user-types' && <UserTypes />}
      {section === 'groups' && <Groups />}
      {section === 'sign-in' && <SignInSettings />}
      {section === 'import' && <JiraImport />}
      {section === 'import-boards' && <CobordImport />}
      {section === 'import-tests' && <SparkyImport />}
      {section === 'webhooks' && <Webhooks />}
      {section === 'email' && <Email />}
      {section === 'incoming-email' && <IncomingEmail />}
      {section === 'delivery' && <DeliveryLog />}
      {section === 'audit' && <AuditLog />}
    </div>
  );
}

function ServerSettings() {
  const { toast, user } = useApp();
  const [data, setData] = useState(null);
  const [values, setValues] = useState({});
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.serverSettings().then((d) => { setData(d); setValues(initialValues(d.settings)); }), []);
  useEffect(() => { load().catch(setError); }, [load]);
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const meta = data.settings;
  const set = (k, v) => { setValues((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };
  const changes = changedValues(meta, values);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const d = await api.saveServerSettings(changes);
      setData(d); setValues(initialValues(d.settings));
      toast('Server settings saved.', 'success');
    } catch (err) { setErrors(err.fields ?? {}); setError(err); } finally { setBusy(false); }
  };
  return (
    <form className="server-settings" onSubmit={save}>
      <p className="muted">Settings fixed by environment variables show a lock and can only be changed where the server is deployed.</p>
      <ErrorBanner error={error} />
      <section className="settings-card"><h2>General</h2>
        <GeneralSection meta={meta} values={values} set={set} errors={errors} timeZones={data.timeZones} suggestedUrl={window.location.origin} /></section>
      <section className="settings-card"><h2>Email</h2>
        <EmailSection meta={meta} values={values} set={set} errors={errors} defaultTo={user.emailAddress} /></section>
      <section className="settings-card"><h2>Whiteboards (co-bord)</h2>
        <CobordSection meta={meta} values={values} set={set} errors={errors} builtin={data.cobordBuiltin} /></section>
      <div className="settings-save">
        <button className="btn btn-primary" disabled={busy || !Object.keys(changes).length}>{busy ? 'Saving…' : 'Save changes'}</button>
        {!!Object.keys(changes).length && <button type="button" className="btn btn-subtle" onClick={() => { setValues(initialValues(meta)); setErrors({}); }}>Discard</button>}
      </div>
    </form>
  );
}

function Webhooks() {
  const { toast } = useApp();
  const [hooks, setHooks] = useState(null);
  const [events, setEvents] = useState([]);
  const [editing, setEditing] = useState(null);
  const [secret, setSecret] = useState(null);
  const load = useCallback(() => api.webhooks().then(setHooks), []);
  useEffect(() => { load(); api.webhookEvents().then(setEvents); }, [load]);
  if (!hooks) return <Spinner />;
  return (
    <>
      <p className="muted">Webhooks POST a JSON payload to another system when something happens in Trackr. Use them to connect CI/CD, chat, BI dashboards or internal tools.
        Each request carries an <code>X-Trackr-Signature: sha256=…</code> HMAC of the body (signed with the webhook secret) and an <code>X-Trackr-Event</code> header. Failed deliveries retry with backoff (1m, 5m, 30m, 2h, 12h).</p>
      <div className="page-head"><span /><button className="btn btn-primary" onClick={() => setEditing({ name: '', url: '', events: ['issue_created', 'issue_updated'], jqlFilter: '', enabled: true })}>Create webhook</button></div>
      <table className="table">
        <thead><tr><th>Name</th><th>URL</th><th>Events</th><th>Filter</th><th>Deliveries</th><th>Status</th><th /></tr></thead>
        <tbody>
          {hooks.map((h) => (
            <tr key={h.id}>
              <td><strong>{h.name}</strong></td>
              <td className="small mono-cell">{h.url}</td>
              <td className="small">{h.events.join(', ')}</td>
              <td className="small">{h.jqlFilter ? <code>{h.jqlFilter}</code> : <span className="muted">All issues</span>}</td>
              <td className="small nowrap">{h.deliveries.sent} sent{h.deliveries.pending ? ` · ${h.deliveries.pending} pending` : ''}{h.deliveries.failed ? <span className="text-danger"> · {h.deliveries.failed} failed</span> : ''}</td>
              <td>{h.enabled ? <span className="lozenge lozenge-done">Enabled</span> : <span className="lozenge lozenge-todo">Disabled</span>}</td>
              <td className="nowrap">
                <button className="link-btn" onClick={async () => { const r = await api.testWebhook(h.id); toast(r.ok ? 'Test delivered' : `Test failed: ${r.error}`, r.ok ? 'success' : 'error'); load(); }}>Test</button>{' · '}
                <button className="link-btn" onClick={async () => setEditing(await api.webhook(h.id))}>Edit</button>{' · '}
                <button className="link-btn" onClick={async () => { if (confirm(`Delete webhook ${h.name}?`)) { await api.deleteWebhook(h.id); load(); } }}>Delete</button>
              </td>
            </tr>
          ))}
          {!hooks.length && <tr><td colSpan={7} className="muted empty">No webhooks yet.</td></tr>}
        </tbody>
      </table>
      {editing && <WebhookForm hook={editing} events={events} onClose={() => setEditing(null)}
        onSaved={(h) => { setEditing(null); if (h.secret && !editing.id) setSecret(h); load(); }} />}
      {secret && (
        <Modal title="Webhook created" onClose={() => setSecret(null)} width={560}>
          <p>Use this secret to verify the <code>X-Trackr-Signature</code> header on incoming requests. You can view it again from <b>Edit</b>.</p>
          <pre className="secret">{secret.secret}</pre>
          <p className="muted small">Verify in Node: <code>'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')</code></p>
        </Modal>
      )}
    </>
  );
}

function WebhookForm({ hook, events, onClose, onSaved }) {
  const [f, setF] = useState(hook);
  const [error, setError] = useState(null);
  const toggle = (e) => setF({ ...f, events: f.events.includes(e) ? f.events.filter((x) => x !== e) : [...f.events, e] });
  const submit = async (ev) => {
    ev.preventDefault();
    try {
      const body = { name: f.name, url: f.url, events: f.events, jqlFilter: f.jqlFilter, enabled: f.enabled };
      onSaved(f.id ? await api.updateWebhook(f.id, body) : await api.createWebhook(body));
    } catch (e) { setError(e); }
  };
  return (
    <Modal title={f.id ? 'Edit webhook' : 'Create webhook'} onClose={onClose} width={620}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="wh">Save</button></>}>
      <form id="wh" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>Name <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Deploy bot" /></label>
        <label><span>URL <span className="req">*</span></span><input required value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://example.com/hooks/trackr" /></label>
        <div>
          <div className="small muted" style={{ fontWeight: 600, marginBottom: 6 }}>Events</div>
          <div className="event-grid">{events.map((e) => <label key={e} className="checkbox"><input type="checkbox" checked={f.events.includes(e)} onChange={() => toggle(e)} /> {e}</label>)}</div>
        </div>
        <label>Only for issues matching JQL (optional)<textarea className="jql-input" rows={2} value={f.jqlFilter} onChange={(e) => setF({ ...f, jqlFilter: e.target.value })} placeholder='project = WEB AND type = Bug' /></label>
        <label className="checkbox"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Enabled</label>
        {f.secret && <label>Signing secret <input readOnly value={f.secret} onFocus={(e) => e.target.select()} /></label>}
      </form>
    </Modal>
  );
}

function Email() {
  const { user, toast } = useApp();
  const [log, setLog] = useState(null);
  useEffect(() => { api.deliveryLog('email').then(setLog); }, []);
  if (!log) return <Spinner />;
  return (
    <div className="narrow-block">
      {log.email.configured
        ? <div className="banner banner-ok">Email delivery is configured{log.email.from ? <> and sends as <b>{log.email.from}</b></> : ''}.</div>
        : <div className="banner">Email delivery is <b>not configured</b>. Notifications are queued and logged on the server, but not sent. Set <code>SMTP_URL</code> (and optionally <code>MAIL_FROM</code> and <code>APP_URL</code>) on the server and restart.</div>}
      <h3>Who gets emailed</h3>
      <ul>
        <li>The <b>assignee</b>, <b>reporter</b> and <b>watchers</b> of an issue when it's created, edited, transitioned, assigned, commented on or gets an attachment.</li>
        <li>Anyone <b>@mentioned</b> in a comment by email address (e.g. <code>@sam@example.com</code>). They're also added as a watcher.</li>
        <li>Never the person who made the change. Each user can turn emails off in their profile.</li>
      </ul>
      <h3>Configuration</h3>
      <pre className="secret">{`SMTP_URL=smtps://user:password@smtp.example.com:465
MAIL_FROM="Trackr <trackr@example.com>"
APP_URL=https://trackr.example.com`}</pre>
      <button className="btn" onClick={async () => { const r = await api.testEmail(); toast(r.ok ? (r.configured ? `Test email sent to ${r.to}` : 'Queued, but SMTP is not configured: logged on the server only') : `Failed: ${r.error}`, r.ok && r.configured ? 'success' : 'error'); }}>
        Send test email to {user.emailAddress}
      </button>
    </div>
  );
}

function DeliveryLog() {
  const [kind, setKind] = useState('');
  const [log, setLog] = useState(null);
  const load = useCallback(() => api.deliveryLog(kind).then(setLog), [kind]);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);
  if (!log) return <Spinner />;
  return (
    <>
      <div className="toolbar">
        <Select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: 'auto' }}><option value="">All</option><option value="email">Emails</option><option value="webhook">Webhooks</option></Select>
        <span className="muted small">Last 200 deliveries · refreshes every 10s</span>
      </div>
      <table className="table">
        <thead><tr><th>Type</th><th>To</th><th>What</th><th>Status</th><th>Attempts</th><th>When</th><th /></tr></thead>
        <tbody>
          {log.values.map((r) => (
            <tr key={r.id}>
              <td className="nowrap">{r.kind === 'email' ? <><Mail size={14} aria-hidden="true" /> Email</> : <><Webhook size={14} aria-hidden="true" /> Webhook</>}</td>
              <td className="small">{r.target}</td>
              <td className="small">{r.description}</td>
              <td>
                <span className={`lozenge ${r.status === 'sent' ? 'lozenge-done' : r.status === 'failed' ? 'lozenge-failed' : 'lozenge-inprogress'}`}>{r.status}</span>
                {r.error && <div className="small text-danger">{r.error}</div>}
              </td>
              <td className="num">{r.attempts}</td>
              <td className="small nowrap">{timeAgo(r.sent ?? r.created)}{r.nextAttempt && <div className="muted">retry {timeAgo(r.nextAttempt).replace(' ago', '')}</div>}</td>
              <td>{r.status === 'failed' && <button className="link-btn" onClick={async () => { await api.retryDelivery(r.id); load(); }}>Retry</button>}</td>
            </tr>
          ))}
          {!log.values.length && <tr><td colSpan={7} className="muted empty">Nothing delivered yet.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
