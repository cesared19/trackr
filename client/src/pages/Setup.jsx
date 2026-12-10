// First-run setup: shown until the server has its first admin. Step by step: setup code (when the
// browser isn't on the server itself), admin account, server, email, Whiteboards, first project, review.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, KeyRound, Kanban, ListTodo, Mail, PenTool, Rocket, Server, UserRound } from 'lucide-react';
import { api, setToken } from '../api.js';
import { useApp } from '../App.jsx';
import { Logo, ThemeSwitch } from '../components/Layout.jsx';
import { CobordSection, EmailSection, Field, GeneralSection, changedValues, initialValues } from '../components/ServerFields.jsx';

const STEPS = [
  { id: 'code', title: 'Setup code', Icon: KeyRound },
  { id: 'admin', title: 'Admin account', Icon: UserRound },
  { id: 'server', title: 'Server', Icon: Server },
  { id: 'email', title: 'Email', Icon: Mail, optional: true },
  { id: 'cobord', title: 'Whiteboards', Icon: PenTool, optional: true },
  { id: 'project', title: 'First project', Icon: ListTodo, optional: true },
  { id: 'review', title: 'Review', Icon: Check },
];
// which step shows the error for each field the server can reject
const FIELD_STEP = {
  setupCode: 'code', displayName: 'admin', email: 'admin', password: 'admin',
  siteName: 'server', appUrl: 'server', timezone: 'server', allowSignup: 'server',
  smtpUrl: 'email', mailFrom: 'email', cobordUrl: 'cobord', cobordSsoSecret: 'cobord', projectName: 'project', projectKey: 'project',
};

const keyFrom = (name) => {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  let key = words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] ?? '');
  key = key.replace(/^[0-9]+/, '').slice(0, 10);
  return key.length >= 2 ? key : (words[0] ?? '').replace(/^[0-9]+/, '').slice(0, 4);
};

export default function Setup() {
  const { setUser } = useApp();
  const nav = useNavigate();
  const [status, setStatus] = useState(null);
  const [step, setStep] = useState(0);
  const [code, setCode] = useState('');
  const [admin, setAdmin] = useState({ displayName: '', email: '', password: '', confirm: '' });
  const [values, setValues] = useState({});
  const [project, setProject] = useState({ enabled: true, name: '', key: '', keyEdited: false, type: 'scrum' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    api.setupStatus().then((s) => {
      if (!s.needsSetup) { nav('/login', { replace: true }); return; }
      setStatus(s);
      const v = initialValues(s.settings);
      if (!s.settings.appUrl.isSet && !s.settings.appUrl.locked) v.appUrl = s.suggestedUrl;
      if (!s.settings.timezone.locked && !s.settings.timezone.isSet) {
        const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (local && s.timeZones.includes(local)) v.timezone = local;
      }
      setValues(v);
      if (!s.codeRequired) { setStep(1); return; }
      // The Mac launcher opens /setup?code=… so the person at the server doesn't have to dig through logs
      const given = new URLSearchParams(window.location.search).get('code');
      if (!given) return;
      window.history.replaceState(null, '', window.location.pathname);
      setCode(given);
      api.setupVerify(given).then(() => setStep(1)).catch(() => {});
    }).catch((e) => setMessage(e.message));
  }, [nav]);

  // the setup code only when asked for; no Whiteboards step when co-bord is built in (nothing to set up)
  const steps = useMemo(() => STEPS.filter((s) => (s.id !== 'code' || status?.codeRequired) && (s.id !== 'cobord' || !status?.cobordBuiltin)), [status]);
  const shown = (i) => steps.includes(STEPS[i]);
  const move = (from, dir) => { let i = from + dir; while (i > 0 && i < STEPS.length - 1 && !shown(i)) i += dir; return i; };
  const current = STEPS[step];
  const meta = status?.settings ?? {};
  const set = (k, v) => { setValues((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };
  const setA = (k) => (e) => { setAdmin({ ...admin, [k]: e.target.value }); setErrors((x) => ({ ...x, [k]: undefined })); };

  const go = (id) => setStep(STEPS.findIndex((s) => s.id === id));
  const next = async () => {
    setMessage(null);
    const e = {};
    if (current.id === 'code') {
      setBusy(true);
      try { await api.setupVerify(code); } catch (err) { setBusy(false); setErrors({ setupCode: err.fields?.setupCode ?? err.message }); return; }
      setBusy(false);
    }
    if (current.id === 'admin') {
      if (!admin.displayName.trim()) e.displayName = 'Your name is required.';
      if (!/^\S+@\S+\.\S+$/.test(admin.email)) e.email = 'A valid email is required.';
      if (admin.password.length < 8) e.password = 'Use at least 8 characters.';
      else if (admin.password !== admin.confirm) e.confirm = "The passwords don't match.";
    }
    if (current.id === 'server' && values.appUrl !== undefined && values.appUrl && !/^https?:\/\/[^\s/?#]+(\/\S*)?$/i.test(values.appUrl)) e.appUrl = 'Use an http(s) address like https://trackr.example.com.';
    if (current.id === 'cobord' && values.cobordUrl && !meta.cobordSsoSecret?.locked && !values.cobordSsoSecret && !meta.cobordSsoSecret?.isSet) e.cobordSsoSecret = 'Add the sign-in secret (or Generate one).';
    if (current.id === 'project' && project.enabled) {
      if (!project.name.trim()) e.projectName = 'Name the project, or skip this step.';
      if (!/^[A-Z][A-Z0-9]{1,9}$/.test(project.key)) e.projectKey = '2–10 letters or digits, starting with a letter.';
    }
    if (Object.keys(e).length) { setErrors(e); return; }
    setStep(move(step, 1));
  };
  const back = () => setStep(Math.max(status?.codeRequired ? 0 : 1, move(step, -1)));
  const skip = () => {
    if (current.id === 'email') { set('smtpUrl', ''); set('mailFrom', ''); }
    if (current.id === 'cobord') { if (!meta.cobordUrl?.locked) set('cobordUrl', ''); if (!meta.cobordSsoSecret?.locked) set('cobordSsoSecret', ''); }
    if (current.id === 'project') setProject({ ...project, enabled: false });
    setErrors({});
    setStep(move(step, 1));
  };

  const finish = async () => {
    setBusy(true); setMessage(null);
    try {
      const r = await api.setupComplete({
        setupCode: code,
        admin: { displayName: admin.displayName.trim(), email: admin.email.trim(), password: admin.password },
        settings: changedValues(meta, values),
        project: project.enabled ? { name: project.name.trim(), key: project.key, type: project.type } : undefined,
      });
      setToken(r.session.value);
      setUser(r.user);
      nav(r.project ? `/projects/${r.project}` : '/your-work', { replace: true });
    } catch (err) {
      setBusy(false);
      const fields = err.fields ?? {};
      setErrors(fields);
      const first = Object.keys(fields).map((k) => FIELD_STEP[k]).find(Boolean);
      if (first) go(first);
      setMessage(err.message);
    }
  };

  if (!status) return <div className="setup-page"><div className="setup-card">{message ? <div className="banner banner-error">{message}</div> : <div className="spinner" />}</div></div>;

  const stepNumber = steps.findIndex((s) => s.id === current.id) + 1;
  return (
    <div className="setup-page">
      <div className="setup-top">
        <span className="logo"><Logo /><span>Trackr</span></span>
        <ThemeSwitch />
      </div>
      <div className="setup-shell">
        <nav className="setup-steps" aria-label="Setup steps">
          {steps.map((s) => {
            const i = STEPS.indexOf(s);
            const state = i < step ? 'done' : i === step ? 'current' : 'todo';
            return (
              <div key={s.id} className={`setup-step ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                <span className="setup-step-icon">{state === 'done' ? <Check size={15} /> : <s.Icon size={15} />}</span>
                <span>{s.title}{s.optional && <span className="setup-optional"> · optional</span>}</span>
              </div>
            );
          })}
        </nav>
        <form className="setup-card" onSubmit={(e) => { e.preventDefault(); current.id === 'review' ? finish() : next(); }} noValidate>
          <div className="setup-count">Step {stepNumber} of {steps.length}</div>
          {message && <div className="banner banner-error" role="alert">{message}</div>}

          {current.id === 'code' && (
            <>
              <h1>Welcome to Trackr</h1>
              <p className="muted">To make sure you're the one setting up this server, enter the setup code from the server's log. With Docker Compose:</p>
              <pre className="secret">docker compose logs trackr | grep "Setup code"</pre>
              <Field label="Setup code" error={errors.setupCode}>
                <input value={code} onChange={(e) => { setCode(e.target.value); setErrors({}); }} placeholder="XXXXX-XXXXX" autoFocus autoComplete="off" spellCheck={false} className="setup-code" />
              </Field>
            </>
          )}

          {current.id === 'admin' && (
            <>
              <h1>{status.codeRequired ? 'Create the admin account' : 'Welcome to Trackr'}</h1>
              <p className="muted">{status.codeRequired ? '' : "Let's set up your server. "}This first account administers Trackr: it adds people, connects tools and changes these settings later.</p>
              <div className="form">
                <Field label="Full name" error={errors.displayName}><input value={admin.displayName} onChange={setA('displayName')} autoFocus autoComplete="name" /></Field>
                <Field label="Email" error={errors.email}><input type="email" value={admin.email} onChange={setA('email')} autoComplete="username" /></Field>
                <div className="form-row-2">
                  <Field label="Password" hint="At least 8 characters." error={errors.password}><input type="password" value={admin.password} onChange={setA('password')} autoComplete="new-password" /></Field>
                  <Field label="Confirm password" error={errors.confirm}><input type="password" value={admin.confirm} onChange={setA('confirm')} autoComplete="new-password" /></Field>
                </div>
              </div>
            </>
          )}

          {current.id === 'server' && (
            <>
              <h1>Your server</h1>
              <p className="muted">You can change all of this later in System settings → Server.</p>
              <GeneralSection meta={meta} values={values} set={set} errors={errors} timeZones={status.timeZones} suggestedUrl={status.suggestedUrl} />
            </>
          )}

          {current.id === 'email' && (
            <>
              <h1>Email notifications</h1>
              <p className="muted">Trackr emails assignees, reporters and watchers when issues change. Without a mail server, emails are only written to the server log.</p>
              <EmailSection meta={meta} values={values} set={set} errors={errors} setupCode={code} defaultTo={admin.email} />
            </>
          )}

          {current.id === 'cobord' && (
            <>
              <h1>Whiteboards (co-bord)</h1>
              <p className="muted">Whiteboards runs co-bord's real-time boards inside Trackr. It needs co-bord's server; Trackr signs people in to it.</p>
              <CobordSection meta={meta} values={values} set={set} errors={errors} setupCode={code} />
            </>
          )}

          {current.id === 'project' && (
            <>
              <h1>Your first project</h1>
              <p className="muted">Projects hold issues, boards and sprints. Issue keys start with the project key, like {project.key || 'WEB'}-1.</p>
              <div className="form">
                <div className="form-row-2">
                  <Field label="Project name" error={errors.projectName}>
                    <input value={project.name} autoFocus onChange={(e) => { const name = e.target.value; setProject({ ...project, name, key: project.keyEdited ? project.key : keyFrom(name) }); setErrors({}); }} placeholder="Web Platform" />
                  </Field>
                  <Field label="Key" error={errors.projectKey}>
                    <input value={project.key} onChange={(e) => { setProject({ ...project, key: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10), keyEdited: true }); setErrors({}); }} placeholder="WEB" />
                  </Field>
                </div>
                <div className="template-pick">
                  {[['scrum', ListTodo, 'Scrum', 'Plan in sprints with a backlog, sprint board and sprint reports.'], ['kanban', Kanban, 'Kanban', 'Continuous flow on a board, without sprints.']].map(([t, Icon, title, text]) => (
                    <button type="button" key={t} className={`template ${project.type === t ? 'selected' : ''}`} onClick={() => setProject({ ...project, type: t })} aria-pressed={project.type === t}>
                      <strong className="with-icon"><Icon size={16} /> {title}</strong><span className="muted small">{text}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {current.id === 'review' && (
            <>
              <h1>Ready to go</h1>
              <p className="muted">Check everything, then finish to sign in as the admin.</p>
              <dl className="setup-review">
                <Row label="Admin" onEdit={() => go('admin')}>{admin.displayName} · {admin.email}</Row>
                <Row label="Site" onEdit={() => go('server')}>{meta.siteName?.locked ? meta.siteName.value : values.siteName || 'Trackr'} · {meta.appUrl?.locked ? meta.appUrl.value : values.appUrl || status.suggestedUrl}</Row>
                <Row label="Time zone" onEdit={() => go('server')}>{meta.timezone?.locked ? meta.timezone.value : values.timezone}</Row>
                <Row label="Sign-up" onEdit={() => go('server')}>{(meta.allowSignup?.locked ? meta.allowSignup.value : values.allowSignup) ? 'Anyone can create an account' : 'Admins add people'}</Row>
                <Row label="Email" onEdit={() => go('email')}>{meta.smtpUrl?.locked || values.smtpUrl ? 'Mail server set' : 'Not set (emails go to the log)'}</Row>
                <Row label="Whiteboards" onEdit={status.cobordBuiltin ? undefined : () => go('cobord')}>{status.cobordBuiltin ? 'Built in' : meta.cobordUrl?.locked ? `Connected by the environment (${meta.cobordUrl.value})` : values.cobordUrl ? values.cobordUrl : 'Off'}</Row>
                <Row label="Project" onEdit={() => go('project')}>{project.enabled ? `${project.name} (${project.key}) · ${project.type === 'kanban' ? 'Kanban' : 'Scrum'}` : 'None yet'}</Row>
              </dl>
            </>
          )}

          <div className="setup-actions">
            {step > (status.codeRequired ? 0 : 1) && <button type="button" className="btn btn-subtle" onClick={back} disabled={busy}><ArrowLeft size={16} /> Back</button>}
            <span className="spacer" />
            {current.optional && <button type="button" className="btn btn-subtle" onClick={skip} disabled={busy}>Skip</button>}
            {current.id === 'review'
              ? <button className="btn btn-primary" disabled={busy}><Rocket size={16} /> {busy ? 'Setting up…' : 'Finish setup'}</button>
              : <button className="btn btn-primary" disabled={busy}>{busy ? 'Checking…' : 'Continue'} <ArrowRight size={16} /></button>}
          </div>
        </form>
      </div>
    </div>
  );
}

function Row({ label, onEdit, children }) {
  return (
    <div className="setup-review-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
      {onEdit ? <button type="button" className="link-btn" onClick={onEdit}>Edit</button> : <span />}
    </div>
  );
}
