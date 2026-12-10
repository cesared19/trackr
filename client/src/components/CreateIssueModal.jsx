import { useEffect, useRef, useState } from 'react';
import { Paperclip } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import LabelsInput, { forgetLabels } from './LabelsInput.jsx';
import ChipPicker from './ChipPicker.jsx';
import { PendingFiles, filesFromEvent } from './CommentAttachments.jsx';
import { CustomFieldInput, SeveritySelect, componentOptions, versionOptions } from './IssueFields.jsx';
import { useFieldMeta, uses, isRequired, customFieldsFor, severityOptions, validDuration } from '../fieldsMeta.js';
import { ErrorBanner, ISSUE_TYPES, IssueTypeIcon, Modal, PRIORITIES, UserSelect } from './ui.jsx';

export default function CreateIssueModal({ defaults, onClose, onCreated }) {
  const { projects, user, toast, refresh } = useApp();
  const [f, setF] = useState({
    project: defaults.project ?? projects[0]?.key ?? '',
    issuetype: defaults.issuetype ?? 'Story',
    summary: '', description: '', priority: 'Medium',
    assignee: null, reporter: user.accountId, labels: [], storyPoints: '', duedate: '',
    parent: defaults.parent ?? '', sprint: defaults.sprint ?? '',
    severity: null, components: [], fixVersions: [], versions: [], environment: '', startDate: '', originalEstimate: '', custom: {},
  });
  const [files, setFiles] = useState([]);
  const [over, setOver] = useState(false);
  const picker = useRef(null);
  const meta = useFieldMeta(f.project);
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

  const type = f.issuetype;
  const on = (id) => uses(meta, id, type);
  const customs = customFieldsFor(meta, type);
  const empty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
  // required fields that are still empty, by name
  const missing = [
    ...[['priority', 'Priority', f.priority], ['severity', 'Severity', f.severity], ['labels', 'Labels', f.labels], ['components', 'Components', f.components],
      ['fixVersions', 'Fix versions', f.fixVersions], ['versions', 'Affects versions', f.versions], ['storyPoints', 'Story points', f.storyPoints],
      ['environment', 'Environment', f.environment], ['startDate', 'Start date', f.startDate], ['duedate', 'Due date', f.duedate],
      ['timetracking', 'Original estimate', f.originalEstimate]].filter(([id, , v]) => isRequired(meta, id, type) && empty(v)).map(([, n]) => n),
    ...customs.filter((c) => c.required && empty(f.custom[c.key])).map((c) => c.name),
  ];
  const req = (id) => (isRequired(meta, id, type) ? <span className="req"> *</span> : null);
  const setCustom = (key) => (v) => setF((s) => ({ ...s, custom: { ...s.custom, [key]: v } }));

  const submit = async (e) => {
    e.preventDefault();
    if (missing.length) { setError(new Error(`Fill in ${missing.join(', ')}.`)); return; }
    setBusy(true);
    setError(null);
    try {
      const fields = {
        project: f.project, issuetype: f.issuetype, summary: f.summary, description: f.description,
        assignee: f.assignee, parent: f.parent || null, sprint: f.sprint || null,
      };
      if (on('priority')) fields.priority = f.priority;
      if (on('labels')) fields.labels = f.labels;
      if (on('storyPoints')) fields.storyPoints = f.storyPoints === '' ? null : Number(f.storyPoints);
      if (on('duedate')) fields.duedate = f.duedate || null;
      if (on('severity') && f.severity) fields.severity = f.severity;
      if (on('components') && f.components.length) fields.components = f.components.map((id) => ({ id }));
      if (on('fixVersions') && f.fixVersions.length) fields.fixVersions = f.fixVersions.map((id) => ({ id }));
      if (on('versions') && f.versions.length) fields.versions = f.versions.map((id) => ({ id }));
      if (on('environment') && f.environment.trim()) fields.environment = f.environment;
      if (on('startDate') && f.startDate) fields.startDate = f.startDate;
      if (on('timetracking') && f.originalEstimate.trim()) fields.timetracking = { originalEstimate: f.originalEstimate };
      const custom = Object.fromEntries(customs.filter((c) => !empty(f.custom[c.key])).map((c) => [c.key, f.custom[c.key]]));
      if (Object.keys(custom).length) fields.custom = custom;
      const r = await api.createIssue(fields);
      if (files.length) {
        try { await api.uploadAttachments(r.key, files); } catch (err) { toast(`${r.key} was created, but the files weren't attached: ${err.message}`, 'error'); }
      }
      if (f.labels.length) forgetLabels();
      if (f.reporter && f.reporter !== user.accountId) await api.updateIssue(r.key, { reporter: f.reporter });
      if (another) {
        setF((s) => ({ ...s, summary: '', description: '' }));
        setFiles([]);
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
        <button className="btn btn-primary" form="create-issue" disabled={busy || !f.summary.trim() || (isSub && !f.parent) || !validDuration(f.originalEstimate)}>{busy && files.length ? 'Uploading…' : 'Create'}</button>
      </>
    }>
      <form id="create-issue" className={`form${over ? ' drag-over' : ''}`} onSubmit={submit}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); const dropped = filesFromEvent(e); setFiles((x) => [...x, ...dropped]); } }}>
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
          <textarea rows={5} value={f.description} onChange={set('description')} placeholder="Add a description…"
            onPaste={(e) => { const list = filesFromEvent(e); if (list.length) { e.preventDefault(); setFiles((x) => [...x, ...list]); } }} />
        </label>
        {on('environment') && (
          <label><span>Environment{req('environment')}</span>
            <textarea rows={2} value={f.environment} onChange={set('environment')} placeholder="Device, browser, OS or setup where it happens" />
          </label>
        )}
        {customs.filter((c) => c.type === 'paragraph').map((c) => (
          <div key={c.id} className="form-field">
            <label htmlFor={`cf-${c.id}`}>{c.name}{c.required && <span className="req"> *</span>}</label>
            <CustomFieldInput id={`cf-${c.id}`} field={c} value={f.custom[c.key]} onChange={setCustom(c.key)} />
          </div>
        ))}
        <div className="form-field">
          <span className="field-title">Attachments</span>
          <div className="create-drop" onClick={() => picker.current.click()} role="button" tabIndex={0} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), picker.current.click())}>
            <Paperclip size={16} /> Drop files here, paste a screenshot into the description, or <span className="link-btn">browse</span>
          </div>
          <input ref={picker} type="file" multiple hidden onChange={(e) => { const picked = [...e.target.files]; setFiles((x) => [...x, ...picked]); e.target.value = ''; }} />
          <PendingFiles files={files} onRemove={(i) => setFiles(files.filter((_, k) => k !== i))} />
        </div>
        <div className="form-row-2">
          <label>Assignee
            <UserSelect value={f.assignee} onChange={set('assignee')} />
            <button type="button" className="link-btn" onClick={() => setF((s) => ({ ...s, assignee: user.accountId }))}>Assign to me</button>
          </label>
          <label>Reporter <UserSelect value={f.reporter} onChange={set('reporter')} allowEmpty={false} /></label>
        </div>
        <div className="form-grid">
          {on('priority') && (
            <label><span>Priority{req('priority')}</span>
              <select value={f.priority} onChange={set('priority')}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
            </label>
          )}
          {on('severity') && (
            <div className="form-field">
              <label htmlFor="create-severity">Severity{req('severity')}</label>
              <SeveritySelect id="create-severity" value={f.severity} options={severityOptions(meta)} onChange={set('severity')} />
            </div>
          )}
          {on('labels') && (
            <div className="form-field">
              <label htmlFor="create-labels">Labels{req('labels')}</label>
              <LabelsInput id="create-labels" project={f.project} value={f.labels} onChange={set('labels')} />
            </div>
          )}
          {on('components') && (
            <div className="form-field">
              <label htmlFor="create-components">Components{req('components')}</label>
              <ChipPicker id="create-components" options={componentOptions(meta)} value={f.components} onChange={set('components')}
                placeholder={meta?.components.length ? 'Choose components' : 'None yet (Project settings → Components)'} />
            </div>
          )}
          {on('fixVersions') && (
            <div className="form-field">
              <label htmlFor="create-fix">Fix versions{req('fixVersions')}</label>
              <ChipPicker id="create-fix" options={versionOptions(meta)} value={f.fixVersions} onChange={set('fixVersions')}
                placeholder={meta?.versions.length ? 'Choose versions' : 'None yet (Project settings → Versions)'} />
            </div>
          )}
          {on('versions') && (
            <div className="form-field">
              <label htmlFor="create-affects">Affects versions{req('versions')}</label>
              <ChipPicker id="create-affects" options={versionOptions(meta)} value={f.versions} onChange={set('versions')}
                placeholder={meta?.versions.length ? 'Choose versions' : 'None yet (Project settings → Versions)'} />
            </div>
          )}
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
        <div className="form-grid">
          {on('storyPoints') && <label><span>Story points{req('storyPoints')}</span><input type="number" min="0" step="0.5" value={f.storyPoints} onChange={set('storyPoints')} /></label>}
          {on('timetracking') && (
            <label><span>Original estimate{req('timetracking')}</span>
              <input value={f.originalEstimate} onChange={set('originalEstimate')} placeholder="2d 4h" aria-invalid={!validDuration(f.originalEstimate)} />
            </label>
          )}
          {on('startDate') && <label><span>Start date{req('startDate')}</span><input type="date" value={f.startDate} onChange={set('startDate')} /></label>}
          {on('duedate') && <label><span>Due date{req('duedate')}</span><input type="date" value={f.duedate} onChange={set('duedate')} /></label>}
          {customs.filter((c) => c.type !== 'paragraph').map((c) => (
            <div key={c.id} className="form-field">
              <label htmlFor={`cf-${c.id}`}>{c.name}{c.required && <span className="req"> *</span>}</label>
              <CustomFieldInput id={`cf-${c.id}`} field={c} value={f.custom[c.key]} onChange={setCustom(c.key)} />
            </div>
          ))}
        </div>
      </form>
    </Modal>
  );
}
