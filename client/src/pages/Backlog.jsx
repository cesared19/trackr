import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Flag, MoreHorizontal, X } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import IssueModal, { useSelectIssue } from '../components/IssueModal.jsx';
import {
  Avatar, Dropdown, EpicLozenge, ErrorBanner, IssueTypeIcon, Modal, PriorityIcon, Spinner, StatusLozenge, formatDate, catKey } from '../components/ui.jsx';
import { CompleteSprintModal } from './Board.jsx';
import Select from '../components/Select.jsx';
import DatePicker from '../components/DatePicker.jsx';
import { tr } from '../i18n.js';

export default function Backlog() {
  const { projectKey } = useParams();
  const { projects, toast, version } = useApp();
  // people who may only view the project see the backlog without drag, sprint actions or inline create
  const perms = projects.find((p) => p.key === projectKey)?.myPermissions;
  const canWork = (perms?.scheduleIssues ?? perms?.work) !== false;
  const canSprint = (perms?.manageSprints ?? perms?.work) !== false;
  const canCreate = (perms?.createIssues ?? perms?.work) !== false;
  const project = projects.find((p) => p.key === projectKey);
  const select = useSelectIssue();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [epicFilter, setEpicFilter] = useState(null);
  const [showEpics, setShowEpics] = useState(true);
  const [drag, setDrag] = useState(null);
  const [starting, setStarting] = useState(null);
  const [editing, setEditing] = useState(null);
  const [completing, setCompleting] = useState(null);
  const [collapsed, setCollapsed] = useState(new Set());

  const load = useCallback(() => api.backlog(projectKey).then((d) => { setData(d); setError(null); }).catch(setError), [projectKey]);
  useEffect(() => { load(); }, [load, version]);

  const filter = useCallback((list) => {
    const t = q.trim().toLowerCase();
    return list.filter((i) => (!t || i.key.toLowerCase().includes(t) || i.fields.summary.toLowerCase().includes(t))
      && (!epicFilter || (epicFilter === 'none' ? !i.fields.parent : i.fields.parent?.key === epicFilter)));
  }, [q, epicFilter]);

  const move = async (targetSprintId, beforeKey) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    try {
      if (d.from !== targetSprintId) {
        if (targetSprintId === 'backlog') await api.moveToBacklog([d.key]);
        else await api.moveToSprint(targetSprintId, [d.key]);
      }
      if (beforeKey && beforeKey !== d.key) await api.rank([d.key], { before: beforeKey });
      else if (!beforeKey) {
        const list = targetSprintId === 'backlog' ? data.backlog : data.sprints.find((s) => s.id === targetSprintId)?.issues ?? [];
        const last = list.filter((i) => i.key !== d.key).at(-1);
        if (last) await api.rank([d.key], { after: last.key });
      }
    } catch (e) { toast(e.message, 'error'); }
    load();
  };

  const createSprint = async () => {
    try { await api.createSprint({ originBoardId: projectKey }); load(); } catch (e) { toast(e.message, 'error'); }
  };

  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!data || !project) return <div className="page"><Spinner /></div>;
  const hasActive = data.sprints.some((s) => s.state === 'active');

  const containers = [
    ...data.sprints.map((s) => ({ id: s.id, sprint: s, issues: s.issues })),
    { id: 'backlog', sprint: null, issues: data.backlog },
  ];

  return (
    <div className="page page-wide">
      <div className="crumbs muted small"><Link to="/projects">{tr("Projects")}</Link> / <Link to={`/projects/${projectKey}`}>{project.name}</Link></div>
      <div className="page-head"><h1>{tr("Backlog")}</h1></div>
      <div className="toolbar">
        <input className="search-input" placeholder={tr("Search backlog")} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={`chip ${showEpics ? 'on' : ''}`} onClick={() => setShowEpics(!showEpics)}>{tr("Epic panel")}</button>
        {epicFilter && <button className="chip on" onClick={() => setEpicFilter(null)}>{tr("Clear epic filter")} <X size={12} /></button>}
      </div>

      <div className="backlog-layout">
        {showEpics && (
          <aside className="epic-panel">
            <div className="epic-panel-head"><strong>{tr("Epics")}</strong></div>
            <button className={`epic-item ${!epicFilter ? 'active' : ''}`} onClick={() => setEpicFilter(null)}>{tr("All issues")}</button>
            <button className={`epic-item ${epicFilter === 'none' ? 'active' : ''}`} onClick={() => setEpicFilter('none')}>{tr("Issues without epic")}</button>
            {data.epics.map((e) => (
              <button key={e.key} className={`epic-item ${epicFilter === e.key ? 'active' : ''}`} onClick={() => setEpicFilter(e.key)}>
                <span className="epic-dot" />
                <span className="grow">{e.fields.summary}</span>
                <span className="muted small">{e.key}</span>
              </button>
            ))}
            {canCreate && <InlineCreate projectKey={projectKey} type="Epic" label={tr("Create epic")} onCreated={load} />}
          </aside>
        )}
        <div className="backlog-main">
          {containers.map((c) => {
            const list = filter(c.issues);
            const pts = { todo: 0, inprogress: 0, done: 0 };
            c.issues.forEach((i) => { pts[catKey(i.fields.status)] += i.fields.storyPoints ?? 0; });
            const isCollapsed = collapsed.has(c.id);
            return (
              <section key={c.id} className={`backlog-container ${drag ? 'drop-target' : ''}`}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); move(c.id); }}>
                <header className="container-head">
                  <button className="icon-btn" onClick={() => setCollapsed((s) => { const n = new Set(s); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; })}>{isCollapsed ? '▸' : '▾'}</button>
                  <strong>{c.sprint ? c.sprint.name : tr("Backlog")}</strong>
                  {c.sprint?.state === 'active' && <span className="lozenge lozenge-inprogress">{tr("Active")}</span>}
                  {c.sprint?.startDate && <span className="muted small">{formatDate(c.sprint.startDate)} – {formatDate(c.sprint.endDate)}</span>}
                  <span className="muted small">({c.issues.length} {tr("issue")}{c.issues.length === 1 ? '' : 's'})</span>
                  <span className="spacer" />
                  <span className="pts pts-todo" title={tr("To Do points")}>{pts.todo}</span>
                  <span className="pts pts-inprogress" title={tr("In Progress points")}>{pts.inprogress}</span>
                  <span className="pts pts-done" title={tr("Done points")}>{pts.done}</span>
                  {canSprint && c.sprint?.state === 'future' && (
                    <button className="btn" disabled={hasActive || !c.issues.length} title={hasActive ? tr("Complete the active sprint first") : !c.issues.length ? tr("Add issues to start this sprint") : ''}
                      onClick={() => setStarting(c.sprint)}>{tr("Start sprint")}</button>
                  )}
                  {canSprint && c.sprint?.state === 'active' && <button className="btn" onClick={() => setCompleting(c.sprint)}>{tr("Complete sprint")}</button>}
                  {canSprint && !c.sprint && <button className="btn" onClick={createSprint}>{tr("Create sprint")}</button>}
                  {canWork && c.sprint && (
                    <Dropdown align="right" trigger={({ toggle }) => <button className="btn btn-subtle" onClick={toggle} aria-label={tr("Sprint actions")}><MoreHorizontal size={16} /></button>}>
                      <button data-close className="menu-item" onClick={() => setEditing(c.sprint)}>{tr("Edit sprint")}</button>
                      {c.sprint.state !== 'active' && <button data-close className="menu-item danger" onClick={async () => {
                        if (!confirm(tr("Delete {0}? Its issues will move to the backlog.", [c.sprint.name]))) return;
                        await api.deleteSprint(c.sprint.id); load();
                      }}>{tr("Delete sprint")}</button>}
                    </Dropdown>
                  )}
                </header>
                {c.sprint?.goal && !isCollapsed && <div className="sprint-goal small">{c.sprint.goal}</div>}
                {!isCollapsed && (
                  <>
                    <div className="issue-rows">
                      {list.map((i) => (
                        <div key={i.key} className={`issue-row ${drag?.key === i.key ? 'dragging' : ''}${canWork ? '' : ' no-drag'}`} draggable={canWork}
                          onDragStart={() => canWork && setDrag({ key: i.key, from: c.id })} onDragEnd={() => setDrag(null)}
                          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); move(c.id, i.key); }}
                          onClick={() => select(i.key)}>
                          <IssueTypeIcon type={i.fields.issuetype.name} />
                          <span className={`issue-key ${catKey(i.fields.status) === 'done' ? 'done' : ''}`}>{i.key}</span>
                          {i.fields.flagged && <Flag size={14} className="card-flag" aria-label={tr("Flagged")} />}
                          <span className="grow summary">{i.fields.summary}</span>
                          <EpicLozenge epic={i.fields.parent} />
                          <StatusLozenge status={i.fields.status} />
                          <span className="points">{i.fields.storyPoints ?? '-'}</span>
                          <PriorityIcon priority={i.fields.priority.name} />
                          <Avatar user={i.fields.assignee} size={22} />
                        </div>
                      ))}
                      {!list.length && <div className="empty-drop muted small">{c.issues.length ? tr("No issues match the filter.") : c.sprint ? tr("Plan a sprint by dragging issues here.") : tr("Your backlog is empty.")}</div>}
                    </div>
                    {canWork && <InlineCreate projectKey={projectKey} sprintId={c.sprint?.id} epicKey={epicFilter && epicFilter !== 'none' ? epicFilter : null} onCreated={load} />}
                  </>
                )}
              </section>
            );
          })}
        </div>
      </div>

      {starting && <SprintModal mode="start" sprint={starting} onClose={() => setStarting(null)} onDone={() => { setStarting(null); toast(tr("Sprint started."), 'success'); load(); }} />}
      {editing && <SprintModal mode="edit" sprint={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
      {completing && <CompleteSprintModal projectKey={projectKey} sprint={completing} issues={completing.issues}
        onClose={() => setCompleting(null)} onDone={() => { setCompleting(null); toast(tr("Sprint completed."), 'success'); load(); }} />}
      <IssueModal onChanged={load} />
    </div>
  );
}

function InlineCreate({ projectKey, sprintId, epicKey, type: fixedType, label = 'Create issue', onCreated }) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState(fixedType ?? 'Story');
  const [summary, setSummary] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (!summary.trim()) return;
    try {
      const r = await api.createIssue({ project: projectKey, issuetype: type, summary, sprint: sprintId ?? null, parent: type === 'Epic' ? null : epicKey });
      toast(tr("{0} created", [r.key]), 'success');
      setSummary('');
      onCreated();
    } catch (err) { toast(err.message, 'error'); }
  };
  if (!open) return <button className="inline-create-btn" onClick={() => setOpen(true)}>＋ {label}</button>;
  return (
    <form className="inline-create" onSubmit={submit}>
      {!fixedType && (
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label={tr("Issue type")}>
          {['Story', 'Task', 'Bug'].map((t) => <option key={t} value={t} icon={<IssueTypeIcon type={t} />}>{tr(t)}</option>)}
        </Select>
      )}
      <input autoFocus placeholder={tr("What needs to be done?")} value={summary} onChange={(e) => setSummary(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} onBlur={() => !summary && setOpen(false)} />
    </form>
  );
}

function SprintModal({ mode, sprint, onClose, onDone }) {
  const toLocal = (iso) => (iso ? iso.slice(0, 10) : '');
  const [f, setF] = useState({
    name: sprint.name, goal: sprint.goal ?? '', duration: '2',
    startDate: toLocal(sprint.startDate) || new Date().toISOString().slice(0, 10),
    endDate: toLocal(sprint.endDate) || new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10),
  });
  const [error, setError] = useState(null);
  const setDuration = (w) => {
    const end = w === 'custom' ? f.endDate : new Date(Date.parse(f.startDate) + Number(w) * 7 * 864e5).toISOString().slice(0, 10);
    setF({ ...f, duration: w, endDate: end });
  };
  const submit = async (e) => {
    e.preventDefault();
    try {
      const body = { name: f.name, goal: f.goal, startDate: new Date(f.startDate).toISOString(), endDate: new Date(f.endDate).toISOString() };
      await api.updateSprint(sprint.id, mode === 'start' ? { ...body, state: 'active' } : body);
      onDone();
    } catch (err) { setError(err); }
  };
  const count = useMemo(() => sprint.issues?.length ?? 0, [sprint]);
  return (
    <Modal title={mode === 'start' ? tr("Start sprint") : tr("Edit sprint")} onClose={onClose} width={520}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="sprint-form">{mode === 'start' ? tr("Start") : tr("Update")}</button></>}>
      <form id="sprint-form" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        {mode === 'start' && <p className="muted small"><strong>{count}</strong> {tr("issue")}{count === 1 ? '' : 's'} {tr("will be included in this sprint.")}</p>}
        <label><span>{tr("Sprint name")} <span className="req">*</span></span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label>{tr("Duration")}
          <Select value={f.duration} onChange={(e) => setDuration(e.target.value)}>
            <option value="1">{tr("1 week")}</option><option value="2">{tr("2 weeks")}</option><option value="3">{tr("3 weeks")}</option><option value="4">{tr("4 weeks")}</option><option value="custom">{tr("Custom")}</option>
          </Select>
        </label>
        <div className="form-row-2">
          <label>{tr("Start date")}<DatePicker value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></label>
          <label>{tr("End date")}<DatePicker value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value, duration: 'custom' })} /></label>
        </div>
        <label>{tr("Sprint goal")}<textarea rows={3} value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} /></label>
      </form>
    </Modal>
  );
}
