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
import { tr } from '../i18n.js';

export default function Admin() {
  const { section = 'server' } = useParams();
  const { user } = useApp();
  if (user.role !== 'admin') return <div className="page"><div className="banner">{tr("Only administrators can see system settings.")}</div></div>;
  return (
    <div className="page">
      <h1>{tr("System settings")}</h1>
      <div className="tabs">
        <NavLink to="/admin/server" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Server")}</NavLink>
        <NavLink to="/admin/user-types" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("User types")}</NavLink>
        <NavLink to="/admin/groups" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Groups")}</NavLink>
        <NavLink to="/admin/sign-in" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Sign-in")}</NavLink>
        <NavLink to="/admin/import" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Import from Jira")}</NavLink>
        <NavLink to="/admin/import-boards" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Import from co-bord")}</NavLink>
        <NavLink to="/admin/import-tests" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Import from SparkyTC")}</NavLink>
        <NavLink to="/admin/webhooks" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Webhooks")}</NavLink>
        <NavLink to="/admin/email" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Email notifications")}</NavLink>
        <NavLink to="/admin/incoming-email" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Incoming email")}</NavLink>
        <NavLink to="/admin/delivery" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Delivery log")}</NavLink>
        <NavLink to="/admin/audit" className={({ isActive }) => (isActive ? 'active' : '')}>{tr("Audit log")}</NavLink>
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
      toast(tr("Server settings saved."), 'success');
    } catch (err) { setErrors(err.fields ?? {}); setError(err); } finally { setBusy(false); }
  };
  return (
    <form className="server-settings" onSubmit={save}>
      <p className="muted">{tr("Settings fixed by environment variables show a lock and can only be changed where the server is deployed.")}</p>
      <ErrorBanner error={error} />
      <section className="settings-card"><h2>{tr("General")}</h2>
        <GeneralSection meta={meta} values={values} set={set} errors={errors} timeZones={data.timeZones} suggestedUrl={window.location.origin} /></section>
      <section className="settings-card"><h2>{tr("Email")}</h2>
        <EmailSection meta={meta} values={values} set={set} errors={errors} defaultTo={user.emailAddress} /></section>
      <section className="settings-card"><h2>{tr("Whiteboards (co-bord)")}</h2>
        <CobordSection meta={meta} values={values} set={set} errors={errors} builtin={data.cobordBuiltin} /></section>
      <div className="settings-save">
        <button className="btn btn-primary" disabled={busy || !Object.keys(changes).length}>{busy ? tr("Saving…") : tr("Save changes")}</button>
        {!!Object.keys(changes).length && <button type="button" className="btn btn-subtle" onClick={() => { setValues(initialValues(meta)); setErrors({}); }}>{tr("Discard")}</button>}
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
      <p className="muted">{tr("Send a signed JSON request to another system when something happens in Trackr. Each carries an")} <code>X-Trackr-Signature</code> {tr("header, and failed deliveries are retried.")}</p>
      <div className="page-head"><span /><button className="btn btn-primary" onClick={() => setEditing({ name: '', url: '', events: ['issue_created', 'issue_updated'], jqlFilter: '', enabled: true })}>{tr("Create webhook")}</button></div>
      <table className="table">
        <thead><tr><th>{tr("Name")}</th><th>{tr("URL")}</th><th>{tr("Events")}</th><th>{tr("Filter")}</th><th>{tr("Deliveries")}</th><th>{tr("Status")}</th><th /></tr></thead>
        <tbody>
          {hooks.map((h) => (
            <tr key={h.id}>
              <td><strong>{h.name}</strong></td>
              <td className="small mono-cell">{h.url}</td>
              <td className="small">{h.events.join(', ')}</td>
              <td className="small">{h.jqlFilter ? <code>{h.jqlFilter}</code> : <span className="muted">{tr("All issues")}</span>}</td>
              <td className="small nowrap">{h.deliveries.sent} {tr("sent")}{h.deliveries.pending ? tr(" · {0} pending", [h.deliveries.pending]) : ''}{h.deliveries.failed ? <span className="text-danger"> · {h.deliveries.failed} {tr("failed")}</span> : ''}</td>
              <td>{h.enabled ? <span className="lozenge lozenge-done">{tr("Enabled")}</span> : <span className="lozenge lozenge-todo">{tr("Disabled")}</span>}</td>
              <td className="nowrap">
                <button className="link-btn" onClick={async () => { const r = await api.testWebhook(h.id); toast(r.ok ? tr("Test delivered") : tr("Test failed: {0}", [r.error]), r.ok ? 'success' : 'error'); load(); }}>{tr("Test")}</button>{' · '}
                <button className="link-btn" onClick={async () => setEditing(await api.webhook(h.id))}>{tr("Edit")}</button>{' · '}
                <button className="link-btn" onClick={async () => { if (confirm(tr("Delete webhook {0}?", [h.name]))) { await api.deleteWebhook(h.id); load(); } }}>{tr("Delete")}</button>
              </td>
            </tr>
          ))}
          {!hooks.length && <tr><td colSpan={7} className="muted empty">{tr("No webhooks yet.")}</td></tr>}
        </tbody>
      </table>
      {editing && <WebhookForm hook={editing} events={events} onClose={() => setEditing(null)}
        onSaved={(h) => { setEditing(null); if (h.secret && !editing.id) setSecret(h); load(); }} />}
      {secret && (
        <Modal title={tr("Webhook created")} onClose={() => setSecret(null)} width={560}>
          <p>{tr("Use this secret to verify the")} <code>X-Trackr-Signature</code> {tr("header on incoming requests. You can view it again from")} <b>{tr("Edit")}</b>.</p>
          <pre className="secret">{secret.secret}</pre>
          <p className="muted small">{tr("Verify in Node:")} <code>'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')</code></p>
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
    <Modal title={f.id ? tr("Edit webhook") : tr("Create webhook")} onClose={onClose} width={620}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="wh">{tr("Save")}</button></>}>
      <form id="wh" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>{tr("Name")} <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tr("e.g. Deploy bot")} /></label>
        <label><span>{tr("URL")} <span className="req">*</span></span><input required value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://example.com/hooks/trackr" /></label>
        <div>
          <div className="small muted" style={{ fontWeight: 600, marginBottom: 6 }}>{tr("Events")}</div>
          <div className="event-grid">{events.map((e) => <label key={e} className="checkbox"><input type="checkbox" checked={f.events.includes(e)} onChange={() => toggle(e)} /> {e}</label>)}</div>
        </div>
        <label>{tr("Only for issues matching JQL (optional)")}<textarea className="jql-input" rows={2} value={f.jqlFilter} onChange={(e) => setF({ ...f, jqlFilter: e.target.value })} placeholder={tr("project = WEB AND type = Bug")} /></label>
        <label className="checkbox"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> {tr("Enabled")}</label>
        {f.secret && <label>{tr("Signing secret")} <input readOnly value={f.secret} onFocus={(e) => e.target.select()} /></label>}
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
        ? <div className="banner banner-ok">{tr("Email delivery is configured")}{log.email.from ? <> {tr("and sends as")} <b>{log.email.from}</b></> : ''}.</div>
        : <div className="banner">{tr("Email delivery is")} <b>{tr("not configured")}</b>{tr(". Notifications are queued and logged on the server, but not sent. Set")} <code>SMTP_URL</code> {tr("(and optionally")} <code>MAIL_FROM</code> {tr("and")} <code>APP_URL</code>{tr(") on the server and restart.")}</div>}
      <h3>{tr("Who gets emailed")}</h3>
      <ul>
        <li>{tr("The")} <b>{tr("assignee")}</b>, <b>{tr("reporter")}</b> {tr("and")} <b>{tr("watchers")}</b> {tr("of an issue when it's created, edited, transitioned, assigned, commented on or gets an attachment.")}</li>
        <li>{tr("Anyone")} <b>{tr("@mentioned")}</b> {tr("in a comment by email address (e.g.")} <code>@sam@example.com</code>{tr("). They're also added as a watcher.")}</li>
        <li>{tr("Never the person who made the change. Each user can turn emails off in their profile.")}</li>
      </ul>
      <h3>{tr("Configuration")}</h3>
      <pre className="secret">{tr("SMTP_URL=smtps://user:password@smtp.example.com:465\nMAIL_FROM=\"Trackr <trackr@example.com>\"\nAPP_URL=https://trackr.example.com")}</pre>
      <button className="btn" onClick={async () => { const r = await api.testEmail(); toast(r.ok ? (r.configured ? tr("Test email sent to {0}", [r.to]) : tr("Queued, but SMTP is not configured: logged on the server only")) : tr("Failed: {0}", [r.error]), r.ok && r.configured ? 'success' : 'error'); }}>
        {tr("Send test email to")} {user.emailAddress}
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
        <Select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: 'auto' }}><option value="">{tr("All")}</option><option value="email">{tr("Emails")}</option><option value="webhook">{tr("Webhooks")}</option></Select>
        <span className="muted small">{tr("Last 200 deliveries · refreshes every 10s")}</span>
      </div>
      <table className="table">
        <thead><tr><th>{tr("Type")}</th><th>{tr("To")}</th><th>{tr("What")}</th><th>{tr("Status")}</th><th>{tr("Attempts")}</th><th>{tr("When")}</th><th /></tr></thead>
        <tbody>
          {log.values.map((r) => (
            <tr key={r.id}>
              <td className="nowrap">{r.kind === 'email' ? <><Mail size={14} aria-hidden="true" /> {tr("Email")}</> : <><Webhook size={14} aria-hidden="true" /> {tr("Webhook")}</>}</td>
              <td className="small">{r.target}</td>
              <td className="small">{r.description}</td>
              <td>
                <span className={`lozenge ${r.status === 'sent' ? 'lozenge-done' : r.status === 'failed' ? 'lozenge-failed' : 'lozenge-inprogress'}`}>{r.status}</span>
                {r.error && <div className="small text-danger">{r.error}</div>}
              </td>
              <td className="num">{r.attempts}</td>
              <td className="small nowrap">{timeAgo(r.sent ?? r.created)}{r.nextAttempt && <div className="muted">{tr("retry")} {timeAgo(r.nextAttempt).replace(' ago', '')}</div>}</td>
              <td>{r.status === 'failed' && <button className="link-btn" onClick={async () => { await api.retryDelivery(r.id); load(); }}>{tr("Retry")}</button>}</td>
            </tr>
          ))}
          {!log.values.length && <tr><td colSpan={7} className="muted empty">{tr("Nothing delivered yet.")}</td></tr>}
        </tbody>
      </table>
    </>
  );
}
