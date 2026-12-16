import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import Attachments from './Attachments.jsx';
import LabelsInput, { forgetLabels } from './LabelsInput.jsx';
import CommentAttachments, { PendingFiles, filesFromEvent } from './CommentAttachments.jsx';
import {
  CustomFieldEditor, LinkedIssues, NamedListField, SeverityBadge, SeveritySelect, TimeTracking, WorkLog,
  componentOptions, versionOptions,
} from './IssueFields.jsx';
import { useFieldMeta, uses, customFieldsFor, severityOptions, editMode } from '../fieldsMeta.js';
import { ChevronDown, Eye, FileText, Flag, Link2, Lock, MoreHorizontal, Paperclip, Plus, X } from 'lucide-react';
import { useAssignable } from '../lib/assignable.js';
import { SecurityLevelButton } from './SecurityLevel.jsx';
import TransitionDialog from './TransitionDialog.jsx';
import {
  Avatar, Dropdown, ErrorBanner, IssueTypeIcon, ISSUE_TYPES, PriorityIcon, PRIORITIES, Spinner,
  StatusLozenge, UserSelect, formatDate, timeAgo, catKey } from './ui.jsx';
import Select from './Select.jsx';
import DatePicker from './DatePicker.jsx';

/** Full issue view; used both on /browse/KEY and inside the board/backlog modal. */
export default function IssueDetail({ issueKey, onClose, onChanged }) {
  const { user, toast, openCreate: openCreateAny, version, can, projects } = useApp();
  const nav = useNavigate();
  const [issue, setIssue] = useState(null);
  const [error, setError] = useState(null);
  const [epics, setEpics] = useState([]);
  const [sprints, setSprints] = useState([]);
  const [tab, setTab] = useState('comments');
  const [linking, setLinking] = useState(false);
  const [transitions, setTransitions] = useState(null);
  const [moving, setMoving] = useState(null); // a transition that asks for fields or a comment
  const [commentsRev, setCommentsRev] = useState(0); // remounts the comments after a move that wrote one
  const attachRef = useRef(null);
  const meta = useFieldMeta(issue?.fields.project.key);
  const assignable = useAssignable(issue?.fields.project.key);

  const load = useCallback(async () => {
    try {
      const i = await api.issue(issueKey);
      setIssue(i);
      setError(null);
      // the moves the project's workflow allows from this status
      api.transitions(issueKey).then((t) => setTransitions(t.transitions)).catch(() => setTransitions([]));
      const pk = i.fields.project.key;
      api.epics(pk).then((r) => setEpics(r.values)).catch(() => {});
      api.sprints(pk).then((r) => setSprints(r.values)).catch(() => {});
    } catch (e) { setError(e); }
  }, [issueKey]);
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => {
    const on = () => load();
    window.addEventListener('trackr:issue-changed', on);
    return () => window.removeEventListener('trackr:issue-changed', on);
  }, [load]);

  const save = async (fields) => {
    try {
      await api.updateIssue(issueKey, fields);
      await load();
      onChanged?.();
    } catch (e) { toast(e.message, 'error'); }
  };
  const transition = async (statusId) => {
    try { await api.transition(issueKey, statusId); await load(); onChanged?.(); } catch (e) { toast(e.message, 'error'); }
  };

  if (error) return <div className="issue-detail"><ErrorBanner error={error} /></div>;
  if (!issue) return <div className="issue-detail"><Spinner /></div>;
  const f = issue.fields;
  // someone who may only view this project's issues (Limited access, or the Viewer role) sees them read-only
  const perms = projects.find((p) => p.key === f.project.key)?.myPermissions;
  // the project's permission scheme: editing, moving, assigning, deleting… each may be allowed or not
  const may = (k) => (perms ? perms[k] ?? perms.work : true);
  const readOnly = perms ? !may('editIssues') : false;
  const openCreate = perms && !may('createIssues') ? null : openCreateAny;
  const type = f.issuetype.name;
  // the issue screen (Project settings → Fields → Screens): hidden fields aren't shown; read-only ones can't be edited
  // here (a project admin still can)
  const em = (id) => { const m = editMode(meta, id, type); return m === 'readonly' && perms?.admin ? 'editable' : m; };
  const on = (id) => uses(meta, id, type) && em(id) !== 'hidden';
  const customs = customFieldsFor(meta, type).filter((c) => em(c.key) !== 'hidden');
  const sevOptions = severityOptions(meta);
  const isDone = catKey(f.status) === 'done';
  const saveCustom = (field, v) => save({ custom: { [field.key]: v } });
  const watching = f.watchers.some((w) => w.accountId === user.accountId);

  const del = async () => {
    const hasSubs = f.subtasks.length > 0;
    if (!confirm(`Delete ${issue.key}?${hasSubs ? ` Its ${f.subtasks.length} sub-task(s) will also be deleted.` : ''} This can't be undone.`)) return;
    try {
      await api.deleteIssue(issue.key, hasSubs);
      toast(`${issue.key} deleted.`, 'success');
      onChanged?.();
      if (onClose) onClose(); else nav(`/projects/${f.project.key}`);
    } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="issue-detail">
      <div className="issue-topbar">
        <div className="breadcrumbs">
          <Link to={`/projects/${f.project.key}`}>{f.project.name}</Link>
          {f.parent && <> / <IssueTypeIcon type={f.parent.fields.issuetype.name} size={14} /> <Link to={`/browse/${f.parent.key}`}>{f.parent.key}</Link></>}
          {' / '}<IssueTypeIcon type={f.issuetype.name} size={14} /> <Link to={`/browse/${issue.key}`}>{issue.key}</Link>
        </div>
        <div className="issue-actions">
          {f.flagged && <span className="flag-pill" title="Flagged"><Flag size={14} /> Flagged</span>}
          <SecurityLevelButton projectKey={f.project.key} value={f.security} disabled={readOnly} onChange={(security) => save({ security })} />
          <button className="btn btn-subtle" onClick={async () => { await (watching ? api.unwatch(issue.key) : api.watch(issue.key)); load(); }}
            title={watching ? 'Stop watching' : 'Start watching'}><Eye size={15} /> {f.watchers.length}</button>
          <button className="btn btn-subtle" onClick={() => { navigator.clipboard?.writeText(`${location.origin}/browse/${issue.key}`); toast('Link copied'); }} aria-label="Copy link" title="Copy link"><Link2 size={15} /></button>
          <Dropdown align="right" trigger={({ toggle }) => <button className="btn btn-subtle" onClick={toggle} aria-label="More actions"><MoreHorizontal size={16} /></button>}>
            {openCreate && f.issuetype.name !== 'Subtask' && f.issuetype.name !== 'Epic' && (
              <button data-close className="menu-item" onClick={() => openCreate({ project: f.project.key, issuetype: 'Subtask', parent: issue.key })}>Create sub-task</button>
            )}
            {!readOnly && on('flagged') && (
              <button data-close className="menu-item" onClick={() => save({ flagged: !f.flagged })}><Flag size={16} /> {f.flagged ? 'Remove flag' : 'Add flag'}</button>
            )}
            {(may('deleteIssues') || (may('deleteOwnIssues') && f.reporter?.accountId === user.accountId)) && <button data-close className="menu-item danger" onClick={del}>Delete</button>}
            {readOnly && <div className="menu-item muted small">You can view and comment only</div>}
          </Dropdown>
          {onClose && <button className="btn btn-subtle" onClick={onClose} aria-label="Close"><X size={16} /></button>}
        </div>
      </div>

      {readOnly && (
        <div className="readonly-banner" role="note"><Lock size={14} /> You can view and comment on {f.project.name}'s issues. To change them, ask a project admin to make you a member.</div>
      )}
      <div className={`issue-columns ${readOnly ? 'readonly' : ''}`}>
        <div className="issue-main">
          <fieldset className="ro-fieldset" disabled={readOnly}>
          <InlineText className="issue-summary" value={f.summary} onSave={(v) => save({ summary: v })} />
          {!readOnly && <div className="quick-actions">
            {may('createAttachments') && <button className="btn btn-subtle" onClick={() => attachRef.current?.()}><Paperclip size={16} /> Attach</button>}
            {openCreate && type === 'Epic' && <button className="btn btn-subtle" onClick={() => openCreate({ project: f.project.key, issuetype: 'Story', parent: issue.key })}><Plus size={16} /> Add child issue</button>}
            {openCreate && !['Epic', 'Subtask'].includes(type) && <button className="btn btn-subtle" onClick={() => openCreate({ project: f.project.key, issuetype: 'Subtask', parent: issue.key })}><Plus size={16} /> Add sub-task</button>}
            {on('issuelinks') && <button className="btn btn-subtle" onClick={() => setLinking(true)}><Link2 size={16} /> Link issue</button>}
          </div>}
          {em('description') !== 'hidden' && <section>
            <h3>Description</h3>
            <InlineTextarea value={f.description} placeholder="Add a description…" readOnly={em('description') === 'readonly'} onSave={(v) => save({ description: v })} />
          </section>}
          {on('environment') && (
            <section>
              <h3>Environment</h3>
              <InlineTextarea value={f.environment ?? ''} placeholder="Device, browser, OS or setup where it happens…" readOnly={em('environment') === 'readonly'} onSave={(v) => save({ environment: v })} />
            </section>
          )}
          {customs.filter((c) => c.type === 'paragraph').map((c) => (
            <section key={c.id}>
              <h3>{c.name}</h3>
              <InlineTextarea value={f.custom?.[c.key] ?? ''} placeholder={`Add ${c.name.toLowerCase()}…`} readOnly={em(c.key) === 'readonly'} onSave={(v) => saveCustom(c, v)} />
            </section>
          ))}

          <Attachments issueKey={issue.key} openRef={attachRef} updated={f.updated} onChange={() => { load(); onChanged?.(); }} />
          {on('issuelinks') && <LinkedIssues issue={issue} adding={linking} setAdding={setLinking} onChanged={() => { load(); onChanged?.(); }} />}
          <WebLinks issueKey={issue.key} />
          {can('docs') && <DocPages issueKey={issue.key} />}

          {f.issuetype.name === 'Epic' && (
            <ChildList title="Child issues" items={f.children ?? []}
              onAdd={openCreate && (() => openCreate({ project: f.project.key, issuetype: 'Story', parent: issue.key }))} />
          )}
          {!['Epic', 'Subtask'].includes(f.issuetype.name) && (
            <ChildList title="Sub-tasks" items={f.subtasks}
              onAdd={openCreate && (() => openCreate({ project: f.project.key, issuetype: 'Subtask', parent: issue.key }))} />
          )}

          </fieldset>
          <section className="activity">
            <h3>Activity</h3>
            <div className="tabs">
              <button className={tab === 'comments' ? 'active' : ''} onClick={() => setTab('comments')}>Comments</button>
              <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>History</button>
              {on('timetracking') && <button className={tab === 'worklog' ? 'active' : ''} onClick={() => setTab('worklog')}>Work log</button>}
            </div>
            {tab === 'comments' && <Comments key={commentsRev} issueKey={issue.key} onChange={load} canAdd={may('addComments')} />}
            {tab === 'history' && <History issueKey={issue.key} updated={f.updated} />}
            {tab === 'worklog' && <WorkLog issueKey={issue.key} updated={f.updated} />}
          </section>
        </div>

        <div className="issue-side">
          <Dropdown trigger={({ toggle }) => (
            <button className={`status-btn status-${catKey(f.status)}`} onClick={toggle} disabled={!may('transitionIssues')}
              title={may('transitionIssues') ? undefined : "You don't have permission to move issues in this project"}>{f.status.name} <ChevronDown size={14} aria-hidden="true" /></button>
          )}>
            {(transitions ?? []).map((t) => (
              <button key={t.id} data-close className="menu-item" onClick={() => (t.hasScreen ? setMoving(t) : transition(t.id))}>
                {t.name !== t.to.name && <span className="transition-name">{t.name}</span>}
                <span className="muted">→</span> <StatusLozenge status={t.to} />
              </button>
            ))}
            {transitions && !transitions.length && <div className="menu-note muted small">The workflow has no moves from {f.status.name}.</div>}
          </Dropdown>
          <fieldset className="ro-fieldset" disabled={readOnly}>
          {f.resolution && !(on('resolution') && isDone) && <span className="resolved">✓ {f.resolution.name}</span>}
          {on('resolution') && isDone && meta && (
            <label className="resolution-pick">Resolution
              <Select value={f.resolution?.name ?? 'Done'} onChange={(e) => save({ resolution: e.target.value })}>
                {meta.resolutions.map((r) => <option key={r}>{r}</option>)}
              </Select>
            </label>
          )}

          <div className="details">
            <h4>Details</h4>
            <Field label="Assignee" mode={em('assignee') === 'editable' && !may('assignIssues') ? 'readonly' : em('assignee')}>
              <UserSelect value={f.assignee?.accountId} current={f.assignee} onChange={(v) => save({ assignee: v })} aria-label="Assignee" only={assignable} />
              {f.assignee?.accountId !== user.accountId && (!assignable || assignable.has(user.accountId)) && <button className="link-btn" onClick={() => save({ assignee: user.accountId })}>Assign to me</button>}
            </Field>
            <Field label="Reporter">
              <UserSelect value={f.reporter?.accountId} current={f.reporter} onChange={(v) => save({ reporter: v })} allowEmpty={false} aria-label="Reporter" />
            </Field>
            <Field label="Type">
              <Select value={f.issuetype.name} onChange={(e) => save({ issuetype: e.target.value })} aria-label="Type">
                {ISSUE_TYPES.filter((t) => (t === 'Subtask') === (f.issuetype.name === 'Subtask')).map((t) => <option key={t} value={t} icon={<IssueTypeIcon type={t} />}>{t === 'Subtask' ? 'Sub-task' : t}</option>)}
              </Select>
            </Field>
            {on('priority') && (
              <Field label="Priority" mode={em('priority')}>
                <Select value={f.priority.name} onChange={(e) => save({ priority: e.target.value })} aria-label="Priority">
                  {PRIORITIES.map((p) => <option key={p} icon={<PriorityIcon priority={p} />}>{p}</option>)}
                </Select>
              </Field>
            )}
            {on('severity') && (
              <Field label="Severity" mode={em('severity')}>
                <SeveritySelect value={f.severity} options={sevOptions} onChange={(v) => save({ severity: v })} aria-label="Severity" />
              </Field>
            )}
            {on('components') && (
              <Field label="Components" mode={em('components')}>
                <NamedListField items={f.components ?? []} options={componentOptions(meta)} placeholder={meta?.components.length ? 'Choose components' : 'Add components in Project settings'}
                  link={(c) => `/issues?jql=${encodeURIComponent(`project = ${f.project.key} AND component = "${c.name}"`)}`}
                  onSave={(v) => save({ components: v })} />
              </Field>
            )}
            {on('fixVersions') && (
              <Field label="Fix versions" mode={em('fixVersions')}>
                <NamedListField items={f.fixVersions ?? []} options={versionOptions(meta, (f.fixVersions ?? []).map((v) => v.id))} placeholder={meta?.versions.length ? 'Choose versions' : 'Add versions in Project settings'}
                  link={(v) => `/issues?jql=${encodeURIComponent(`project = ${f.project.key} AND fixVersion = "${v.name}"`)}`}
                  onSave={(v) => save({ fixVersions: v })} />
              </Field>
            )}
            {on('versions') && (
              <Field label="Affects versions" mode={em('versions')}>
                <NamedListField items={f.versions ?? []} options={versionOptions(meta, (f.versions ?? []).map((v) => v.id))} placeholder={meta?.versions.length ? 'Choose versions' : 'Add versions in Project settings'}
                  link={(v) => `/issues?jql=${encodeURIComponent(`project = ${f.project.key} AND affectedVersion = "${v.name}"`)}`}
                  onSave={(v) => save({ versions: v })} />
              </Field>
            )}
            {f.issuetype.name !== 'Epic' && f.issuetype.name !== 'Subtask' && (
              <Field label="Parent">
                <Select value={f.parent?.key ?? ''} onChange={(e) => save({ parent: e.target.value || null })} aria-label="Parent" menuWidth={340}>
                  <option value="">None</option>
                  {epics.map((e) => <option key={e.key} value={e.key} icon={<IssueTypeIcon type="Epic" />} hint={e.key}>{e.fields.summary}</option>)}
                </Select>
              </Field>
            )}
            {f.issuetype.name !== 'Epic' && (
              <Field label="Sprint">
                {f.issuetype.name === 'Subtask' ? <span>{f.sprint?.name ?? 'None'}</span> : (
                  <Select value={f.sprint?.id ?? ''} onChange={(e) => save({ sprint: e.target.value || null })} aria-label="Sprint">
                    <option value="">None (backlog)</option>
                    {f.sprint?.state === 'closed' && <option value={f.sprint.id} disabled hint="closed">{f.sprint.name}</option>}
                    {sprints.map((s) => <option key={s.id} value={s.id} hint={s.state === 'active' ? 'active' : undefined}>{s.name}</option>)}
                  </Select>
                )}
              </Field>
            )}
            {on('storyPoints') && (
              <Field label="Story points" mode={em('storyPoints')}>
                <InlineText value={f.storyPoints == null ? '' : String(f.storyPoints)} placeholder="None" type="number"
                  onSave={(v) => save({ storyPoints: v === '' ? null : Number(v) })} />
              </Field>
            )}
            {on('labels') && (
              <Field label="Labels" mode={em('labels')}>
                <LabelsField labels={f.labels} project={f.project.key}
                  onSave={async (labels) => { await save({ labels }); forgetLabels(); }} />
              </Field>
            )}
            {on('startDate') && (
              <Field label="Start date" mode={em('startDate')}>
                <DatePicker aria-label="Start date" value={f.startDate ?? ''} onChange={(e) => save({ startDate: e.target.value || null })} />
              </Field>
            )}
            {on('duedate') && (
              <Field label="Due date" mode={em('duedate')}>
                <DatePicker aria-label="Due date" value={f.duedate ?? ''} onChange={(e) => save({ duedate: e.target.value || null })} />
              </Field>
            )}
            {customs.filter((c) => c.type !== 'paragraph').map((c) => (
              <Field key={c.id} label={c.name} mode={em(c.key)}>
                <CustomFieldEditor field={c} value={f.custom?.[c.key]} onSave={(v) => saveCustom(c, v)} />
              </Field>
            ))}
            {on('timetracking') && (
              <Field label="Time tracking" mode={em('timetracking')}>
                <TimeTracking issue={issue} onChanged={() => { load(); onChanged?.(); }} />
              </Field>
            )}
          </div>
          <div className="dates muted small">
            <div>Created {timeAgo(f.created)}</div>
            <div>Updated {timeAgo(f.updated)}</div>
            {f.resolutiondate && <div>Resolved {formatDate(f.resolutiondate)}</div>}
          </div>
          </fieldset>
        </div>
      </div>
      {moving && <TransitionDialog issue={issue} transition={moving} onClose={() => setMoving(null)} onDone={async () => { setMoving(null); setCommentsRev((n) => n + 1); await load(); onChanged?.(); }} />}
    </div>
  );
}

function Field({ label, children, mode = 'editable' }) {
  if (mode === 'hidden') return null;
  return (
    <div className="field"><div className="field-label">{label}{mode === 'readonly' && <Lock size={11} className="muted" aria-label="Read-only" />}</div>
      <div className="field-value">{mode === 'readonly' ? <fieldset disabled className="ro-field" title="Read-only: set by the workflow">{children}</fieldset> : children}</div></div>
  );
}

function ChildList({ title, items, onAdd }) {
  const done = items.filter((i) => catKey(i.fields.status) === 'done').length;
  return (
    <section>
      <div className="section-head">
        <h3>{title}</h3>
        {onAdd && <button className="btn btn-subtle" onClick={onAdd} title="Add">＋</button>}
      </div>
      {items.length > 0 && (
        <>
          <div className="progress"><div className="progress-track"><div className="progress-fill" style={{ width: `${(done / items.length) * 100}%` }} /></div><span className="small muted">{Math.round((done / items.length) * 100)}% done</span></div>
          <div className="child-list">
            {items.map((c) => (
              <Link key={c.key} to={`/browse/${c.key}`} className="child-row">
                <IssueTypeIcon type={c.fields.issuetype.name} />
                <span className={`issue-key ${catKey(c.fields.status) === 'done' ? 'done' : ''}`}>{c.key}</span>
                <span className="grow">{c.fields.summary}</span>
                <PriorityIcon priority={c.fields.priority.name} />
                <Avatar user={c.fields.assignee} size={20} />
                <StatusLozenge status={c.fields.status} />
              </Link>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function InlineText({ value, onSave, className = '', placeholder = '', type = 'text', renderView }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { setEditing(false); if (v !== value) onSave(type === 'text' ? v.trim() : v); };
  if (!editing) {
    return (
      <div className={`inline-view ${className}`} tabIndex={0} onClick={() => setEditing(true)} onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}>
        {(renderView ? renderView(value) : value) || <span className="muted">{placeholder}</span>}
      </div>
    );
  }
  return (
    <input className={`inline-edit ${className}`} autoFocus type={type} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setV(value); setEditing(false); } }} />
  );
}

function LabelsField({ labels, project, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(labels);
  if (!editing) {
    return (
      <div className="inline-view" tabIndex={0} onClick={() => { setDraft(labels); setEditing(true); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { setDraft(labels); setEditing(true); } }}>
        {labels.length ? labels.map((l) => (
          <Link key={l} className="label-chip" to={`/issues?jql=${encodeURIComponent(`labels = "${l}"`)}`} onClick={(e) => e.stopPropagation()}>{l}</Link>
        )) : <span className="muted">None</span>}
      </div>
    );
  }
  const done = (final) => {
    setEditing(false);
    if (final.join(' ') !== labels.join(' ')) onSave(final);
  };
  return <LabelsInput autoFocus project={project} value={draft} onChange={setDraft} onDone={done} />;
}

function InlineTextarea({ value, onSave, placeholder, readOnly }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  if (!editing || readOnly) {
    return (
      <div className={`inline-view description${readOnly ? ' read-only' : ''}`} tabIndex={0} onClick={() => !readOnly && setEditing(true)} title={readOnly ? 'Read-only: set by the workflow' : undefined}>
        {value ? <RichText text={value} /> : <span className="muted">{placeholder}</span>}
      </div>
    );
  }
  return (
    <div>
      <textarea autoFocus rows={8} value={v} onChange={(e) => setV(e.target.value)} />
      <div className="btn-row">
        <button className="btn btn-primary" onClick={() => { onSave(v); setEditing(false); }}>Save</button>
        <button className="btn btn-subtle" onClick={() => { setV(value); setEditing(false); }}>Cancel</button>
      </div>
    </div>
  );
}

/** Tiny formatter: issue keys become links, `code`, **bold**, and "- " bullets. */
export function RichText({ text }) {
  const renderInline = (line, li) => line.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+|\*\*[^*]+\*\*|`[^`]+`|\b[A-Z][A-Z0-9]+-\d+\b)/g).map((part, i) => {
    const md = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
    if (md) return <a key={i} href={md[2]} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{md[1]}</a>;
    if (/^https?:\/\//.test(part)) return <a key={i} href={part} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{part}</a>;
    if (/^\*\*.+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (/^`.+`$/.test(part)) return <code key={i}>{part.slice(1, -1)}</code>;
    if (/^[A-Z][A-Z0-9]+-\d+$/.test(part)) return <Link key={i} to={`/browse/${part}`} onClick={(e) => e.stopPropagation()}>{part}</Link>;
    return <span key={`${li}-${i}`}>{part}</span>;
  });
  const blocks = [];
  let list = null;
  text.split('\n').forEach((line, i) => {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      list = null;
      blocks.push(<p key={i} className="rich-heading">{renderInline(h[2], i)}</p>);
    } else if (/^\s*([-*]|\d+\.) /.test(line)) {
      if (!list) { list = []; blocks.push(<ul key={`u${i}`}>{list}</ul>); }
      list.push(<li key={i}>{renderInline(line.replace(/^\s*([-*]|\d+\.) /, ''), i)}</li>);
    } else {
      list = null;
      blocks.push(line.trim() ? <p key={i}>{renderInline(line, i)}</p> : <br key={i} />);
    }
  });
  return <div className="rich">{blocks}</div>;
}

function Comments({ issueKey, onChange, canAdd = true }) {
  const { user, toast } = useApp();
  const [comments, setComments] = useState(null);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [editing, setEditing] = useState(null);
  const picker = useRef(null);
  const load = useCallback(() => api.comments(issueKey).then((r) => setComments(r.comments)), [issueKey]);
  useEffect(() => { load(); }, [load]);

  const addFiles = (list) => { if (list.length) setFiles((f) => [...f, ...list]); };
  const add = async () => {
    if ((!draft.trim() && !files.length) || busy) return;
    setBusy(true);
    try {
      const uploaded = files.length ? await api.uploadAttachments(issueKey, files) : [];
      await api.addComment(issueKey, draft, uploaded.map((a) => a.id));
      setDraft(''); setFiles([]); load(); onChange();
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  if (!comments) return <Spinner />;
  const open = draft || files.length;
  return (
    <div className="comments">
      {!canAdd && <p className="muted small">You don't have permission to comment in this project.</p>}
      {canAdd && <div className={`comment-new${over ? ' drag-over' : ''}`}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); setOver(false); addFiles(filesFromEvent(e)); } }}>
        <Avatar user={user} size={32} />
        <div className="grow">
          <div className="composer">
            <textarea rows={open ? 4 : 1} placeholder="Add a comment… (paste or drop files to attach)" value={draft} aria-label="Add a comment"
              onChange={(e) => setDraft(e.target.value)}
              onPaste={(e) => { const list = filesFromEvent(e); if (list.length) { e.preventDefault(); addFiles(list); } }}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add(); }} />
            <button type="button" className="icon-btn composer-attach" title="Attach files" aria-label="Attach files to this comment" onClick={() => picker.current.click()}><Paperclip size={17} /></button>
            <input ref={picker} type="file" multiple hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
          </div>
          <PendingFiles files={files} onRemove={(i) => setFiles(files.filter((_, k) => k !== i))} />
          {open ? (
            <div className="btn-row">
              <button className="btn btn-primary" onClick={add} disabled={busy}>{busy ? (files.length ? 'Uploading…' : 'Saving…') : 'Save'}</button>
              <button className="btn btn-subtle" onClick={() => { setDraft(''); setFiles([]); }} disabled={busy}>Cancel</button>
              <span className="muted small">Ctrl+Enter to save</span>
            </div>
          ) : null}
          {over && <div className="drop-hint-inline">Drop to attach to your comment</div>}
        </div>
      </div>}
      {[...comments].reverse().map((c) => (
        <div key={c.id} className="comment">
          <Avatar user={c.author} size={32} />
          <div className="grow">
            <div><strong>{c.author?.displayName ?? 'Former user'}</strong> <span className="muted small" title={c.created}>{timeAgo(c.created)}{c.updated !== c.created && ' (edited)'}</span></div>
            {editing?.id === c.id ? (
              <>
                <textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                <div className="btn-row">
                  <button className="btn btn-primary" onClick={async () => { try { await api.editComment(issueKey, c.id, editing.body); setEditing(null); load(); } catch (e) { toast(e.message, 'error'); } }}>Save</button>
                  <button className="btn btn-subtle" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </>
            ) : c.body ? <RichText text={c.body} /> : null}
            <CommentAttachments items={c.attachments} />
            {(c.author?.accountId === user.accountId || user.role === 'admin') && editing?.id !== c.id && (
              <div className="comment-actions">
                <button className="link-btn" onClick={() => setEditing({ id: c.id, body: c.body })}>Edit</button>
                <button className="link-btn" onClick={async () => { if (confirm(c.attachments?.length ? 'Delete this comment? Its files stay in the issue\'s attachments.' : 'Delete this comment?')) { await api.deleteComment(issueKey, c.id); load(); } }}>Delete</button>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function History({ issueKey, updated }) {
  const [items, setItems] = useState(null);
  useEffect(() => { api.changelog(issueKey).then((r) => setItems(r.values)); }, [issueKey, updated]);
  if (!items) return <Spinner />;
  if (!items.length) return <p className="muted">No changes yet.</p>;
  return (
    <div className="history">
      {items.map((h) => h.items.map((it, i) => (
        <div key={`${h.id}-${i}`} className="history-row">
          <Avatar user={h.author} size={24} />
          <div>
            {it.field === 'import' ? (
              <><strong>{h.author?.displayName ?? 'Someone'}</strong> {it.toString.replace(/^Imported/, 'imported this issue')} <span className="muted small">{timeAgo(h.created)}</span></>
            ) : (<>
            <strong>{h.author?.displayName ?? 'Someone'}</strong> changed the <strong>{it.field}</strong> <span className="muted small">{timeAgo(h.created)}</span>
            <div className="history-change">
              <span className="from">{it.fromString || 'None'}</span> → <span className="to">{it.toString || 'None'}</span>
            </div></>)}
          </div>
        </div>
      )))}
    </div>
  );
}

/** Links other tools added through the API (e.g. the SparkyTC test case that found a bug, or a co-bord board). */
function WebLinks({ issueKey }) {
  const { toast } = useApp();
  const [links, setLinks] = useState([]);
  const load = useCallback(() => api.remoteLinks(issueKey).then(setLinks).catch(() => setLinks([])), [issueKey]);
  useEffect(() => { load(); }, [load]);
  if (!links.length) return null;
  const remove = async (l) => {
    try { await api.deleteRemoteLink(issueKey, l.id); load(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <section className="web-links">
      <h4>Web links</h4>
      <ul>
        {links.map((l) => {
          let host = '';
          try { host = new URL(l.object.url).host; } catch { /* keep empty */ }
          return (
            <li key={l.id}>
              <span className="web-link-icon" aria-hidden>↗</span>
              <a href={l.object.url} target="_blank" rel="noreferrer noopener">{l.object.title}</a>
              <span className="muted">{host}</span>
              <button className="btn-icon subtle" title="Remove link" aria-label={`Remove link ${l.object.title}`} onClick={() => remove(l)}>×</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const RELATION = { mention: 'mentions it', created: 'it was created from', link: 'linked' };
/** Docs pages about this issue: they mention it, it was created from them, or someone linked them. */
function DocPages({ issueKey }) {
  const { toast } = useApp();
  const [pages, setPages] = useState([]);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const load = useCallback(() => docsApi.issuePages(issueKey).then(setPages).catch(() => setPages([])), [issueKey]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!adding) return undefined;
    const t = setTimeout(() => docsApi.search({ q, limit: 8, order: q ? undefined : 'updated' }).then((r) => setFound(r.results)).catch(() => setFound([])), 150);
    return () => clearTimeout(t);
  }, [q, adding]);
  const link = async (p) => {
    try { await docsApi.linkIssue(p.id, issueKey); setAdding(false); setQ(''); load(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <section className="web-links doc-pages-on-issue">
      <h4>Docs pages <button type="button" className="link-btn" onClick={() => setAdding((a) => !a)}>{adding ? 'Cancel' : 'Link a page'}</button></h4>
      {adding && (
        <div className="page-link-search">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Docs pages" aria-label="Search Docs pages" />
          <ul>
            {found.filter((p) => !pages.some((x) => x.id === p.id)).map((p) => (
              <li key={p.id}><button type="button" className="menu-item" onClick={() => link(p)}><span aria-hidden="true">{p.emoji || <FileText size={14} />}</span> {p.title} <span className="muted small">{p.spaceName}</span></button></li>
            ))}
          </ul>
        </div>
      )}
      {pages.length ? (
        <ul>
          {pages.map((p) => (
            <li key={p.id}>
              <span className="web-link-icon" aria-hidden>{p.emoji || <FileText size={14} />}</span>
              <Link to={p.url}>{p.title}</Link>
              <span className="muted">{p.spaceName} · {p.relation.map((r) => RELATION[r]).join(', ')}</span>
              {p.relation.some((r) => r !== 'mention') && (
                <button className="btn-icon subtle" title="Unlink page" aria-label={`Unlink ${p.title}`} onClick={() => docsApi.unlinkIssue(p.id, issueKey).then(load)}>×</button>
              )}
            </li>
          ))}
        </ul>
      ) : !adding && <p className="muted small" style={{ margin: 0 }}>No pages yet. Mention {issueKey} on a page, or link one.</p>}
    </section>
  );
}
