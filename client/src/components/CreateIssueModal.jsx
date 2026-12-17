import { useEffect, useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import LabelsInput, { forgetLabels } from './LabelsInput.jsx';
import ChipPicker from './ChipPicker.jsx';
import { PendingFiles, filesFromEvent } from './CommentAttachments.jsx';
import { CustomFieldInput, IssueSearch, LINK_CHOICES, SeveritySelect, componentOptions, versionOptions } from './IssueFields.jsx';
import { useFieldMeta, onCreate, isRequired, customFieldsOnCreate, severityOptions, validDuration } from '../fieldsMeta.js';
import { ErrorBanner, ISSUE_TYPES, IssueTypeIcon, Modal, PRIORITIES, PriorityIcon, UserSelect } from './ui.jsx';
import Select from './Select.jsx';
import DatePicker from './DatePicker.jsx';
import { useAssignable } from '../lib/assignable.js';
import { useSecurityLevels } from './SecurityLevel.jsx';
import { tr } from '../i18n.js';

export default function CreateIssueModal({ defaults, onClose, onCreated }) {
  const { projects: allProjects, user, toast, refresh } = useApp();
  // only projects this person can create issues in
  const projects = allProjects.filter((p) => (p.myPermissions?.createIssues ?? p.myPermissions?.work) !== false);
  const [f, setF] = useState({
    project: (projects.some((p) => p.key === defaults.project) ? defaults.project : null) ?? projects[0]?.key ?? '',
    issuetype: defaults.issuetype ?? 'Story',
    summary: defaults.summary ?? '', description: defaults.description ?? '', priority: 'Medium',
    assignee: null, reporter: user.accountId, labels: [], storyPoints: '', duedate: '',
    parent: defaults.parent ?? '', sprint: defaults.sprint ?? '',
    severity: null, components: [], fixVersions: [], versions: [], environment: '', startDate: '', originalEstimate: '', custom: {},
  });
  const [files, setFiles] = useState([]);
  const assignable = useAssignable(f.project);
  // someone picked before switching to a project they can't work in is let go
  useEffect(() => { if (assignable && f.assignee && !assignable.has(f.assignee)) setF((s) => ({ ...s, assignee: null })); }, [assignable]);
  const [links, setLinks] = useState([]); // [{ choice, issue }] made once the issue exists
  const [linkChoice, setLinkChoice] = useState(0);
  const [over, setOver] = useState(false);
  const picker = useRef(null);
  const meta = useFieldMeta(f.project);
  // security levels this person may use here; the project's default is chosen until they pick ('' = not restricted)
  const levels = useSecurityLevels(f.project);
  const [security, setSecurity] = useState(undefined);
  useEffect(() => setSecurity(undefined), [f.project]);
  const chosenLevel = security !== undefined ? security : (levels?.default && levels.usable.some((l) => l.id === levels.default.id) ? levels.default.id : '');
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
  // the project's Create screen for this issue type: fields that are only on the issue wait until it exists
  const on = (id) => onCreate(meta, id, type);
  const customs = customFieldsOnCreate(meta, type);
  const empty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);
  // required fields that are still empty, by name
  const missing = [
    ...[['description', tr("Description"), f.description.trim()], ['assignee', tr("Assignee"), f.assignee], ['priority', tr("Priority"), f.priority], ['severity', tr("Severity"), f.severity], ['labels', tr("Labels"), f.labels], ['components', tr("Components"), f.components],
      ['fixVersions', tr("Fix versions"), f.fixVersions], ['versions', tr("Affects versions"), f.versions], ['storyPoints', tr("Story points"), f.storyPoints],
      ['environment', tr("Environment"), f.environment], ['startDate', tr("Start date"), f.startDate], ['duedate', tr("Due date"), f.duedate],
      ['timetracking', tr("Original estimate"), f.originalEstimate]].filter(([id, , v]) => isRequired(meta, id, type) && empty(v)).map(([, n]) => n),
    ...customs.filter((c) => c.required && empty(f.custom[c.key])).map((c) => c.name),
  ];
  const req = (id) => (isRequired(meta, id, type) ? <span className="req"> *</span> : null);
  const setCustom = (key) => (v) => setF((s) => ({ ...s, custom: { ...s.custom, [key]: v } }));

  const submit = async (e) => {
    e.preventDefault();
    if (missing.length) { setError(new Error(tr("Fill in {0}.", [missing.join(', ')]))); return; }
    setBusy(true);
    setError(null);
    try {
      const fields = {
        project: f.project, issuetype: f.issuetype, summary: f.summary, description: f.description,
        assignee: f.assignee, parent: f.parent || null, sprint: f.sprint || null,
      };
      if (on('priority')) fields.priority = f.priority;
      if (levels?.usable.length && f.issuetype !== 'Subtask') fields.security = chosenLevel ? { id: chosenLevel } : null;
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
        try { await api.uploadAttachments(r.key, files); } catch (err) { toast(tr("{0} was created, but the files weren't attached: {1}", [r.key, err.message]), 'error'); }
      }
      if (on('issuelinks') && links.length) {
        const failed = [];
        for (const l of links) {
          const c = LINK_CHOICES[l.choice];
          // Jira: inwardIssue <outward> outwardIssue, e.g. inward blocks outward
          try {
            if (c.out) await api.addIssueLink(c.type, r.key, l.issue.key); else await api.addIssueLink(c.type, l.issue.key, r.key);
          } catch { failed.push(l.issue.key); }
        }
        if (failed.length) toast(tr("{0} was created, but it couldn't be linked to {1}.", [r.key, failed.join(', ')]), 'error');
      }
      defaults.onCreated?.(r.key); // e.g. a Docs page linking the issue it was created from
      if (f.labels.length) forgetLabels();
      if (f.reporter && f.reporter !== user.accountId) await api.updateIssue(r.key, { reporter: f.reporter });
      if (another) {
        setF((s) => ({ ...s, summary: '', description: '' }));
        setFiles([]);
        setLinks([]);
        toast(tr("Issue {0} has been created.", [r.key]), 'success');
        refresh();
      } else onCreated(r.key);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const isSub = f.issuetype === 'Subtask';
  return (
    <Modal title={tr("Create issue")} onClose={onClose} width={680} footer={
      <>
        <label className="checkbox"><input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} /> {tr("Create another")}</label>
        <span className="spacer" />
        <button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button>
        <button className="btn btn-primary" form="create-issue" disabled={busy || !f.summary.trim() || (isSub && !f.parent) || !validDuration(f.originalEstimate)}>{busy && files.length ? tr("Uploading…") : tr("Create")}</button>
      </>
    }>
      <form id="create-issue" className={`form${over ? ' drag-over' : ''}`} onSubmit={submit}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); const dropped = filesFromEvent(e); setFiles((x) => [...x, ...dropped]); } }}>
        <ErrorBanner error={error} />
        <p className="muted small">{tr("Required fields are marked with an asterisk")} <span className="req">*</span></p>
        <div className="form-row-2">
          <label><span>{tr("Project")} <span className="req">*</span></span>
            <Select value={f.project} onChange={set('project')} aria-label={tr("Project")}>
              {projects.map((p) => <option key={p.key} value={p.key} hint={p.name.includes(p.key) ? undefined : p.key}>{p.name}</option>)}
            </Select>
          </label>
          <label><span>{tr("Issue type")} <span className="req">*</span></span>
            <Select value={f.issuetype} onChange={(e) => setF((s) => ({ ...s, issuetype: e.target.value, parent: '' }))} aria-label={tr("Issue type")}>
              {ISSUE_TYPES.filter((t) => t !== 'Subtask' || defaults.parent).map((t) => <option key={t} value={t} icon={<IssueTypeIcon type={t} />}>{t === 'Subtask' ? tr('Sub-task') : tr(t)}</option>)}
            </Select>
          </label>
        </div>
        <hr />
        <label><span>{tr("Summary")} <span className="req">*</span></span>
          <input autoFocus value={f.summary} onChange={set('summary')} maxLength={255} />
        </label>
        {on('description') && <label><span>{tr("Description")}{req('description')}</span>
          <textarea rows={5} value={f.description} onChange={set('description')} placeholder={tr("Add a description…")}
            onPaste={(e) => { const list = filesFromEvent(e); if (list.length) { e.preventDefault(); setFiles((x) => [...x, ...list]); } }} />
        </label>}
        {on('environment') && (
          <label><span>{tr("Environment")}{req('environment')}</span>
            <textarea rows={2} value={f.environment} onChange={set('environment')} placeholder={tr("Device, browser, OS or setup where it happens")} />
          </label>
        )}
        {customs.filter((c) => c.type === 'paragraph').map((c) => (
          <div key={c.id} className="form-field">
            <label htmlFor={`cf-${c.id}`}>{c.name}{c.required && <span className="req"> *</span>}</label>
            <CustomFieldInput id={`cf-${c.id}`} field={c} value={f.custom[c.key]} onChange={setCustom(c.key)} />
          </div>
        ))}
        <div className="form-field">
          <span className="field-title">{tr("Attachments")}</span>
          <div className="create-drop" onClick={() => picker.current.click()} role="button" tabIndex={0} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), picker.current.click())}>
            <Paperclip size={16} /> {tr("Drop files here, paste a screenshot into the description, or")} <span className="link-btn">{tr("browse")}</span>
          </div>
          <input ref={picker} type="file" multiple hidden onChange={(e) => { const picked = [...e.target.files]; setFiles((x) => [...x, ...picked]); e.target.value = ''; }} />
          <PendingFiles files={files} onRemove={(i) => setFiles(files.filter((_, k) => k !== i))} />
        </div>
        <div className="form-row-2">
          {on('assignee') ? <label><span>{tr("Assignee")}{req('assignee')}</span>
            <UserSelect value={f.assignee} onChange={set('assignee')} only={assignable} />
            {(!assignable || assignable.has(user.accountId)) && <button type="button" className="link-btn" onClick={() => setF((s) => ({ ...s, assignee: user.accountId }))}>{tr("Assign to me")}</button>}
          </label> : <span />}
          <label>{tr("Reporter")} <UserSelect value={f.reporter} onChange={set('reporter')} allowEmpty={false} /></label>
        </div>
        {levels?.usable.length > 0 && !isSub && (
          <label>{tr("Security level")}
            <Select value={chosenLevel} onChange={(e) => setSecurity(e.target.value)} aria-label={tr("Security level")}>
              <option value="">{tr("Not restricted: everyone in the project")}</option>
              {levels.usable.map((l) => <option key={l.id} value={l.id} hint={l.description}>{l.name}</option>)}
            </Select>
            <span className="muted small">{chosenLevel ? tr("Only this level's members will see the issue.") : tr("Everyone who sees the project will see it.")}</span>
          </label>
        )}
        <div className="form-grid">
          {on('priority') && (
            <label><span>{tr("Priority")}{req('priority')}</span>
              <Select value={f.priority} onChange={set('priority')} aria-label={tr("Priority")}>{PRIORITIES.map((p) => <option key={p} value={p} icon={<PriorityIcon priority={p} />}>{tr(p)}</option>)}</Select>
            </label>
          )}
          {on('severity') && (
            <div className="form-field">
              <label htmlFor="create-severity">{tr("Severity")}{req('severity')}</label>
              <SeveritySelect id="create-severity" value={f.severity} options={severityOptions(meta)} onChange={set('severity')} />
            </div>
          )}
          {on('labels') && (
            <div className="form-field">
              <label htmlFor="create-labels">{tr("Labels")}{req('labels')}</label>
              <LabelsInput id="create-labels" project={f.project} value={f.labels} onChange={set('labels')} />
            </div>
          )}
          {on('components') && (
            <div className="form-field">
              <label htmlFor="create-components">{tr("Components")}{req('components')}</label>
              <ChipPicker id="create-components" options={componentOptions(meta)} value={f.components} onChange={set('components')}
                placeholder={meta?.components.length ? tr("Choose components") : tr("None yet (Project settings → Components)")} />
            </div>
          )}
          {on('fixVersions') && (
            <div className="form-field">
              <label htmlFor="create-fix">{tr("Fix versions")}{req('fixVersions')}</label>
              <ChipPicker id="create-fix" options={versionOptions(meta)} value={f.fixVersions} onChange={set('fixVersions')}
                placeholder={meta?.versions.length ? tr("Choose versions") : tr("None yet (Project settings → Versions)")} />
            </div>
          )}
          {on('versions') && (
            <div className="form-field">
              <label htmlFor="create-affects">{tr("Affects versions")}{req('versions')}</label>
              <ChipPicker id="create-affects" options={versionOptions(meta)} value={f.versions} onChange={set('versions')}
                placeholder={meta?.versions.length ? tr("Choose versions") : tr("None yet (Project settings → Versions)")} />
            </div>
          )}
        </div>
        {!isSub && f.issuetype !== 'Epic' && (
          <div className="form-row-2">
            <label>{tr("Parent (epic)")}
              <Select value={f.parent} onChange={set('parent')} aria-label={tr("Parent (epic)")} menuWidth={380}>
                <option value="">{tr("None")}</option>
                {epics.map((e) => <option key={e.key} value={e.key} icon={<IssueTypeIcon type="Epic" />} hint={e.key}>{e.fields.summary}</option>)}
              </Select>
            </label>
            <label>{tr("Sprint")}
              <Select value={f.sprint} onChange={set('sprint')} aria-label={tr("Sprint")}>
                <option value="">{tr("Backlog")}</option>
                {sprints.map((s) => <option key={s.id} value={s.id} hint={s.state === 'active' ? 'active' : undefined}>{tr(s.name)}</option>)}
              </Select>
            </label>
          </div>
        )}
        {isSub && <label>{tr("Parent")} <input value={f.parent} readOnly /></label>}
        <div className="form-grid">
          {on('storyPoints') && <label><span>{tr("Story points")}{req('storyPoints')}</span><input type="number" min="0" step="0.5" value={f.storyPoints} onChange={set('storyPoints')} /></label>}
          {on('timetracking') && (
            <label><span>{tr("Original estimate")}{req('timetracking')}</span>
              <input value={f.originalEstimate} onChange={set('originalEstimate')} placeholder="2d 4h" aria-invalid={!validDuration(f.originalEstimate)} />
            </label>
          )}
          {on('startDate') && <label><span>{tr("Start date")}{req('startDate')}</span><DatePicker value={f.startDate} onChange={set('startDate')} /></label>}
          {on('duedate') && <label><span>{tr("Due date")}{req('duedate')}</span><DatePicker value={f.duedate} onChange={set('duedate')} /></label>}
          {customs.filter((c) => c.type !== 'paragraph').map((c) => (
            <div key={c.id} className="form-field">
              <label htmlFor={`cf-${c.id}`}>{c.name}{c.required && <span className="req"> *</span>}</label>
              <CustomFieldInput id={`cf-${c.id}`} field={c} value={f.custom[c.key]} onChange={setCustom(c.key)} />
            </div>
          ))}
        </div>
        {on('issuelinks') && (
          <div className="form-field">
            <span className="form-label">{tr("Linked issues")}</span>
            {links.length > 0 && (
              <ul className="pending-links">
                {links.map((l, i) => (
                  <li key={`${l.choice}-${l.issue.key}`}>
                    <span className="muted">{LINK_CHOICES[l.choice].label}</span> <strong>{l.issue.key}</strong> <span className="ellipsis grow">{l.issue.summary}</span>
                    <button type="button" className="icon-btn" aria-label={tr("Don't link {0}", [l.issue.key])} onClick={() => setLinks(links.filter((_, k) => k !== i))}><X size={15} /></button>
                  </li>
                ))}
              </ul>
            )}
            <div className="add-link-row">
              <Select aria-label={tr("Link type")} value={linkChoice} onChange={(e) => setLinkChoice(Number(e.target.value))}>
                {LINK_CHOICES.map((c, i) => <option key={c.label} value={i}>{c.label}</option>)}
              </Select>
              <IssueSearch autoFocus={false} placeholder={tr("Search for an issue to link")} value={null} exclude={links.filter((l) => l.choice === linkChoice).map((l) => l.issue.key)}
                onChange={(issue) => issue && setLinks((x) => [...x, { choice: linkChoice, issue }])} />
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}
