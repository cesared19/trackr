// System settings → Import from SparkyTC: copy the data of a SparkyTC server that ran on its own into the SparkyTC
// built into Trackr (Tests), from its database or from one of its backups. Runs on the server; this page follows it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Download, TriangleAlert, Upload } from 'lucide-react';
import { api } from '../api.js';
import { ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import { Field } from '../components/ServerFields.jsx';
import { tr } from '../i18n.js';

const plural = (n, one, many = `${one}s`) => `${n} ${tr(n === 1 ? one : many)}`; // the words are dictionary entries
const totals = (c) => [plural(c.projects, 'project'), plural(c.testCases, 'test case'), plural(c.testRuns, 'test run'), plural(c.results, 'result'), plural(c.users, 'user')].join(' · ');
const hasData = (c) => c && (c.projects > 0 || c.testCases > 0);

export default function SparkyImport() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [f, setF] = useState({ host: '', port: '5432', database: 'sparkytc', username: 'sparkytc', password: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // the copy waiting for "replace the current data?"
  const file = useRef(null);
  const [chosen, setChosen] = useState(null);
  const load = useCallback(() => api.sparkyImportStatus().then(setStatus).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const running = status?.job?.state === 'running' || status?.status === 'starting';
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [running, load]);

  const go = async (what) => {
    setConfirm(null); setBusy(true); setError(null); setErrors({});
    try {
      if (what === 'file') await api.sparkyImportFile(chosen);
      else await api.sparkyImport(f);
      await load();
    } catch (err) {
      setErrors(err.fields ?? {});
      if (!Object.keys(err.fields ?? {}).length) setError(err);
    } finally { setBusy(false); }
  };
  // copying replaces what the built-in SparkyTC has: ask first when it has anything
  const start = (what) => (hasData(status?.current) ? setConfirm(what) : go(what));
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setErrors({ ...errors, [k]: undefined }); };

  if (!status) return error ? <ErrorBanner error={error} /> : <Spinner />;
  if (status.status === 'off') {
    return <div className="banner">{tr("Test management (SparkyTC) isn't built into this server, so there's nothing to copy into.")} {status.reason}</div>;
  }
  const job = status.job;
  return (
    <div className="import">
      <ErrorBanner error={error} />
      {job && <JobCard job={job} />}
      {!job && status.status === 'starting' && <section className="settings-card"><div className="import-file"><Spinner /> <strong>{tr("Test management is starting")}</strong></div></section>}
      {!job && status.status === 'failed' && <div className="banner">{tr("Test management could not start:")} {status.error}{tr(". Copying data in may fix it.")}</div>}

      {status.current && (
        <section className="settings-card">
          <h2>{tr("In Tests now")}</h2>
          <div className="prose-small">
            <p className="small">{totals(status.current)}</p>
            <Unlinked list={status.current.unlinked} />
          </div>
        </section>
      )}

      <section className="settings-card">
        <h2>{tr("Copy from a SparkyTC database")}</h2>
        <div className="prose-small">
        <p className="small">{tr("Copies everything: projects, test cases, plans, runs and results, with their images and videos. It")} <b>{tr("replaces")}</b> {tr("what Tests has now (that is kept aside until the next copy, and comes back by itself if the copy fails). Nothing changes on the old server. Its version doesn't matter: older data is upgraded.")}</p>
        <p className="muted small">{tr("Use the values in the old server's")} <code>.env</code>: <code>DATABASE_URL</code> (<code>jdbc:postgresql://host:port/database</code>), <code>DATABASE_USERNAME</code> {tr("and")} <code>DATABASE_PASSWORD</code>{tr(". That database must accept connections from this server.")}</p>
        </div>
        <form className="sf-section" onSubmit={(e) => { e.preventDefault(); start('server'); }}>
          <div className="sf-row">
            <Field label={tr("Host")} error={errors.host} hint={tr("Name or IP address of the old database server. If it runs in Docker on this same computer, use host.docker.internal.")}>
              <input value={f.host} onChange={set('host')} placeholder="192.168.1.20" autoComplete="off" required />
            </Field>
            <Field label={tr("Port")} error={errors.port}>
              <input value={f.port} onChange={set('port')} inputMode="numeric" required />
            </Field>
          </div>
          <div className="sf-row">
            <Field label={tr("Database")} error={errors.database}>
              <input value={f.database} onChange={set('database')} autoComplete="off" required />
            </Field>
            <Field label={tr("User")} error={errors.username}>
              <input value={f.username} onChange={set('username')} autoComplete="off" required />
            </Field>
            <Field label={tr("Password")} error={errors.password}>
              <input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" />
            </Field>
          </div>
          <div><button className="btn btn-primary" disabled={busy || running}><Download size={16} /> {running ? tr("Copying…") : tr("Copy data")}</button></div>
        </form>
      </section>

      <section className="settings-card">
        <h2>{tr("Or upload a backup")}</h2>
        <p className="small">{tr("A SparkyTC server makes a backup every day in")} <code>backups/</code> {tr("next to its")} <code>docker-compose.yml</code> {tr("(the")} <code>.dump</code> {tr("files). For the latest data, make one right before:")} <code>docker compose run --rm database-backup now</code>.</p>
        <form className="sf-section" onSubmit={(e) => { e.preventDefault(); start('file'); }}>
          <Field label={tr("Backup file")}>
            <input ref={file} type="file" accept=".dump,.backup,application/octet-stream" onChange={(e) => setChosen(e.target.files?.[0] ?? null)} />
          </Field>
          <div><button className="btn btn-primary" disabled={busy || running || !chosen}><Upload size={16} /> {busy && chosen ? tr("Uploading…") : tr("Upload and copy")}</button></div>
        </form>
      </section>

      {confirm && (
        <Modal title={tr("Replace the data in Tests?")} onClose={() => setConfirm(null)} width={480}
          footer={<><button className="btn" onClick={() => setConfirm(null)}>{tr("Cancel")}</button><button className="btn btn-danger" onClick={() => go(confirm)}>{tr("Replace it")}</button></>}>
          <p>{tr("Tests has")} {totals(status.current)} {tr("now. The copy replaces all of it.")}</p>
          <p className="muted small">{tr("The current data is kept aside on the server until the next copy, and comes back by itself if this copy fails.")}</p>
        </Modal>
      )}
    </div>
  );
}

/** SparkyTC users nobody has signed in as yet: a Trackr person whose email starts with that username becomes them. */
function Unlinked({ list }) {
  if (!list?.length) return null;
  const matched = list.filter((u) => u.trackrName);
  const unmatched = list.filter((u) => !u.trackrName);
  return (
    <>
      <p className="small">{tr("People keep their history when they open Tests with a Trackr account whose email starts with their SparkyTC username (")}<code>ana</code> → <code>ana@…</code>).</p>
      {matched.length > 0 && <p className="small">{tr("Will match:")} {matched.map((u) => `${u.username} → ${u.trackrName}`).join(', ')}.</p>}
      {unmatched.length > 0 && <p className="muted">{tr("No Trackr account yet for:")} {unmatched.map((u) => u.username).join(', ')}. <Link to="/people">{tr("Invite them")}</Link> {tr("with that email.")}</p>}
    </>
  );
}

function JobCard({ job }) {
  if (job.state === 'running') {
    return (
      <section className="settings-card import-job" aria-live="polite">
        <div className="import-file"><Spinner /> <strong>{tr("Copying SparkyTC data from")} {job.source}</strong></div>
        <p className="small">{job.step ?? tr("Starting")}…</p>
        <p className="muted small">{tr("Tests is unavailable until this finishes.")}</p>
      </section>
    );
  }
  if (job.state === 'failed') {
    return (
      <section className="settings-card import-job">
        <div className="import-file text-danger"><TriangleAlert size={18} /> <strong>{tr("Copying from")} {job.source} {tr("stopped")}</strong></div>
        <p className="small">{job.error}</p>
        <p className="muted small">{tr("Tests still has the data it had before.")}</p>
      </section>
    );
  }
  return (
    <section className="settings-card import-job" aria-live="polite">
      <div className="import-file"><CheckCircle2 size={18} className="text-success" /> <strong>{tr("Copied from")} {job.source}</strong></div>
      <p className="small">{totals(job.counts)}</p>
      <div><Link className="btn" to="/tests">{tr("Open Tests")}</Link></div>
    </section>
  );
}
