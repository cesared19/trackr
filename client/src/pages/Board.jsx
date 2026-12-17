import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Check, Clock, Flag } from 'lucide-react';
import { useApp } from '../App.jsx';
import IssueModal, { useSelectIssue } from '../components/IssueModal.jsx';
import { Avatar, EpicLozenge, ErrorBanner, IssueTypeIcon, Modal, PriorityIcon, Spinner, catKey } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import TransitionDialog from '../components/TransitionDialog.jsx';
import { tr } from '../i18n.js';

export default function Board() {
  const { projectKey } = useParams();
  const { user, users, projects, toast, version } = useApp();
  // people who may only view the project can open cards but not drag them
  const perms = projects.find((p) => p.key === projectKey)?.myPermissions;
  // dragging moves cards between columns (transitions) and ranks them; completing sprints is its own permission
  const canWork = (perms?.transitionIssues ?? perms?.work) !== false || (perms?.scheduleIssues ?? perms?.work) !== false;
  const canSprint = (perms?.manageSprints ?? perms?.work) !== false;
  const project = projects.find((p) => p.key === projectKey);
  const select = useSelectIssue();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [recent, setRecent] = useState(false);
  const [people, setPeople] = useState(new Set());
  const [groupBy, setGroupBy] = useState(() => localStorage.getItem('trackr.groupBy') || 'none');
  const [dragKey, setDragKey] = useState(null);
  const [completing, setCompleting] = useState(false);

  const [workflow, setWorkflow] = useState(null);
  const load = useCallback(() => api.boardIssues(projectKey).then((d) => { setData(d); setError(null); }).catch(setError), [projectKey]);
  // the columns and the moves between them come from the project's workflow
  useEffect(() => { api.workflow(projectKey).then(setWorkflow).catch(setError); }, [projectKey, version]);
  const statuses = workflow?.statuses ?? [];
  /** The moves open to an issue of a type in `fromId`, by its type's workflow: Map(target status id → needs a form). */
  const moves = useCallback((fromId, type) => {
    const wf = workflow?.byType?.[type] ?? { transitions: workflow?.transitions ?? [] };
    const m = new Map();
    for (const t of wf.transitions) if ((t.from == null || t.from === fromId) && t.to !== fromId && !(m.has(t.to) && t.from == null)) m.set(t.to, !!t.form);
    return m;
  }, [workflow]);
  const targets = useCallback((fromId, type) => new Set(moves(fromId, type).keys()), [moves]);
  const dragged = dragKey && data?.issues.find((i) => i.key === dragKey);
  const dragFrom = dragged?.fields.status.id;
  const allowed = dragged ? targets(dragFrom, dragged.fields.issuetype.name) : null;
  const [moving, setMoving] = useState(null); // { issue, transition } waiting for its form
  const canDropIn = (statusId) => !allowed || statusId === dragFrom || allowed.has(statusId);
  useEffect(() => { load(); }, [load, version]);
  useEffect(() => localStorage.setItem('trackr.groupBy', groupBy), [groupBy]);

  const issues = useMemo(() => {
    if (!data) return [];
    const t = q.trim().toLowerCase();
    return data.issues.filter((i) =>
      (!t || i.key.toLowerCase().includes(t) || i.fields.summary.toLowerCase().includes(t)) &&
      (!onlyMine || i.fields.assignee?.accountId === user.accountId) &&
      (!recent || Date.now() - Date.parse(i.fields.updated) < 86400e3) &&
      (!people.size || people.has(i.fields.assignee?.accountId ?? 'none')));
  }, [data, q, onlyMine, recent, people, user]);

  const boardPeople = useMemo(() => {
    const ids = new Set(data?.issues.map((i) => i.fields.assignee?.accountId).filter(Boolean));
    return users.filter((u) => ids.has(u.accountId));
  }, [data, users]);

  const lanes = useMemo(() => {
    if (groupBy === 'assignee') {
      const m = new Map();
      issues.forEach((i) => { const k = i.fields.assignee?.accountId ?? ''; if (!m.has(k)) m.set(k, { id: k, title: i.fields.assignee?.displayName ?? 'Unassigned', user: i.fields.assignee, issues: [] }); m.get(k).issues.push(i); });
      return [...m.values()].sort((a, b) => (a.id === '' ? 1 : b.id === '' ? -1 : a.title.localeCompare(b.title)));
    }
    if (groupBy === 'epic') {
      const m = new Map();
      issues.forEach((i) => { const k = i.fields.parent?.key ?? ''; if (!m.has(k)) m.set(k, { id: k, title: i.fields.parent ? `${i.fields.parent.key} ${i.fields.parent.fields.summary}` : tr("Issues without epic"), issues: [] }); m.get(k).issues.push(i); });
      return [...m.values()].sort((a, b) => (a.id === '' ? 1 : b.id === '' ? -1 : a.id.localeCompare(b.id, undefined, { numeric: true })));
    }
    return [{ id: 'all', title: null, issues }];
  }, [issues, groupBy]);

  const drop = async (statusId, beforeKey) => {
    const key = dragKey;
    setDragKey(null);
    if (!key) return;
    const issue = data.issues.find((i) => i.key === key);
    if (!issue) return;
    const type = issue.fields.issuetype.name;
    if (issue.fields.status.id !== statusId && !targets(issue.fields.status.id, type).has(statusId)) return;
    if (issue.fields.status.id !== statusId && moves(issue.fields.status.id, type).get(statusId)) {
      // this move asks for fields or a comment: open its form; the card moves once it's sent
      const t = (await api.transitions(key)).transitions.find((x) => x.id === statusId);
      if (!t) { toast(tr("You can't make that move on this issue."), 'error'); return; }
      setMoving({ issue, transition: t });
      return;
    }
    const status = statuses.find((s) => s.id === statusId);
    // optimistic update
    setData((d) => ({ ...d, issues: d.issues.map((i) => (i.key === key ? { ...i, fields: { ...i.fields, status } } : i)) }));
    try {
      if (issue.fields.status.id !== statusId) await api.transition(key, statusId);
      if (beforeKey && beforeKey !== key) await api.rank([key], { before: beforeKey });
    } catch (e) { toast(e.message, 'error'); }
    load();
  };

  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!data || !project || !workflow) return <div className="page"><Spinner /></div>;
  const sprint = data.sprint;
  const daysLeft = sprint?.endDate ? Math.ceil((Date.parse(sprint.endDate) - Date.now()) / 864e5) : null;

  return (
    <div className="page page-wide">
      <div className="crumbs muted small"><Link to="/projects">{tr("Projects")}</Link> / <Link to={`/projects/${projectKey}`}>{project.name}</Link></div>
      <div className="page-head">
        <h1>{project.projectTypeKey === 'scrum' ? (sprint ? sprint.name : tr("Active sprint")) : tr("{0} board", [projectKey])}</h1>
        <div className="head-actions">
          {sprint && <span className="muted small days-left"><Clock size={14} aria-hidden="true" /> {daysLeft >= 0 ? tr("{0} day{1} remaining", [daysLeft, daysLeft === 1 ? '' : 's']) : tr("{0} days overdue", [-daysLeft])}</span>}
          {canSprint && sprint && <button className="btn" onClick={() => setCompleting(true)}>{tr("Complete sprint")}</button>}
        </div>
      </div>
      {sprint?.goal && <p className="sprint-goal"><strong>{tr("Sprint goal:")}</strong> {sprint.goal}</p>}

      {project.projectTypeKey === 'scrum' && !sprint ? (
        <div className="empty-state">
          <h2>{tr("Get started in the backlog")}</h2>
          <p className="muted">{tr("Plan and start a sprint to see issues here.")}</p>
          <Link className="btn btn-primary" to={`/projects/${projectKey}/backlog`}>{tr("Go to backlog")}</Link>
        </div>
      ) : (
        <>
          <div className="toolbar">
            <input className="search-input" placeholder={tr("Search this board")} value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="avatar-filter">
              {boardPeople.map((u) => (
                <button key={u.accountId} className={`avatar-toggle ${people.has(u.accountId) ? 'on' : ''}`}
                  onClick={() => setPeople((s) => { const n = new Set(s); n.has(u.accountId) ? n.delete(u.accountId) : n.add(u.accountId); return n; })}>
                  <Avatar user={u} size={30} />
                </button>
              ))}
              <button className={`avatar-toggle ${people.has('none') ? 'on' : ''}`} onClick={() => setPeople((s) => { const n = new Set(s); n.has('none') ? n.delete('none') : n.add('none'); return n; })}>
                <Avatar user={null} size={30} />
              </button>
            </div>
            <button className={`chip ${onlyMine ? 'on' : ''}`} onClick={() => setOnlyMine(!onlyMine)}>{tr("Only my issues")}</button>
            <button className={`chip ${recent ? 'on' : ''}`} onClick={() => setRecent(!recent)}>{tr("Recently updated")}</button>
            <span className="spacer" />
            <label className="small">{tr("Group by")}{' '}
              <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                <option value="none">{tr("None")}</option><option value="assignee">{tr("Assignee")}</option><option value="epic">{tr("Epic")}</option>
              </Select>
            </label>
          </div>

          <div className="board" style={{ '--cols': statuses.length }}>
            <div className="board-columns-head">
              {statuses.map((s) => {
                const n = issues.filter((i) => i.fields.status.id === s.id).length;
                return <div key={s.id} className="board-col-head">{tr(s.name)} <span className="muted">{n}</span>{catKey(s) === 'done' && <Check size={14} aria-label={tr("Done column")} />}</div>;
              })}
            </div>
            {lanes.map((lane) => (
              <div key={lane.id} className="swimlane">
                {lane.title && <div className="swimlane-head">{lane.user !== undefined && <Avatar user={lane.user} size={20} />} {lane.title} <span className="muted small">({lane.issues.length} {tr("issue")}{lane.issues.length === 1 ? '' : 's'})</span></div>}
                <div className="board-columns">
                  {statuses.map((s) => (
                    <div key={s.id} className={`board-col ${dragKey ? (canDropIn(s.id) ? 'droppable' : 'no-drop') : ''}`} data-status={s.name}
                      title={dragKey && !canDropIn(s.id) ? tr("The workflow has no move from {0} to {1}", [statuses.find((x) => x.id === dragFrom)?.name, s.name]) : undefined}
                      onDragOver={(e) => { if (canDropIn(s.id)) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); drop(s.id); }}>
                      {lane.issues.filter((i) => i.fields.status.id === s.id).map((i) => (
                        <Card key={i.key} issue={i} onOpen={() => select(i.key)} dragging={dragKey === i.key} canDrag={canWork}
                          onDragStart={() => setDragKey(i.key)} onDragEnd={() => setDragKey(null)}
                          onDropBefore={() => drop(s.id, i.key)} />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {completing && sprint && <CompleteSprintModal projectKey={projectKey} sprint={sprint} issues={data.issues} onClose={() => setCompleting(false)}
        onDone={() => { setCompleting(false); toast(tr("{0} completed.", [sprint.name]), 'success'); load(); }} />}
      <IssueModal onChanged={load} />
      {moving && <TransitionDialog issue={moving.issue} transition={moving.transition} onClose={() => setMoving(null)} onDone={() => { setMoving(null); load(); }} />}
    </div>
  );
}

function Card({ issue, onOpen, onDragStart, onDragEnd, onDropBefore, dragging, canDrag = true }) {
  const f = issue.fields;
  const done = catKey(f.status) === 'done';
  return (
    <div className={`card ${dragging ? 'dragging' : ''}${f.flagged ? ' flagged' : ''}${canDrag ? '' : ' no-drag'}`} draggable={canDrag}
      onDragStart={(e) => { if (!canDrag) { e.preventDefault(); return; } e.dataTransfer.effectAllowed = 'move'; onDragStart(); }} onDragEnd={onDragEnd}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); onDropBefore(); }}
      onClick={onOpen} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <div className="card-summary">{f.summary}</div>
      {(f.parent || f.labels.length > 0 || f.severity || f.fixVersions?.length > 0) && (
        <div className="card-tags">
          {f.severity && <span className="label-chip card-sev" title={tr("Severity")}>{f.severity}</span>}
          {f.parent && <EpicLozenge epic={f.parent} />}
          {f.fixVersions?.slice(0, 1).map((v) => <span key={v.id} className="label-chip" title={tr("Fix version")}>{v.name}</span>)}
          {f.labels.slice(0, 2).map((l) => <span key={l} className="label-chip">{l}</span>)}
        </div>
      )}
      <div className="card-foot">
        <IssueTypeIcon type={f.issuetype.name} />
        <span className={`issue-key ${done ? 'done' : ''}`}>{issue.key}</span>
        {f.flagged && <Flag size={14} className="card-flag" aria-label={tr("Flagged")} />}
        <span className="spacer" />
        {f.storyPoints != null && <span className="points">{f.storyPoints}</span>}
        <PriorityIcon priority={f.priority.name} />
        <Avatar user={f.assignee} size={24} />
      </div>
    </div>
  );
}

export function CompleteSprintModal({ projectKey, sprint, issues, onClose, onDone }) {
  const [targets, setTargets] = useState([]);
  const [moveTo, setMoveTo] = useState('');
  const [error, setError] = useState(null);
  useEffect(() => { api.sprints(projectKey, 'future').then((r) => setTargets(r.values)); }, [projectKey]);
  const done = issues.filter((i) => catKey(i.fields.status) === 'done').length;
  const open = issues.length - done;
  const submit = async () => {
    try { await api.updateSprint(sprint.id, { state: 'closed', moveIncompleteTo: moveTo || undefined }); onDone(); } catch (e) { setError(e); }
  };
  return (
    <Modal title={tr("Complete {0}", [sprint.name])} onClose={onClose} width={480} footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" onClick={submit}>{tr("Complete sprint")}</button></>}>
      <ErrorBanner error={error} />
      <p>{tr("This sprint contains:")}</p>
      <ul>
        <li><strong>{done}</strong> {tr("completed issue")}{done === 1 ? '' : 's'}</li>
        <li><strong>{open}</strong> {tr("open issue")}{open === 1 ? '' : 's'}</li>
      </ul>
      {open > 0 && (
        <label className="form">{tr("Move open issues to")}
          <Select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">{tr("Backlog")}</option>
            {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </label>
      )}
    </Modal>
  );
}
