import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { api, docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, IssueTypeIcon, Spinner } from '../components/ui.jsx';
import { Gadget } from '../components/Gadgets.jsx';
import IssueModal, { useSelectIssue } from '../components/IssueModal.jsx';
import Select from '../components/Select.jsx';
import { Components, Versions } from './ProjectSettings.jsx';
import Whiteboards from './Whiteboards.jsx';
import Tests from './Tests.jsx';

const useProject = () => {
  const { projectKey } = useParams();
  const { projects } = useApp();
  return { projectKey, project: projects.find((p) => p.key === projectKey) };
};
const Crumbs = ({ project }) => <div className="crumbs muted small"><Link to="/projects">Projects</Link> / <Link to={`/projects/${project.key}`}>{project.name}</Link></div>;
const count = (jql) => api.search(jql, 0, 0).then((r) => r.total).catch(() => null);

/** Summary, as Jira's: the last week at a glance, then status, priority, types of work, workload and activity. */
export function ProjectSummary() {
  const { projectKey, project } = useProject();
  const [tiles, setTiles] = useState(null);
  useEffect(() => {
    const k = `project = ${projectKey}`;
    Promise.all([
      count(`${k} AND resolved >= -7d`), count(`${k} AND updated >= -7d`), count(`${k} AND created >= -7d`),
      count(`${k} AND resolution = Unresolved AND due >= now() AND due <= 7d`),
    ]).then(([done, updated, created, due]) => setTiles({ done, updated, created, due }));
  }, [projectKey]);
  if (!project) return null;
  const k = `project = ${projectKey}`;
  const card = (title, type, config, wide = false) => (
    <section className={`report-card summary-card${wide ? ' wide' : ''}`}>
      <h3>{title}</h3>
      <Gadget gadget={{ id: `${type}-${title}`, type, column: 0, title, config }} />
    </section>
  );
  const tile = (n, label, jql) => (
    <Link className="stat-tile summary-tile" to={`/projects/${projectKey}/issues?jql=${encodeURIComponent(jql)}`}>
      <div className="stat-value">{n ?? '…'}</div><div className="stat-label">{label}</div><div className="muted small">in the last 7 days</div>
    </Link>
  );
  return (
    <div className="page page-wide">
      <Crumbs project={project} />
      <h1>Summary</h1>
      <div className="stat-tiles summary-tiles">
        {tile(tiles?.done, 'completed', `${k} AND resolved >= -7d ORDER BY resolved DESC`)}
        {tile(tiles?.updated, 'updated', `${k} AND updated >= -7d ORDER BY updated DESC`)}
        {tile(tiles?.created, 'created', `${k} AND created >= -7d ORDER BY created DESC`)}
        <Link className="stat-tile summary-tile" to={`/projects/${projectKey}/issues?jql=${encodeURIComponent(`${k} AND resolution = Unresolved AND due >= now() AND due <= 7d ORDER BY due ASC`)}`}>
          <div className="stat-value">{tiles?.due ?? '…'}</div><div className="stat-label">due soon</div><div className="muted small">in the next 7 days</div>
        </Link>
      </div>
      <div className="summary-grid">
        {card('Status overview', 'pie-chart', { jql: k, statType: 'status' })}
        {card('Recent activity', 'activity-stream', { jql: k, limit: 12 })}
        {card('Priority breakdown', 'issue-statistics', { jql: `${k} AND resolution = Unresolved`, statType: 'priority' })}
        {card('Types of work', 'issue-statistics', { jql: k, statType: 'issuetype' })}
        {card('Team workload', 'issue-statistics', { jql: `${k} AND resolution = Unresolved`, statType: 'assignee' }, true)}
      </div>
    </div>
  );
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Calendar: the project's issues on their due dates, a month at a time. */
export function ProjectCalendar() {
  const { projectKey, project } = useProject();
  const select = useSelectIssue();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [issues, setIssues] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const first = month;
  const gridStart = new Date(first); gridStart.setDate(1 - ((first.getDay() + 6) % 7)); // weeks start on Monday
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d; }), [gridStart.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setIssues(null);
    const from = iso(days[0]), to = iso(days[41]);
    api.search(`project = ${projectKey} AND due >= "${from}" AND due <= "${to}" ORDER BY due ASC, rank ASC`, 0, 500).then((r) => setIssues(r.issues)).catch(setError);
  }, [projectKey, days, version]);
  if (!project) return null;
  const byDay = new Map();
  for (const i of issues ?? []) { const d = i.fields.duedate?.slice(0, 10); if (d) { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(i); } }
  const today = iso(new Date());
  const shift = (n) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  return (
    <div className="page page-wide">
      <Crumbs project={project} />
      <div className="page-head">
        <h1>Calendar</h1>
        <div className="cal-nav">
          <button type="button" className="btn" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>Today</button>
          <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={18} /></button>
          <strong className="cal-month" aria-live="polite">{MONTHS[month.getMonth()]} {month.getFullYear()}</strong>
          <button type="button" className="icon-btn" aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={18} /></button>
        </div>
      </div>
      <ErrorBanner error={error} />
      <p className="muted small">Issues on their due dates. Click one to open it; set a due date on an issue to put it here.</p>
      <div className="cal" role="grid" aria-label={`${MONTHS[month.getMonth()]} ${month.getFullYear()}`}>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-dow" role="columnheader">{d}</div>)}
        {days.map((d) => {
          const key = iso(d);
          const list = byDay.get(key) ?? [];
          return (
            <div key={key} role="gridcell" className={`cal-day${d.getMonth() !== month.getMonth() ? ' other' : ''}${key === today ? ' today' : ''}`} aria-label={`${d.getDate()} ${MONTHS[d.getMonth()]}, ${list.length} issue${list.length === 1 ? '' : 's'}`}>
              <div className="cal-date">{d.getDate()}</div>
              {list.slice(0, 4).map((i) => (
                <button type="button" key={i.key} className={`cal-issue${i.fields.status.statusCategory.key === 'done' ? ' done' : ''}`} onClick={() => select(i.key)} title={`${i.key} ${i.fields.summary}`}>
                  <IssueTypeIcon type={i.fields.issuetype.name} size={14} /> <span className="ellipsis">{i.fields.summary}</span>
                </button>
              ))}
              {list.length > 4 && <Link className="cal-more small" to={`/projects/${projectKey}/issues?jql=${encodeURIComponent(`project = ${projectKey} AND due = "${key}"`)}`}>{list.length - 4} more</Link>}
            </div>
          );
        })}
      </div>
      {!issues && !error && <Spinner />}
      <IssueModal onChanged={() => setVersion((v) => v + 1)} />
    </div>
  );
}

export function ProjectReleases() {
  const { projectKey, project } = useProject();
  if (!project) return null;
  return <div className="page"><Crumbs project={project} /><h1>Releases</h1><Versions projectKey={projectKey} canEdit={project.myPermissions?.admin} /></div>;
}
export function ProjectComponents() {
  const { projectKey, project } = useProject();
  if (!project) return null;
  return <div className="page"><Crumbs project={project} /><h1>Components</h1><Components projectKey={projectKey} canEdit={project.myPermissions?.admin} /></div>;
}

/** Filters of the project: saved in it (from its List), or searching it. */
export function ProjectFilters() {
  const { projectKey, project } = useProject();
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState(null);
  useEffect(() => { api.filters(projectKey).then(setList).catch(setError); }, [projectKey]);
  if (!project) return null;
  const shown = (list ?? []).filter((f) => !q || f.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page page-wide">
      <Crumbs project={project} />
      <div className="page-head">
        <h1>Filters</h1>
        <Link className="btn btn-primary" to={`/projects/${projectKey}/issues`}>New filter</Link>
      </div>
      <p className="muted small">Saved searches of this project. Save one from the project's <Link to={`/projects/${projectKey}/issues`}>List</Link> with <strong>Save filter</strong>; it's shared with the project unless you choose otherwise.</p>
      <ErrorBanner error={error} />
      {!list ? <Spinner /> : !list.length ? <div className="empty-state"><p>No filters yet in {project.name}.</p></div> : (
        <>
          <input type="search" placeholder="Search filters" aria-label="Search filters" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260, marginBottom: 12 }} />
          <table className="table">
            <thead><tr><th style={{ width: 28 }} /><th>Name</th><th>Owner</th><th>Shared with</th><th>JQL</th></tr></thead>
            <tbody>{shown.map((f) => (
              <tr key={f.id}>
                <td>{f.favourite && <Star size={14} fill="currentColor" className="star-icon" aria-label="Starred" />}</td>
                <td><Link to={`/projects/${projectKey}/issues?filter=${f.id}`}>{f.name}</Link>{f.description && <div className="muted small">{f.description}</div>}</td>
                <td className="small">{f.owner?.displayName}</td>
                <td className="small">{f.sharePermissions.some((p) => p.type === 'global') ? 'Everyone' : f.sharePermissions.length ? f.sharePermissions.map((p) => p.project?.name ?? p.group?.name ?? p.user?.displayName ?? 'a project').join(', ') : 'Only the owner'}</td>
                <td className="mono-cell small">{f.jql}</td>
              </tr>
            ))}</tbody>
          </table>
        </>
      )}
    </div>
  );
}

/**
 * The project's Whiteboards or Tests: its own co-bord or SparkyTC project, opened in Trackr. A project admin links
 * one (an existing project there, or a new one made for this project); until then the page says how.
 */
export function ProjectTool({ tool }) {
  const { projectKey, project } = useProject();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api.projectSidebar(projectKey).then(setData).catch(setError);
  useEffect(() => { setData(null); load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!project) return null;
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!data) return <div className="page"><Spinner /></div>;
  const t = data.tools[tool];
  const name = tool === 'whiteboards' ? 'Whiteboards' : 'Tests';
  if (tool === 'whiteboards' && t.projectId) return <Whiteboards key={t.projectId} target={`/projects/${t.projectId}`} />;
  if (tool === 'tests' && t.code) return <Tests key={t.code} target={`/projects/${t.code}`} />;
  return (
    <div className="page">
      <Crumbs project={project} />
      <h1>{name}</h1>
      {!t.available ? (
        <div className="empty-state"><p>{name} {tool === 'whiteboards' ? '(co-bord)' : '(SparkyTC)'} isn't running on this server.</p><p className="muted">An administrator can check the server's log, which says why.</p></div>
      ) : data.canEdit ? <LinkTool tool={tool} name={name} projectKey={projectKey} onLinked={() => { load(); window.dispatchEvent(new Event('trackr:sidebar')); }} />
        : <div className="empty-state"><p>{project.name} has no {name.toLowerCase()} project yet.</p><p className="muted">A project admin sets one up here.</p></div>}
    </div>
  );
}

function LinkTool({ tool, name, projectKey, onLinked }) {
  const [opts, setOpts] = useState(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { api.projectToolOptions(projectKey).then(setOpts).catch(setError); }, [projectKey]);
  const link = async (body) => {
    setBusy(true); setError(null);
    try { await api.linkProjectTools(projectKey, { [tool]: body }); onLinked(); } catch (e) { setError(e); }
    setBusy(false);
  };
  const existing = tool === 'whiteboards' ? (opts?.whiteboardProjects ?? []).map((p) => [p.id, p.name]) : (opts?.testProjects ?? []).map((p) => [p.code, `${p.name} (${p.code})`]);
  return (
    <div className="settings-card link-tool">
      <p>Give {projectKey} its own {name.toLowerCase()}: a new {tool === 'whiteboards' ? 'co-bord' : 'Tests'} project made for it, or one that already exists. The sidebar's <strong>{name}</strong> then opens it.</p>
      <ErrorBanner error={error} />
      <div className="btn-row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => link({ create: true })}>Create {tool === 'whiteboards' ? 'a whiteboards' : 'a Tests'} project for {projectKey}</button>
      </div>
      {existing.length > 0 && (
        <div className="link-existing">
          <span className="muted small">or use an existing one:</span>
          <Select value={choice} onChange={(e) => setChoice(e.target.value)} aria-label={`Existing ${name.toLowerCase()} project`} placeholder="Choose…">
            <option value="">Choose…</option>
            {existing.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
          <button type="button" className="btn" disabled={!choice || busy} onClick={() => link(tool === 'whiteboards' ? { projectId: choice } : { code: choice })}>Use it</button>
        </div>
      )}
      {!opts && !error && <Spinner />}
    </div>
  );
}

/** Docs: the project's space, or (for project admins) a new one linked to it. */
export function ProjectDocs() {
  const { projectKey, project } = useProject();
  const [space, setSpace] = useState(undefined);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { docsApi.spaces().then((list) => setSpace(list.find((s) => s.project?.key === projectKey) ?? null)).catch(setError); }, [projectKey]);
  if (!project) return null;
  if (space) return <Navigate to={`/wiki/spaces/${space.key}/overview`} replace />;
  if (space === undefined && !error) return <div className="page"><Spinner /></div>;
  const create = async () => {
    setBusy(true); setError(null);
    try {
      const s = await docsApi.createSpace({ key: projectKey.replace(/[^A-Za-z0-9]/g, '').slice(0, 20), name: project.name, projectKey });
      window.dispatchEvent(new Event('trackr:sidebar'));
      setSpace(s);
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <div className="page">
      <Crumbs project={project} />
      <h1>Docs</h1>
      <ErrorBanner error={error} />
      <div className="empty-state">
        <p>{project.name} has no Docs space yet: pages, meeting notes and requirements, linked with its issues.</p>
        {project.myPermissions?.admin ? <button type="button" className="btn btn-primary" disabled={busy} onClick={create}>Create a space for {projectKey}</button>
          : <p className="muted">A project admin can create one, or link an existing space in its settings.</p>}
      </div>
    </div>
  );
}

/** Project settings → Features: which sidebar items the project uses, and its linked Whiteboards and Tests. */
export function ProjectFeatures({ projectKey }) {
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [relink, setRelink] = useState(null);
  const load = () => api.projectSidebar(projectKey).then(setData).catch(setError);
  useEffect(() => { load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <ErrorBanner error={error} />;
  if (!data) return <Spinner />;
  const off = new Set(data.project.hidden);
  const toggle = async (id) => {
    const hidden = off.has(id) ? data.project.hidden.filter((x) => x !== id) : [...data.project.hidden, id];
    try { await api.saveProjectSidebar(projectKey, { hidden }); await load(); window.dispatchEvent(new Event('trackr:sidebar')); toast('Saved.', 'success'); } catch (e) { setError(e); }
  };
  const unlink = async (tool) => {
    try { await api.linkProjectTools(projectKey, { [tool]: null }); await load(); window.dispatchEvent(new Event('trackr:sidebar')); toast('Unlinked.', 'success'); } catch (e) { setError(e); }
  };
  const tools = [['whiteboards', 'Whiteboards', data.tools.whiteboards.projectId && `co-bord project ${data.tools.whiteboards.projectId}`], ['tests', 'Tests', data.tools.tests.code && `Tests project ${data.tools.tests.code}`]];
  return (
    <div className="features">
      <p className="muted">What the project's sidebar offers to everyone in it. Each person can still order and hide items for themselves with <strong>Customize sidebar</strong>.</p>
      <table className="table">
        <thead><tr><th>Feature</th><th>Group</th><th className="center">On</th></tr></thead>
        <tbody>{data.items.map((it) => (
          <tr key={it.id}>
            <td><strong>{it.id === 'board' ? (projectKey && data.items.some((x) => x.id === 'backlog') ? 'Active sprint' : 'Kanban board') : it.label}</strong></td>
            <td className="muted small">{it.group === 'planning' ? 'Planning' : 'Tools'}</td>
            <td className="center"><input type="checkbox" aria-label={`${it.label} on`} checked={!off.has(it.id)} disabled={!data.canEdit} onChange={() => toggle(it.id)} /></td>
          </tr>
        ))}</tbody>
      </table>
      <h3 style={{ marginTop: 24 }}>Linked tools</h3>
      <table className="table">
        <tbody>{tools.map(([tool, name, linked]) => (
          <tr key={tool}>
            <td><strong>{name}</strong></td>
            <td className="small">{!data.tools[tool].available ? <span className="muted">Not running on this server</span> : linked ?? <span className="muted">Not set up</span>}</td>
            <td className="nowrap">
              {data.canEdit && data.tools[tool].available && <button type="button" className="btn btn-small" onClick={() => setRelink(relink === tool ? null : tool)}>{linked ? 'Change' : 'Set up'}</button>}
              {data.canEdit && linked && <button type="button" className="btn btn-subtle btn-small" onClick={() => unlink(tool)}>Unlink</button>}
            </td>
          </tr>
        ))}</tbody>
      </table>
      {relink && <LinkTool tool={relink} name={relink === 'whiteboards' ? 'Whiteboards' : 'Tests'} projectKey={projectKey} onLinked={() => { setRelink(null); load(); window.dispatchEvent(new Event('trackr:sidebar')); }} />}
    </div>
  );
}
