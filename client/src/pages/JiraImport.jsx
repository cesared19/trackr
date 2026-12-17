// System settings → Import from Jira: choose a Jira CSV export, check what will happen, import.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, FileSpreadsheet, TriangleAlert, Upload } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { locale, tr } from '../i18n.js';

const CATEGORY = { todo: ['To Do', 'lozenge-todo'], inprogress: ['In Progress', 'lozenge-inprogress'], done: ['Done', 'lozenge-done'] };
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString(locale())} ${tr(n === 1 ? one : many)}`; // the words are dictionary entries

export default function JiraImport() {
  const { toast } = useApp();
  const [file, setFile] = useState(null); // { name, csv }
  const [preview, setPreview] = useState(null);
  const [people, setPeople] = useState({});
  const [projects, setProjects] = useState({});
  const [users, setUsers] = useState([]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [updateExisting, setUpdateExisting] = useState(true);

  useEffect(() => { api.users('').then(setUsers).catch(() => {}); }, []);

  const choose = async (f) => {
    if (!f) return;
    setError(null); setPreview(null); setResult(null);
    setBusy(tr("Reading the file…"));
    try {
      const csv = await f.text();
      setFile({ name: f.name, csv });
      const p = await api.jiraImportPreview(csv);
      setPreview(p);
      setPeople(Object.fromEntries(p.people.map((x) => [x.name, x.match ? x.match.id : 'create'])));
      setProjects(Object.fromEntries(p.projects.filter((x) => !x.exists).map((x) => [x.key, { name: x.name, type: x.type }])));
    } catch (err) { setError(err); setFile(null); } finally { setBusy(null); }
  };

  const run = async () => {
    setError(null); setBusy('Importing…');
    try {
      const conflicts = preview.projects.some((p) => p.conflicts);
      const r = await api.jiraImport({ csv: file.csv, people, projects, updateExisting: conflicts && updateExisting });
      setResult(r);
      toast(r.updated && !r.issues ? tr("Filled in fields on {0}.", [plural(r.updated, 'issue')]) : tr("Imported {0}.", [plural(r.issues, 'issue')]), 'success');
    } catch (err) { setError(err); } finally { setBusy(null); }
  };
  const reset = () => { setFile(null); setPreview(null); setResult(null); setError(null); };

  if (result) return <Done result={result} preview={preview} onAgain={reset} />;

  return (
    <div className="import">
      <ErrorBanner error={error} />
      {!preview && <Choose onFile={choose} busy={busy} />}
      {preview && (
        <>
          <section className="settings-card import-summary">
            <div className="import-file"><FileSpreadsheet size={20} /> <strong>{file.name}</strong>
              <button className="link-btn" onClick={reset} disabled={!!busy}>{tr("Choose another file")}</button></div>
            <p>
              {plural(preview.issues, 'issue')} {tr("in")} {plural(preview.projects.length, 'project')}
              {' · '}{plural(preview.comments, 'comment')}{' · '}{plural(preview.sprints, 'sprint')}
              {preview.attachments > 0 && <> · {plural(preview.attachments, 'attachment')}</>}
            </p>
            {preview.fields && Object.values(preview.fields).some(Boolean) && (
              <p className="muted small">{tr("Also:")} {[
                preview.fields.components && plural(preview.fields.components, 'component'),
                preview.fields.versions && plural(preview.fields.versions, 'version'),
                preview.fields.links && plural(preview.fields.links, 'issue link'),
                preview.fields.severity && `severity on ${plural(preview.fields.severity, 'issue')}`,
                preview.fields.environment && `environment on ${plural(preview.fields.environment, 'issue')}`,
                preview.fields.estimates && `time tracking on ${plural(preview.fields.estimates, 'issue')}`,
                preview.fields.worklogs && plural(preview.fields.worklogs, 'work log entry', 'work log entries'),
                preview.fields.flagged && `${preview.fields.flagged} flagged`,
              ].filter(Boolean).join(' · ')}{tr(". Components and versions that don't exist yet are added to the project.")}</p>
            )}
            {preview.problemCount > 0 && (
              <details className="import-problems">
                <summary><TriangleAlert size={15} /> {plural(preview.problemCount, 'row')} {tr("can't be imported")}</summary>
                <ul>{preview.problems.map((p) => <li key={p.line}>{tr("Line")} {p.line}{p.key ? ` (${p.key})` : ''}: {p.reason}</li>)}</ul>
              </details>
            )}
          </section>

          <section className="settings-card">
            <h2>{tr("Projects")}</h2>
            <p className="muted small">{tr("Issues keep their Jira keys. New issues continue numbering after the highest imported one.")}</p>
            {preview.projects.some((p) => p.conflicts) && (
              <label className="sf-toggle">
                <input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} />
                <span><strong>{tr("Fill in fields on issues already in Trackr")}</strong>
                  <span className="muted small">{tr("For issues imported before: adds components, versions, severity, environment, start date, estimates, flags and links from this file. Fields already set in Trackr are left as they are; nothing else changes.")}</span></span>
              </label>
            )}
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{tr("Key")}</th><th>{tr("Name in Trackr")}</th><th>{tr("Board")}</th><th className="num">{tr("Issues")}</th></tr></thead>
              <tbody>{preview.projects.map((p) => (
                <tr key={p.key}>
                  <td><strong>{p.key}</strong> {!p.exists && <span className="lozenge lozenge-inprogress">{tr("New")}</span>}
                    {p.exists && <div className="muted small">{tr("Adds to the existing project")}{p.conflicts ? <span className={updateExisting ? '' : 'text-danger'}> · {plural(p.conflicts, 'key')} {tr("already there")}{updateExisting ? tr(", fields filled in") : tr(", skipped")}</span> : ''}</div>}</td>
                  <td>{p.exists ? p.name : <input aria-label={tr("Name for {0}", [p.key])} value={projects[p.key].name} onChange={(e) => setProjects({ ...projects, [p.key]: { ...projects[p.key], name: e.target.value } })} />}</td>
                  <td>{p.exists ? (p.type === 'kanban' ? tr("Kanban") : tr("Scrum")) : (
                    <Select aria-label={tr("Board for {0}", [p.key])} value={projects[p.key].type} onChange={(e) => setProjects({ ...projects, [p.key]: { ...projects[p.key], type: e.target.value } })}>
                      <option value="scrum">{tr("Scrum")}</option><option value="kanban">{tr("Kanban")}</option>
                    </Select>)}</td>
                  <td className="num">{p.issues}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </section>

          <section className="settings-card">
            <h2>{tr("People")}</h2>
            <p className="muted small">{tr("Match each Jira name to someone in Trackr. Anyone you don't match is added as a deactivated user, so their name stays on their issues and comments. To let them sign in later, open People, add their email and a password, and reactivate them.")}</p>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{tr("In Jira")}</th><th className="num">{tr("Mentions")}</th><th>{tr("In Trackr")}</th></tr></thead>
              <tbody>{preview.people.map((p) => (
                <tr key={p.name}>
                  <td>{p.name}</td>
                  <td className="num">{p.mentions}</td>
                  <td>
                    <Select aria-label={tr("Trackr user for {0}", [p.name])} value={people[p.name]} onChange={(e) => setPeople({ ...people, [p.name]: e.target.value })}>
                      <option value="create">{tr("Add as a deactivated user")}</option>
                      <option value="none">{tr("Leave empty (unassigned)")}</option>
                      <optgroup label={tr("Trackr users")}>
                        {users.map((u) => <option key={u.accountId} value={u.accountId}>{u.displayName} ({u.emailAddress})</option>)}
                        {p.match && !users.some((u) => u.accountId === p.match.id) && <option value={p.match.id}>{p.match.displayName} ({p.match.email})</option>}
                      </optgroup>
                    </Select>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          </section>

          <div className="import-grid">
            <section className="settings-card">
              <h2>{tr("Statuses")}</h2>
              <ul className="import-list">{preview.statuses.map((s) => (
                <li key={s.name}><span className={`lozenge ${CATEGORY[s.category][1]}`}>{s.name}</span>
                  <span className="muted small">{s.issues} · {s.exists ? 'exists' : tr("new, in {0}", [CATEGORY[s.category][0]])}</span></li>
              ))}</ul>
            </section>
            <section className="settings-card">
              <h2>{tr("Issue types")}</h2>
              <ul className="import-list">{preview.types.map((t) => (
                <li key={t.name}><span>{t.name}{t.becomes.toLowerCase() !== t.name.toLowerCase().replace('-', '') && <span className="muted"> → {t.becomes}</span>}</span>
                  <span className="muted small">{t.issues}</span></li>
              ))}</ul>
            </section>
          </div>

          <section className="settings-card">
            <h2>{tr("Good to know")}</h2>
            <ul className="import-notes small">
              <li>{tr("Comments keep their author and date. Descriptions are converted from Jira's formatting to plain text.")}</li>
              <li>{tr("Epics, parents and sub-tasks are linked again. Sprints are recreated: the one with unfinished work becomes the active sprint.")}</li>
              <li>{tr("Attachments stay in Jira: each issue gets a link to its files, so download anything you need before Jira is switched off.")}</li>
              <li>{tr("Nobody gets notification emails for imported issues.")}</li>
            </ul>
          </section>

          <div className="settings-save">
            <button className="btn btn-primary" onClick={run} disabled={!!busy || !preview.issues}><Upload size={16} /> {busy ?? tr("Import {0}", [plural(preview.issues, 'issue')])}</button>
            <button className="btn btn-subtle" onClick={reset} disabled={!!busy}>{tr("Cancel")}</button>
          </div>
        </>
      )}
    </div>
  );
}

function Choose({ onFile, busy }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <section className="settings-card">
        <h2>{tr("1. Export from Jira")}</h2>
        <ol className="import-steps small">
          <li>{tr("In Jira, go to")} <b>{tr("Filters → View all issues")}</b> {tr("(or")} <b>{tr("Issues")}</b> {tr("in the top menu).")}</li>
          <li>{tr("Search for everything you want to move, e.g.")} <code>project in (ABC, XYZ) ORDER BY key</code>{tr(". Jira exports up to 1,000 issues at a time; split bigger projects by key range and import each file.")}</li>
          <li>{tr("Choose")} <b>{tr("Export → Export CSV (all fields)")}</b>.</li>
        </ol>
      </section>
      <section className="settings-card">
        <h2>{tr("2. Choose the file")}</h2>
        <div
          className={`dropzone ${over ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]); }}
        >
          {busy ? <><Spinner /><span>{busy}</span></> : (
            <>
              <FileSpreadsheet size={28} />
              <span>{tr("Drop the Jira CSV here, or")}</span>
              <button className="btn btn-primary" onClick={() => input.current.click()}><Upload size={16} /> {tr("Choose file")}</button>
              <span className="muted small">{tr("Nothing is imported until you've checked the preview.")}</span>
            </>
          )}
          <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => { onFile(e.target.files[0]); e.target.value = ''; }} />
        </div>
      </section>
    </>
  );
}

function Done({ result, preview, onAgain }) {
  const keys = preview.projects.map((p) => p.key);
  return (
    <div className="import">
      <section className="settings-card import-done">
        <CheckCircle2 size={36} className="text-success" />
        <h2>{result.issues || !result.updated ? tr("Imported {0}", [plural(result.issues, 'issue')]) : tr("Updated {0}", [plural(result.updated, 'issue')])}</h2>
        <p className="muted">
          {plural(result.comments, 'comment')} · {plural(result.sprints, 'new sprint')}
          {result.updated > 0 && <> {tr("· fields filled in on")} {plural(result.updated, 'existing issue')}</>}
          {result.issueLinks > 0 && <> · {plural(result.issueLinks, 'issue link')}</>}
          {result.worklogs > 0 && <> · {plural(result.worklogs, 'work log entry', 'work log entries')}</>}
          {result.projectsCreated.length > 0 && <> {tr("· new projects")} {result.projectsCreated.join(', ')}</>}
          {result.statusesCreated.length > 0 && <> {tr("· new statuses")} {result.statusesCreated.join(', ')}</>}
        </p>
        <div className="btn-row">
          {keys.map((k) => <Link key={k} className="btn" to={`/projects/${k}/backlog`}>{tr("Open")} {k}</Link>)}
          <button className="btn btn-subtle" onClick={onAgain}>{tr("Import another file")}</button>
        </div>
      </section>
      {result.usersCreated.length > 0 && (
        <section className="settings-card">
          <h2>{tr("Deactivated users added")}</h2>
          <p className="small">{result.usersCreated.join(', ')}</p>
          <p className="muted small">{tr("To let them sign in, open")} <Link to="/people">{tr("People")}</Link>{tr(", edit each one to add their email and a password, then reactivate them.")}</p>
        </section>
      )}
      {(result.skipped.length > 0 || result.warnings.length > 0) && (
        <section className="settings-card">
          <h2>{tr("Check these")}</h2>
          <ul className="import-notes small">
            {result.skipped.map((s, i) => <li key={`s${i}`}><b>{s.key || tr("Line {0}", [s.line])}</b> {tr("not imported:")} {s.reason}</li>)}
            {result.warnings.map((w, i) => <li key={`w${i}`}><b>{w.key}</b>: {w.reason}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
