import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import LabelsInput, { forgetLabels } from './LabelsInput.jsx';
import { ErrorBanner, ISSUE_TYPES, IssueTypeIcon, Modal, PRIORITIES, UserSelect } from './ui.jsx';

export default function CreateIssueModal({ defaults, onClose, onCreated }) {
  const { projects, user, toast, refresh } = useApp();
  const [f, setF] = useState({
    project: defaults.project ?? projects[0]?.key ?? '',
    issuetype: defaults.issuetype ?? 'Story',
    summary: '', description: '', priority: 'Medium',
    assignee: null, reporter: user.accountId, labels: [], storyPoints: '', duedate: '',
    parent: defaults.parent ?? '', sprint: defaults.sprint ?? '',
  });
  const [epics, setEpics] = useState([]);
  const [sprints, setSprints] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [another, setAnother] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));

  useEffect(() => {
    if (!f.project) return;
    api.epics(f.project).then((r) => setEpics(r.values)).catch(() => setEpics([]));
    api.sprints(f.project).then((r) => setSprints(r.values)).catch(() => setSprints([]));
  }, [f.project]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const fields = {
        project: f.project, issuetype: f.issuetype, summary: f.summary, description: f.description,
        priority: f.priority, assignee: f.assignee, labels: f.labels,
        storyPoints: f.storyPoints === '' ? null : Number(f.storyPoints), duedate: f.duedate || null,
        parent: f.parent || null, sprint: f.sprint || null,
      };
      const r = await api.createIssue(fields);
      if (f.labels.length) forgetLabels();
      if (f.reporter && f.reporter !== user.accountId) await api.updateIssue(r.key, { reporter: f.reporter });
      if (another) {
        setF((s) => ({ ...s, summary: '', description: '' }));
        toast(`Issue ${r.key} has been created.`, 'success');
        refresh();
      } else onCreated(r.key);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const isSub = f.issuetype === 'Subtask';
  return (
    <Modal title="Create issue" onClose={onClose} width={680} footer={
      <>
        <label className="checkbox"><input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} /> Create another</label>
        <span className="spacer" />
        <button className="btn btn-subtle" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="create-issue" disabled={busy || !f.summary.trim() || (isSub && !f.parent)}>Create</button>
      </>
    }>
      <form id="create-issue" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <p className="muted small">Required fields are marked with an asterisk <span className="req">*</span></p>
        <div className="form-row-2">
          <label><span>Project <span className="req">*</span></span>
            <select value={f.project} onChange={set('project')}>
              {projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
            </select>
          </label>
          <label><span>Issue type <span className="req">*</span></span>
            <div className="with-icon"><IssueTypeIcon type={f.issuetype} />
              <select value={f.issuetype} onChange={(e) => setF((s) => ({ ...s, issuetype: e.target.value, parent: '' }))}>
                {ISSUE_TYPES.filter((t) => t !== 'Subtask' || defaults.parent).map((t) => <option key={t} value={t}>{t === 'Subtask' ? 'Sub-task' : t}</option>)}
              </select>
            </div>
          </label>
        </div>
        <hr />
        <label><span>Summary <span className="req">*</span></span>
          <input autoFocus value={f.summary} onChange={set('summary')} maxLength={255} />
        </label>
        <label>Description
          <textarea rows={5} value={f.description} onChange={set('description')} placeholder="Add a description…" />
        </label>
        <div className="form-row-2">
          <label>Assignee
            <UserSelect value={f.assignee} onChange={set('assignee')} />
            <button type="button" className="link-btn" onClick={() => setF((s) => ({ ...s, assignee: user.accountId }))}>Assign to me</button>
          </label>
          <label>Reporter <UserSelect value={f.reporter} onChange={set('reporter')} allowEmpty={false} /></label>
        </div>
        <div className="form-row-2">
          <label>Priority
            <select value={f.priority} onChange={set('priority')}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
          </label>
          <div className="form-field">
            <label htmlFor="create-labels">Labels</label>
            <LabelsInput id="create-labels" project={f.project} value={f.labels} onChange={set('labels')} />
          </div>
        </div>
        {!isSub && f.issuetype !== 'Epic' && (
          <div className="form-row-2">
            <label>Parent (epic)
              <select value={f.parent} onChange={set('parent')}>
                <option value="">None</option>
                {epics.map((e) => <option key={e.key} value={e.key}>{e.key} {e.fields.summary}</option>)}
              </select>
            </label>
            <label>Sprint
              <select value={f.sprint} onChange={set('sprint')}>
                <option value="">Backlog</option>
                {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (active)' : ''}</option>)}
              </select>
            </label>
          </div>
        )}
        {isSub && <label>Parent <input value={f.parent} readOnly /></label>}
        <div className="form-row-2">
          <label>Story points <input type="number" min="0" step="0.5" value={f.storyPoints} onChange={set('storyPoints')} /></label>
          <label>Due date <input type="date" value={f.duedate} onChange={set('duedate')} /></label>
        </div>
      </form>
    </Modal>
  );
}
