import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, PriorityIcon, PRIORITIES, Spinner, UserSelect } from './ui.jsx';
import Select from './Select.jsx';
import LabelsInput from './LabelsInput.jsx';
import DatePicker from './DatePicker.jsx';
import { tr } from '../i18n.js';

const ACTIONS = [
  ['edit', tr("Edit fields"), tr("Assignee, priority, labels, sprint, fix version, due date")],
  ['transition', tr("Change status"), tr("Each issue follows its own workflow")],
  ['move', tr("Move to another project"), tr("Issues get new keys; the old ones keep working")],
  ['watch', tr("Watch or stop watching"), tr("Get, or stop getting, their notifications")],
  ['delete', tr("Delete"), tr("With their sub-tasks. This can't be undone")],
];

/** Change many issues at once: choose what to do, set it up, then see what happened to each one. */
export default function BulkChange({ keys, onClose, onDone }) {
  const { toast } = useApp();
  const [opts, setOpts] = useState(null);
  const [action, setAction] = useState('edit');
  const [on, setOn] = useState({}); // which fields to change
  const [v, setV] = useState({ assignee: null, priority: 'Medium', labelsAdd: [], labelsRemove: [], sprint: '', fixVersionsAdd: '', duedate: '', status: '', project: '', watch: 'watch' });
  const [comment, setComment] = useState('');
  const [notify, setNotify] = useState(true);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  useEffect(() => { api.bulkOptions(keys).then(setOpts).catch(setError); }, [keys]);
  const set = (k) => (val) => setV((x) => ({ ...x, [k]: val?.target ? val.target.value : val }));
  const tick = (k) => (e) => setOn((x) => ({ ...x, [k]: e.target.checked }));

  const body = () => {
    const b = { issues: keys, action: action === 'watch' ? v.watch : action, notify, ...(comment.trim() ? { comment: comment.trim() } : {}) };
    if (action === 'edit') {
      const f = {};
      if (on.assignee) f.assignee = v.assignee ? { accountId: v.assignee } : null;
      if (on.priority) f.priority = { name: v.priority };
      if (on.labelsAdd && v.labelsAdd.length) f.labelsAdd = v.labelsAdd;
      if (on.labelsRemove && v.labelsRemove.length) f.labelsRemove = v.labelsRemove;
      if (on.sprint) f.sprint = v.sprint ? Number(v.sprint) : null;
      if (on.fixVersionsAdd && v.fixVersionsAdd) f.fixVersionsAdd = [v.fixVersionsAdd];
      if (on.duedate) f.duedate = v.duedate || null;
      b.fields = f;
    }
    if (action === 'transition') b.status = v.status;
    if (action === 'move') b.project = v.project;
    return b;
  };
  const ready = action === 'edit' ? Object.keys(body().fields).length > 0 || !!comment.trim()
    : action === 'transition' ? !!v.status : action === 'move' ? !!v.project : action === 'delete' ? sure : true;
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.bulk(body());
      setResult(r);
      if (!r.failed) toast(tr("{0} issue{1} changed.", [r.changed, r.changed === 1 ? '' : 's']), 'success');
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const n = keys.length;

  if (result) {
    const failed = result.results.filter((r) => !r.ok);
    const moved = result.results.filter((r) => r.newKey);
    return (
      <Modal title={tr("Bulk change done")} onClose={() => onDone(result)} width={560}
        footer={<><span className="spacer" /><button className="btn btn-primary" onClick={() => onDone(result)}>{tr("Done")}</button></>}>
        <p><strong>{result.changed}</strong> {tr("of")} {n} {tr("issue")}{n === 1 ? '' : 's'} {tr("changed")}{result.failed ? <>, <strong className="text-danger">{result.failed}</strong> {tr("not changed")}</> : ''}.</p>
        {moved.length > 0 && <p className="muted small">{tr("New keys:")} {moved.map((r) => `${r.key} → ${r.newKey}`).join(', ')}</p>}
        {failed.length > 0 && (
          <table className="table bulk-failed">
            <thead><tr><th>{tr("Issue")}</th><th>{tr("Why not")}</th></tr></thead>
            <tbody>{failed.map((r) => <tr key={r.key}><td className="nowrap">{r.key}</td><td className="small">{r.error}</td></tr>)}</tbody>
          </table>
        )}
      </Modal>
    );
  }
  return (
    <Modal title={tr("Change {0} issue{1}", [n, n === 1 ? '' : 's'])} onClose={onClose} width={640}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button>
        <button className={`btn ${action === 'delete' ? 'btn-danger' : 'btn-primary'}`} disabled={!ready || busy || !opts} onClick={run}>
          {busy ? tr("Working…") : action === 'delete' ? tr("Delete {0} issue{1}", [n, n === 1 ? '' : 's']) : tr("Change {0} issue{1}", [n, n === 1 ? '' : 's'])}</button></>}>
      <ErrorBanner error={error} />
      {!opts ? <Spinner /> : (
        <div className="bulk">
          <fieldset className="bulk-actions">
            <legend className="sr-only">{tr("What to do")}</legend>
            {ACTIONS.map(([k, label, about]) => (
              <label key={k} className={`bulk-action${action === k ? ' on' : ''}`}>
                <input type="radio" name="bulk-action" value={k} checked={action === k} onChange={() => setAction(k)} />
                <span><strong>{label}</strong><span className="muted small">{about}</span></span>
              </label>
            ))}
          </fieldset>
          <div className="bulk-setup">
            {action === 'edit' && (
              <div className="bulk-fields">
                <Row k="assignee" label={tr("Assignee")} on={on} tick={tick}><UserSelect value={v.assignee} onChange={set('assignee')} aria-label={tr("New assignee")} /></Row>
                <Row k="priority" label={tr("Priority")} on={on} tick={tick}>
                  <Select value={v.priority} onChange={set('priority')} aria-label={tr("New priority")}>{PRIORITIES.map((p) => <option key={p} value={p} icon={<PriorityIcon priority={p} />}>{p}</option>)}</Select>
                </Row>
                <Row k="labelsAdd" label={tr("Add labels")} on={on} tick={tick}><LabelsInput value={v.labelsAdd} onChange={set('labelsAdd')} id="bulk-labels-add" /></Row>
                <Row k="labelsRemove" label={tr("Remove labels")} on={on} tick={tick}><LabelsInput value={v.labelsRemove} onChange={set('labelsRemove')} id="bulk-labels-remove" placeholder={tr("Labels to remove")} /></Row>
                {opts.projects.length === 1 && opts.sprints.length > 0 && (
                  <Row k="sprint" label={tr("Sprint")} on={on} tick={tick}>
                    <Select value={v.sprint} onChange={set('sprint')} aria-label={tr("New sprint")}><option value="">{tr("Backlog (no sprint)")}</option>{opts.sprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? tr(" (active)") : ''}</option>)}</Select>
                  </Row>
                )}
                {opts.projects.length === 1 && opts.versions.length > 0 && (
                  <Row k="fixVersionsAdd" label={tr("Add fix version")} on={on} tick={tick}>
                    <Select value={v.fixVersionsAdd} onChange={set('fixVersionsAdd')} aria-label={tr("Fix version to add")}><option value="">{tr("Choose…")}</option>{opts.versions.map((x) => <option key={x.id} value={x.name}>{x.name}</option>)}</Select>
                  </Row>
                )}
                <Row k="duedate" label={tr("Due date")} on={on} tick={tick}><DatePicker value={v.duedate} onChange={set('duedate')} aria-label={tr("New due date")} /></Row>
                {opts.projects.length > 1 && <p className="muted small">{tr("Sprints and versions belong to one project: choose issues from a single project to change them.")}</p>}
              </div>
            )}
            {action === 'transition' && (
              <label className="bulk-field"><span>{tr("Move to")}</span>
                <Select value={v.status} onChange={set('status')} aria-label={tr("Status to move to")}><option value="">{tr("Choose a status…")}</option>{opts.statuses.map((s) => <option key={s.id} value={s.name}>{tr(s.name)}</option>)}</Select>
                <span className="muted small">{tr("Issues whose workflow can't go there from where they are, or whose rules aren't met, are left as they are and listed afterwards.")}</span>
              </label>
            )}
            {action === 'move' && (
              <label className="bulk-field"><span>{tr("Move to project")}</span>
                <Select value={v.project} onChange={set('project')} aria-label={tr("Project to move to")}><option value="">{tr("Choose a project…")}</option>
                  {opts.moveTo.filter((p) => !(opts.projects.length === 1 && opts.projects[0] === p.key)).map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}</Select>
                <span className="muted small">{tr("Each issue gets a key in the new project, and a status of its workflow. Its sprint, components, versions, security level and project fields stay behind. Sub-tasks move with their issue.")}</span>
              </label>
            )}
            {action === 'watch' && (
              <div className="radio-row">
                <label className="check"><input type="radio" name="bulk-watch" checked={v.watch === 'watch'} onChange={() => set('watch')('watch')} /> {tr("Watch them")}</label>
                <label className="check"><input type="radio" name="bulk-watch" checked={v.watch === 'unwatch'} onChange={() => set('watch')('unwatch')} /> {tr("Stop watching them")}</label>
              </div>
            )}
            {action === 'delete' && (
              <div className="banner banner-error">
                <p><strong>{n} {tr("issue")}{n === 1 ? '' : 's'}</strong>{tr(", with their sub-tasks, comments and files, will be deleted for good.")}</p>
                <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> {tr("I understand they can't be brought back")}</label>
              </div>
            )}
            {action !== 'delete' && action !== 'watch' && (
              <label className="bulk-field"><span>{tr("Comment (optional)")}</span>
                <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} aria-label={tr("Comment on each issue")} placeholder={tr("Added to every issue changed")} />
              </label>
            )}
            {action !== 'watch' && <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> {tr("Send notification emails")}</label>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function Row({ k, label, on, tick, children }) {
  return (
    <div className={`bulk-row${on[k] ? ' on' : ''}`}>
      <label className="check"><input type="checkbox" checked={!!on[k]} onChange={tick(k)} aria-label={tr("Change {0}", [label.toLowerCase()])} /> {label}</label>
      <div className="bulk-control" onFocusCapture={() => !on[k] && tick(k)({ target: { checked: true } })}>{children}</div>
    </div>
  );
}
