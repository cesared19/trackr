import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import Attachments from './Attachments.jsx';
import LabelsInput, { forgetLabels } from './LabelsInput.jsx';
import {
  Avatar, Dropdown, ErrorBanner, IssueTypeIcon, ISSUE_TYPES, PriorityIcon, PRIORITIES, Spinner,
  StatusLozenge, UserSelect, formatDate, timeAgo, catKey } from './ui.jsx';

/** Full issue view; used both on /browse/KEY and inside the board/backlog modal. */
export default function IssueDetail({ issueKey, onClose, onChanged }) {
  const { user, statuses, toast, openCreate, version } = useApp();
  const nav = useNavigate();
  const [issue, setIssue] = useState(null);
  const [error, setError] = useState(null);
  const [epics, setEpics] = useState([]);
  const [sprints, setSprints] = useState([]);
  const [tab, setTab] = useState('comments');

  const load = useCallback(async () => {
    try {
      const i = await api.issue(issueKey);
      setIssue(i);
      setError(null);
      const pk = i.fields.project.key;
      api.epics(pk).then((r) => setEpics(r.values)).catch(() => {});
      api.sprints(pk).then((r) => setSprints(r.values)).catch(() => {});
    } catch (e) { setError(e); }
  }, [issueKey]);
  useEffect(() => { load(); }, [load, version]);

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
          <button className="btn btn-subtle" onClick={async () => { await (watching ? api.unwatch(issue.key) : api.watch(issue.key)); load(); }}
            title={watching ? 'Stop watching' : 'Start watching'}>👁 {f.watchers.length}</button>
          <button className="btn btn-subtle" onClick={() => { navigator.clipboard?.writeText(`${location.origin}/browse/${issue.key}`); toast('Link copied'); }}>🔗</button>
          <Dropdown align="right" trigger={({ toggle }) => <button className="btn btn-subtle" onClick={toggle} aria-label="More actions">•••</button>}>
            {f.issuetype.name !== 'Subtask' && f.issuetype.name !== 'Epic' && (
              <button data-close className="menu-item" onClick={() => openCreate({ project: f.project.key, issuetype: 'Subtask', parent: issue.key })}>Create sub-task</button>
            )}
            <button data-close className="menu-item danger" onClick={del}>Delete</button>
          </Dropdown>
          {onClose && <button className="btn btn-subtle" onClick={onClose} aria-label="Close">✕</button>}
        </div>
      </div>

      <div className="issue-columns">
        <div className="issue-main">
          <InlineText className="issue-summary" value={f.summary} onSave={(v) => save({ summary: v })} />
          <section>
            <h3>Description</h3>
            <InlineTextarea value={f.description} placeholder="Add a description…" onSave={(v) => save({ description: v })} />
          </section>

          <Attachments issueKey={issue.key} onChange={() => { load(); onChanged?.(); }} />
          <WebLinks issueKey={issue.key} />

          {f.issuetype.name === 'Epic' && (
            <ChildList title="Child issues" items={f.children ?? []}
              onAdd={() => openCreate({ project: f.project.key, issuetype: 'Story', parent: issue.key })} />
          )}
          {!['Epic', 'Subtask'].includes(f.issuetype.name) && (
            <ChildList title="Sub-tasks" items={f.subtasks}
              onAdd={() => openCreate({ project: f.project.key, issuetype: 'Subtask', parent: issue.key })} />
          )}

          <section className="activity">
            <h3>Activity</h3>
            <div className="tabs">
              <button className={tab === 'comments' ? 'active' : ''} onClick={() => setTab('comments')}>Comments</button>
              <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>History</button>
            </div>
            {tab === 'comments' ? <Comments issueKey={issue.key} onChange={load} /> : <History issueKey={issue.key} updated={f.updated} />}
          </section>
        </div>

        <div className="issue-side">
          <Dropdown trigger={({ toggle }) => (
            <button className={`status-btn status-${catKey(f.status)}`} onClick={toggle}>{f.status.name} ▾</button>
          )}>
            {statuses.filter((s) => s.id !== f.status.id).map((s) => (
              <button key={s.id} data-close className="menu-item" onClick={() => transition(s.id)}>
                <span className="muted">→</span> <StatusLozenge status={s} />
              </button>
            ))}
          </Dropdown>
          {f.resolution && <span className="resolved">✓ {f.resolution.name}</span>}

          <div className="details">
            <h4>Details</h4>
            <Field label="Assignee">
              <div className="field-inline"><Avatar user={f.assignee} />
                <UserSelect value={f.assignee?.accountId} current={f.assignee} onChange={(v) => save({ assignee: v })} />
              </div>
              {f.assignee?.accountId !== user.accountId && <button className="link-btn" onClick={() => save({ assignee: user.accountId })}>Assign to me</button>}
            </Field>
            <Field label="Reporter">
              <div className="field-inline"><Avatar user={f.reporter} />
                <UserSelect value={f.reporter?.accountId} current={f.reporter} onChange={(v) => save({ reporter: v })} allowEmpty={false} />
              </div>
            </Field>
            <Field label="Type">
              <div className="field-inline"><IssueTypeIcon type={f.issuetype.name} />
                <select value={f.issuetype.name} onChange={(e) => save({ issuetype: e.target.value })}>
                  {ISSUE_TYPES.filter((t) => (t === 'Subtask') === (f.issuetype.name === 'Subtask')).map((t) => <option key={t}>{t}</option>)}
                </select>
              </div>
            </Field>
            <Field label="Priority">
              <div className="field-inline"><PriorityIcon priority={f.priority.name} />
                <select value={f.priority.name} onChange={(e) => save({ priority: e.target.value })}>
                  {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
                </select>
              </div>
            </Field>
            {f.issuetype.name !== 'Epic' && f.issuetype.name !== 'Subtask' && (
              <Field label="Parent">
                <select value={f.parent?.key ?? ''} onChange={(e) => save({ parent: e.target.value || null })}>
                  <option value="">None</option>
                  {epics.map((e) => <option key={e.key} value={e.key}>{e.key} {e.fields.summary}</option>)}
                </select>
              </Field>
            )}
            {f.issuetype.name !== 'Epic' && (
              <Field label="Sprint">
                {f.issuetype.name === 'Subtask' ? <span>{f.sprint?.name ?? 'None'}</span> : (
                  <select value={f.sprint?.id ?? ''} onChange={(e) => save({ sprint: e.target.value || null })}>
                    <option value="">None (backlog)</option>
                    {f.sprint?.state === 'closed' && <option value={f.sprint.id} disabled>{f.sprint.name} (closed)</option>}
                    {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (active)' : ''}</option>)}
                  </select>
                )}
              </Field>
            )}
            <Field label="Story points">
              <InlineText value={f.storyPoints == null ? '' : String(f.storyPoints)} placeholder="None" type="number"
                onSave={(v) => save({ storyPoints: v === '' ? null : Number(v) })} />
            </Field>
            <Field label="Labels">
              <LabelsField labels={f.labels} project={f.project.key}
                onSave={async (labels) => { await save({ labels }); forgetLabels(); }} />
            </Field>
            <Field label="Due date">
              <input type="date" value={f.duedate ?? ''} onChange={(e) => save({ duedate: e.target.value || null })} />
            </Field>
          </div>
          <div className="dates muted small">
            <div>Created {timeAgo(f.created)}</div>
            <div>Updated {timeAgo(f.updated)}</div>
            {f.resolutiondate && <div>Resolved {formatDate(f.resolutiondate)}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return <div className="field"><div className="field-label">{label}</div><div className="field-value">{children}</div></div>;
}

function ChildList({ title, items, onAdd }) {
  const done = items.filter((i) => catKey(i.fields.status) === 'done').length;
  return (
    <section>
      <div className="section-head">
        <h3>{title}</h3>
        <button className="btn btn-subtle" onClick={onAdd} title="Add">＋</button>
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

function InlineTextarea({ value, onSave, placeholder }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  if (!editing) {
    return (
      <div className="inline-view description" tabIndex={0} onClick={() => setEditing(true)}>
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

function Comments({ issueKey, onChange }) {
  const { user, toast } = useApp();
  const [comments, setComments] = useState(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(null);
  const load = useCallback(() => api.comments(issueKey).then((r) => setComments(r.comments)), [issueKey]);
  useEffect(() => { load(); }, [load]);

  const add = async () => {
    if (!draft.trim()) return;
    try { await api.addComment(issueKey, draft); setDraft(''); load(); onChange(); } catch (e) { toast(e.message, 'error'); }
  };
  if (!comments) return <Spinner />;
  return (
    <div className="comments">
      <div className="comment-new">
        <Avatar user={user} size={32} />
        <div className="grow">
          <textarea rows={draft ? 4 : 1} placeholder="Add a comment…" value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add(); }} />
          {draft && <div className="btn-row"><button className="btn btn-primary" onClick={add}>Save</button><button className="btn btn-subtle" onClick={() => setDraft('')}>Cancel</button><span className="muted small">Ctrl+Enter to save</span></div>}
        </div>
      </div>
      {[...comments].reverse().map((c) => (
        <div key={c.id} className="comment">
          <Avatar user={c.author} size={32} />
          <div className="grow">
            <div><strong>{c.author?.displayName ?? 'Former user'}</strong> <span className="muted small" title={c.created}>{timeAgo(c.created)}{c.updated !== c.created && ' (edited)'}</span></div>
            {editing?.id === c.id ? (
              <>
                <textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                <div className="btn-row">
                  <button className="btn btn-primary" onClick={async () => { await api.editComment(issueKey, c.id, editing.body); setEditing(null); load(); }}>Save</button>
                  <button className="btn btn-subtle" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </>
            ) : <RichText text={c.body} />}
            {(c.author?.accountId === user.accountId || user.role === 'admin') && editing?.id !== c.id && (
              <div className="comment-actions">
                <button className="link-btn" onClick={() => setEditing({ id: c.id, body: c.body })}>Edit</button>
                <button className="link-btn" onClick={async () => { if (confirm('Delete this comment?')) { await api.deleteComment(issueKey, c.id); load(); } }}>Delete</button>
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
