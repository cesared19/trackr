// Server settings sections shared by the first-run setup screen and System settings → Server.
// `meta` is the server's description of each setting ({ value, isSet, locked, env, secret, default });
// `values` holds what the person typed; `set(key, value)` changes it; `errors` maps keys to messages.
import { Children, cloneElement, isValidElement, useId, useState } from 'react';
import { Check, CheckCircle2, CircleAlert, Lock, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import Select from './Select.jsx';

export function newSecret() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes); // works without HTTPS, unlike crypto.randomUUID
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function Field({ label, hint, error, locked, children }) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error || hint;
  // the label names the control; the hint or error describes it
  const wire = (el) => (isValidElement(el) ? cloneElement(el, { id, 'aria-describedby': note ? noteId : undefined, 'aria-invalid': error ? true : undefined }) : el);
  const control = isValidElement(children) && children.type === 'div'
    ? cloneElement(children, {}, ...Children.toArray(children.props.children).map((c, i) => (i === 0 ? wire(c) : c)))
    : wire(children);
  return (
    <div className={`sf-field ${error ? 'has-error' : ''}`}>
      <span className="sf-label">
        <label htmlFor={id}>{label}</label>
        {locked && <span className="sf-locked" title={`Set by the ${locked} environment variable`}><Lock size={12} /> {locked}</span>}
      </span>
      {control}
      {note && <span id={noteId} className={error ? 'sf-error' : 'sf-hint'}>{note}</span>}
    </div>
  );
}

/** A text input bound to a setting; locked (environment) settings are shown read-only. */
function SettingInput({ k, meta, values, set, errors, type = 'text', placeholder, ...rest }) {
  const m = meta[k] ?? {};
  if (m.locked) {
    return <input value={m.secret ? '••••••••••••' : m.value ?? ''} readOnly disabled />;
  }
  const secretPlaceholder = m.secret && m.isSet ? 'Saved (leave empty to keep it)' : placeholder;
  return (
    <input type={type} value={values[k] ?? ''} onChange={(e) => set(k, e.target.value)} placeholder={secretPlaceholder}
      spellCheck={false} autoCapitalize="off" {...rest} />
  );
}

export function Result({ result }) {
  if (!result) return null;
  return (
    <div className={`sf-result ${result.ok ? 'ok' : 'bad'}`} role="status">
      {result.ok ? <CheckCircle2 size={16} /> : <CircleAlert size={16} />}
      <span>{result.message}</span>
    </div>
  );
}

export function GeneralSection({ meta, values, set, errors, timeZones, suggestedUrl }) {
  const tz = meta.timezone ?? {};
  const signup = meta.allowSignup ?? {};
  return (
    <div className="sf-section">
      <Field label="Site name" hint="Shown on the sign-in page and in the browser tab." error={errors.siteName} locked={meta.siteName?.locked && meta.siteName.env}>
        <SettingInput k="siteName" meta={meta} values={values} set={set} errors={errors} placeholder="Trackr" maxLength={60} />
      </Field>
      <Field label="Public address" error={errors.appUrl} locked={meta.appUrl?.locked && meta.appUrl.env}
        hint="The address your team (and the desktop and mobile apps) use to open Trackr. Used for links in emails and in the API.">
        <SettingInput k="appUrl" meta={meta} values={values} set={set} errors={errors} type="url" inputMode="url" placeholder={suggestedUrl || 'https://trackr.example.com'} />
      </Field>
      <Field label="Time zone" hint="Used for dates in Insights reports." error={errors.timezone} locked={tz.locked && tz.env}>
        {tz.locked ? <input value={tz.value ?? ''} readOnly disabled /> : (
          <Select value={values.timezone ?? ''} onChange={(e) => set('timezone', e.target.value)}>
            {!timeZones?.includes(values.timezone) && values.timezone && <option value={values.timezone}>{values.timezone}</option>}
            {(timeZones ?? []).map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}
          </Select>
        )}
      </Field>
      <label className="sf-toggle">
        <input type="checkbox" checked={signup.locked ? !!signup.value : !!values.allowSignup} disabled={signup.locked}
          onChange={(e) => set('allowSignup', e.target.checked)} />
        <span>
          <strong>Let people create their own accounts</strong>
          <span className="sf-hint">Turn off to have admins add everyone from People.{signup.locked && ` Set by ${signup.env}.`}</span>
        </span>
      </label>
    </div>
  );
}

export function EmailSection({ meta, values, set, errors, setupCode, defaultTo }) {
  const [to, setTo] = useState(defaultTo ?? '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const test = async () => {
    setBusy(true); setResult(null);
    try {
      const r = await api.setupTestEmail({ setupCode, smtpUrl: meta.smtpUrl?.locked ? '' : values.smtpUrl, mailFrom: meta.mailFrom?.locked ? '' : values.mailFrom, to });
      setResult(r.ok ? { ok: true, message: `Sent to ${r.to}. Check that inbox (and its spam folder).` } : { ok: false, message: `Couldn't send: ${r.error}` });
    } catch (e) { setResult({ ok: false, message: e.message }); } finally { setBusy(false); }
  };
  return (
    <div className="sf-section">
      <Field label="Mail server" error={errors.smtpUrl} locked={meta.smtpUrl?.locked && meta.smtpUrl.env}
        hint={<>For example <code>smtps://user:password@smtp.example.com:465</code> or <code>smtp://user:password@smtp.example.com:587</code>.</>}>
        <SettingInput k="smtpUrl" meta={meta} values={values} set={set} errors={errors} placeholder="smtps://user:password@smtp.example.com:465" autoComplete="off" />
      </Field>
      <Field label="Send emails as" hint="The sender people see." error={errors.mailFrom} locked={meta.mailFrom?.locked && meta.mailFrom.env}>
        <SettingInput k="mailFrom" meta={meta} values={values} set={set} errors={errors} placeholder="Trackr <trackr@example.com>" />
      </Field>
      <div className="sf-test">
        <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Send a test email to…" aria-label="Test email recipient" />
        <button type="button" className="btn" onClick={test} disabled={busy || !to}>{busy ? 'Sending…' : 'Send test email'}</button>
      </div>
      <Result result={result} />
    </div>
  );
}

export function CobordSection({ meta, values, set, errors, setupCode, builtin }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const urlLocked = meta.cobordUrl?.locked;
  const secretLocked = meta.cobordSsoSecret?.locked;
  const check = async () => {
    setBusy(true); setResult(null);
    try {
      const r = await api.setupCheckCobord({ setupCode, url: urlLocked ? '' : values.cobordUrl });
      setResult(r.ok ? { ok: true, message: 'Trackr reaches co-bord.' } : { ok: false, message: r.error });
    } catch (e) { setResult({ ok: false, message: e.message }); } finally { setBusy(false); }
  };
  if (builtin) {
    return (
      <div className="sf-section">
        <div className="sf-note"><Check size={15} /> Whiteboards are built in: co-bord runs inside this Trackr server, with its data kept next to Trackr's. Nothing to set up.</div>
      </div>
    );
  }
  if (urlLocked && secretLocked) {
    return (
      <div className="sf-section">
        <div className="sf-note"><Lock size={15} /> Your deployment connects Whiteboards (<code>{meta.cobordUrl.value}</code>) with environment variables. Nothing to set here.</div>
        <div><button type="button" className="btn" onClick={check} disabled={busy}>{busy ? 'Checking…' : 'Check connection'}</button></div>
        <Result result={result} />
      </div>
    );
  }
  return (
    <div className="sf-section">
      <Field label="co-bord's server address" error={errors.cobordUrl} locked={urlLocked && meta.cobordUrl.env}
        hint="Where this server reaches co-bord's server, e.g. http://cobord:8080 in Docker Compose. Leave empty to turn Whiteboards off.">
        <SettingInput k="cobordUrl" meta={meta} values={values} set={set} errors={errors} type="url" placeholder="http://cobord:8080" />
      </Field>
      <Field label="Sign-in secret" error={errors.cobordSsoSecret} locked={secretLocked && meta.cobordSsoSecret.env}
        hint={<>Give co-bord the same value as <code>TRACKR_SSO_SECRET</code>, so people signed in to Trackr are signed in to Whiteboards.</>}>
        <div className="sf-inline">
          <SettingInput k="cobordSsoSecret" meta={meta} values={values} set={set} errors={errors} placeholder="At least 16 characters" autoComplete="off" />
          {!secretLocked && <button type="button" className="btn" onClick={() => set('cobordSsoSecret', newSecret())} title="Generate a random secret"><RefreshCw size={15} /> Generate</button>}
        </div>
      </Field>
      <div><button type="button" className="btn" onClick={check} disabled={busy || (!urlLocked && !values.cobordUrl)}>{busy ? 'Checking…' : 'Check connection'}</button></div>
      <Result result={result} />
    </div>
  );
}

/** The values the form starts with: saved (non-secret) values, defaults where nothing is saved. */
export function initialValues(meta) {
  return Object.fromEntries(Object.entries(meta).filter(([, m]) => !m.locked).map(([k, m]) => [k, m.secret ? '' : m.value ?? m.default ?? '']));
}

/** Only what changed, without locked settings; secrets left empty keep their saved value. */
export function changedValues(meta, values) {
  const out = {};
  for (const [k, v] of Object.entries(values)) {
    const m = meta[k];
    if (!m || m.locked) continue;
    if (m.secret) { if (v) out[k] = v; continue; }
    if ((m.value ?? m.default ?? '') !== v) out[k] = v;
  }
  return out;
}
