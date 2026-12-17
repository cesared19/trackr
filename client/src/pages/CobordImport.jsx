// System settings → Import from co-bord: copy another co-bord server's projects and boards into the
// Whiteboards built into Trackr. Runs on the server; this page follows its progress.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Download, TriangleAlert } from 'lucide-react';
import { api } from '../api.js';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import { Field } from '../components/ServerFields.jsx';
import { tr } from '../i18n.js';

const plural = (n, one, many = `${one}s`) => `${n} ${tr(n === 1 ? one : many)}`; // the words are dictionary entries

export default function CobordImport() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [f, setF] = useState({ url: '', username: '', password: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.cobordImportStatus().then(setStatus).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const running = status?.job?.state === 'running';
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
  }, [running, load]);

  const start = async (body) => {
    setBusy(true); setError(null); setErrors({});
    try { await api.cobordImport(body); await load(); } catch (err) { setErrors(err.fields ?? {}); if (!Object.keys(err.fields ?? {}).length) setError(err); } finally { setBusy(false); }
  };
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };

  if (!status) return error ? <ErrorBanner error={error} /> : <Spinner />;
  if (!status.builtin) {
    return <div className="banner">{tr("Whiteboards aren't built into this server (it uses a separate co-bord server), so boards can't be copied here.")}</div>;
  }
  const job = status.job;
  return (
    <div className="import">
      <ErrorBanner error={error} />
      {job && <JobCard job={job} />}

      {status.previous && !status.previous.imported && status.previous.reachable && !running && (
        <section className="settings-card">
          <h2>{tr("Boards from the previous version")}</h2>
          <p className="small">{tr("Before Whiteboards were built in, they ran as a separate co-bord server next to Trackr. It's still running, so its boards can be copied in one step. Everyone keeps their access.")}</p>
          <div><button className="btn btn-primary" disabled={busy} onClick={() => start({ source: 'previous' })}><Download size={16} /> {tr("Copy them now")}</button></div>
        </section>
      )}

      <section className="settings-card">
        <h2>{tr("Copy from a co-bord server")}</h2>
        <p className="small">{tr("Copies every project the account can see: boards with everything on them, their files and comments. You own the copies, and members who have a Trackr account (matched by name or username) keep their role. Nothing changes on the other server, and copying again later only adds new boards.")}</p>
        <form className="sf-section" onSubmit={(e) => { e.preventDefault(); start({ source: 'server', ...f }); }}>
          <Field label={tr("co-bord's address")} error={errors.url} hint={tr("The address you open it at, e.g. https://boards.example.com or http://192.168.1.20:3200.")}>
            <input type="url" value={f.url} onChange={set('url')} placeholder="https://boards.example.com" required />
          </Field>
          <div className="sf-row">
            <Field label={tr("Admin username")} error={errors.username} hint={tr("An admin there sees every project.")}>
              <input value={f.username} onChange={set('username')} autoComplete="off" required />
            </Field>
            <Field label={tr("Password")} error={errors.password}>
              <input type="password" value={f.password} onChange={set('password')} autoComplete="off" required />
            </Field>
          </div>
          <div><button className="btn btn-primary" disabled={busy || running}><Download size={16} /> {running ? tr("Copying…") : tr("Copy boards")}</button></div>
        </form>
        <p className="muted small">{tr("One board at a time works too: on the board in the other co-bord, choose")} <b>{tr("Download → co-bord file (.zip)")}</b>{tr(". Then open a board in Whiteboards and use")} <b>{tr("Templates → Import")}</b>.</p>
      </section>
    </div>
  );
}

function JobCard({ job }) {
  const p = job.progress;
  const counts = p && [plural(p.projects, 'project'), plural(p.boards, 'board'), plural(p.files, 'file'), plural(p.comments, 'comment')].join(' · ');
  const from = job.source === 'previous' ? 'the previous version' : job.source;
  if (job.state === 'running') {
    return (
      <section className="settings-card import-job" aria-live="polite">
        <div className="import-file"><Spinner /> <strong>{tr("Copying boards from")} {from}</strong></div>
        <p className="small">{p?.step ?? tr("Starting")}…</p>
        {p && <p className="muted small">{tr("So far:")} {counts}</p>}
      </section>
    );
  }
  if (job.state === 'failed') {
    return (
      <section className="settings-card import-job">
        <div className="import-file text-danger"><TriangleAlert size={18} /> <strong>{tr("Copying from")} {from} {tr("stopped")}</strong></div>
        <p className="small">{job.error}</p>
        {p && <p className="muted small">{tr("Copied before it stopped:")} {counts}{tr(". Copy again to continue; what's already here is skipped.")}</p>}
      </section>
    );
  }
  return (
    <section className="settings-card import-job" aria-live="polite">
      <div className="import-file"><CheckCircle2 size={18} className="text-success" /> <strong>{tr("Copied from")} {from}</strong></div>
      <p className="small">{counts}{p.skipped ? tr(" · {0} copied before, left as they are", [plural(p.skipped, 'board')]) : ''}</p>
      {p.warnings.length > 0 && <ul className="import-notes small">{p.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <div><Link className="btn" to="/whiteboards">{tr("Open Whiteboards")}</Link></div>
    </section>
  );
}
