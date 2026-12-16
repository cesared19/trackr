import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  ArrowDown, ArrowUp, BarChart3, BookOpen, CalendarDays, ChartGantt, ChevronDown, ChevronRight, ExternalLink, Eye, EyeOff, FileText, Filter, FlaskConical, FolderKanban, Gauge,
  Kanban, LayoutDashboard, LayoutGrid, ListTodo, PenTool, Plus, Puzzle, Rows3, Settings, Ship, SlidersHorizontal, Star, StarOff, Trash2,
} from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ProjectAvatar } from './Layout.jsx';
import { StarButton, STARRED_EVENT } from './StarButton.jsx';

const ICONS = {
  summary: LayoutGrid, timeline: ChartGantt, backlog: ListTodo, board: Kanban, calendar: CalendarDays, list: Rows3, reports: BarChart3,
  releases: Ship, components: Puzzle, insights: Gauge, filters: Filter, dashboards: LayoutDashboard, docs: BookOpen, whiteboards: PenTool, tests: FlaskConical,
};
const PATHS = { list: 'issues' };
const STAR_ICONS = { project: FolderKanban, filter: Filter, dashboard: LayoutDashboard, page: FileText };
const GROUPS = [['planning', 'Planning'], ['tools', 'Tools']];

/**
 * A project's sidebar, as in Jira: planning (summary, timeline, backlog, board, calendar, list, reports, releases,
 * components), then Trackr's tools for the project (insights, filters, dashboards, docs, whiteboards, tests), the
 * project's shortcuts and its settings. "Customize sidebar" lets each person order items and hide them for
 * themselves; project admins also turn items off for everyone and add shortcuts. Above them, as in Jira, the
 * person's Starred projects, filters, dashboards and Docs pages. Each group folds up with its heading.
 */
export default function ProjectSidebar({ project }) {
  const { can } = useApp();
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);
  const key = project.key;
  const load = useCallback(() => api.projectSidebar(key).then(setData).catch(() => setData(null)), [key]);
  useEffect(() => { setData(null); setEditing(false); setAdding(false); load(); }, [load]);
  useEffect(() => {
    const again = () => load();
    window.addEventListener('trackr:sidebar', again);
    return () => window.removeEventListener('trackr:sidebar', again);
  }, [load]);
  // Starred: the person's own, the same in every project; kept fresh when something is starred anywhere
  const [starred, setStarred] = useState(null);
  const loadStarred = useCallback(() => api.starred().then((r) => setStarred(r.items)).catch(() => setStarred([])), []);
  useEffect(() => {
    loadStarred();
    const again = (e) => (e.detail?.items ? setStarred(e.detail.items) : loadStarred());
    window.addEventListener(STARRED_EVENT, again);
    return () => window.removeEventListener(STARRED_EVENT, again);
  }, [loadStarred]);

  const label = (it) => (it.id === 'board' ? (project.projectTypeKey === 'scrum' ? 'Active sprint' : 'Kanban board') : it.label);
  const to = (it) => {
    if (it.id === 'docs' && data?.tools.docs) return `/wiki/spaces/${data.tools.docs.spaceKey}/overview`;
    return `/projects/${key}/${PATHS[it.id] ?? it.id}`;
  };
  const savePersonal = async (personal) => {
    setData((d) => ({ ...d, personal }));
    try { await api.saveMySidebar(personal); } catch (e) { setError(e.message); }
  };
  const saveProject = async (patch) => {
    try { const project2 = await api.saveProjectSidebar(key, { ...data.project, ...patch }); setData((d) => ({ ...d, project: project2 })); setError(null); return true; } catch (e) { setError(e.message); return false; }
  };

  if (!data) {
    return (
      <aside className="sidebar" aria-label="Project">
        <ProjectHead project={project} />
      </aside>
    );
  }
  const { personal } = data;
  const rank = (id) => { const i = personal.order.indexOf(id); return i < 0 ? 1000 : i; };
  const allowed = (it) => !it.feature || can(it.feature);
  const offForProject = (id) => data.project.hidden.includes(id);
  const hiddenForMe = (id) => personal.hidden.includes(id);
  const groupItems = (g) => data.items.filter((it) => it.group === g && allowed(it))
    .map((it, i) => ({ ...it, base: i }))
    .sort((a, b) => rank(a.id) - rank(b.id) || a.base - b.base);
  const shortcuts = data.project.shortcuts.map((s) => ({ ...s, sid: `shortcut:${s.id}` }))
    .map((s, i) => ({ ...s, base: i })).sort((a, b) => rank(a.sid) - rank(b.sid) || a.base - b.base);

  // moving an item up or down within its group: the group's order is written into the person's list
  const move = (ids, id, dir) => {
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    const others = personal.order.filter((x) => !next.includes(x));
    savePersonal({ ...personal, order: [...next, ...others] });
  };
  const collapsed = (g) => !editing && (personal.collapsed ?? []).includes(g);
  const toggleGroup = (g) => {
    const cur = personal.collapsed ?? [];
    savePersonal({ ...personal, collapsed: cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g] });
  };
  // a group's heading folds it up, as in Jira
  const heading = (g, title) => (
    <button type="button" className="sidebar-heading side-group-toggle" aria-expanded={!collapsed(g)} aria-controls={`side-${g}`}
      disabled={editing} onClick={() => toggleGroup(g)}>
      {collapsed(g) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}{title}
    </button>
  );
  const unstar = async (it) => {
    try { const r = await api.setStar(it.kind, it.id, false); window.dispatchEvent(new CustomEvent(STARRED_EVENT, { detail: { items: r.items } })); } catch (e) { setError(e.message); }
  };
  const toggleMine = (id) => savePersonal({ ...personal, hidden: hiddenForMe(id) ? personal.hidden.filter((x) => x !== id) : [...personal.hidden, id] });
  const toggleProject = (id) => saveProject({ hidden: offForProject(id) ? data.project.hidden.filter((x) => x !== id) : [...data.project.hidden, id] });

  const row = (id, ids, content, { off = false, removable = null } = {}) => (
    <div key={id} className={`side-edit-row${hiddenForMe(id) ? ' hidden-mine' : ''}${off ? ' off' : ''}`}>
      <div className="side-edit-name">{content}</div>
      <div className="side-edit-actions">
        <button type="button" className="icon-btn" aria-label={`Move ${typeof content === 'string' ? content : id} up`} onClick={() => move(ids, id, -1)} disabled={ids.indexOf(id) === 0}><ArrowUp size={14} /></button>
        <button type="button" className="icon-btn" aria-label={`Move ${typeof content === 'string' ? content : id} down`} onClick={() => move(ids, id, 1)} disabled={ids.indexOf(id) === ids.length - 1}><ArrowDown size={14} /></button>
        <button type="button" className="icon-btn" aria-pressed={!hiddenForMe(id)} aria-label={`${hiddenForMe(id) ? 'Show' : 'Hide'} ${typeof content === 'string' ? content : id} for me`}
          title={hiddenForMe(id) ? 'Hidden for you: show it' : 'Hide it for you'} onClick={() => toggleMine(id)}>{hiddenForMe(id) ? <EyeOff size={14} /> : <Eye size={14} />}</button>
        {removable}
      </div>
    </div>
  );

  return (
    <aside className={`sidebar${editing ? ' customizing' : ''}`} aria-label="Project">
      <ProjectHead project={project} starred={starred?.some((x) => x.kind === 'project' && x.id === key)} />
      {error && <div className="side-error" role="alert">{error}</div>}
      {starred && (
        <div className="side-group" role="group" aria-label="Starred">
          {heading('starred', 'Starred')}
          <div id="side-starred" className="side-group-items" hidden={collapsed('starred')}>
            {!starred.length && <p className="muted small side-empty">Star a project, filter, dashboard or Docs page to keep it here.</p>}
            {starred.map((it) => (editing ? (
              <div key={`${it.kind}:${it.id}`} className="side-edit-row">
                <div className="side-edit-name">{it.name}</div>
                <div className="side-edit-actions">
                  <button type="button" className="icon-btn" aria-label={`Unstar ${it.name}`} title="Unstar: take it out of Starred" onClick={() => unstar(it)}><StarOff size={14} /></button>
                </div>
              </div>
            ) : <StarredLink key={`${it.kind}:${it.id}`} item={it} here={key} />))}
          </div>
        </div>
      )}
      {GROUPS.map(([g, title]) => {
        const items = groupItems(g);
        const shown = editing ? items.filter((it) => data.canEdit || !offForProject(it.id)) : items.filter((it) => !offForProject(it.id) && !hiddenForMe(it.id));
        if (!shown.length) return null;
        const ids = items.map((it) => it.id);
        return (
          <div key={g} className="side-group" role="group" aria-label={title}>
            {heading(g, title)}
            <div id={`side-${g}`} className="side-group-items" hidden={collapsed(g)}>
            {shown.map((it) => {
              const Icon = ICONS[it.id] ?? LayoutGrid;
              if (!editing) return <SideLink key={it.id} to={to(it)} Icon={Icon}>{label(it)}</SideLink>;
              return row(it.id, ids, label(it), {
                off: offForProject(it.id),
                removable: data.canEdit && (
                  <button type="button" className={`icon-btn side-project-toggle${offForProject(it.id) ? '' : ' on'}`} aria-pressed={!offForProject(it.id)}
                    aria-label={`${offForProject(it.id) ? 'Turn on' : 'Turn off'} ${label(it)} for the project`}
                    title={offForProject(it.id) ? 'Off for everyone in the project: turn it on' : 'On for the project: turn it off for everyone'}
                    onClick={() => toggleProject(it.id)}>{offForProject(it.id) ? 'Off' : 'On'}</button>
                ),
              });
            })}
            </div>
          </div>
        );
      })}
      {(shortcuts.length > 0 || data.canEdit) && (
        <div className="side-group" role="group" aria-label="Shortcuts">
          {heading('shortcuts', 'Shortcuts')}
          <div id="side-shortcuts" className="side-group-items" hidden={collapsed('shortcuts')}>
          {shortcuts.filter((s) => editing || !hiddenForMe(s.sid)).map((s) => (editing
            ? row(s.sid, shortcuts.map((x) => x.sid), s.name, {
              removable: data.canEdit && <button type="button" className="icon-btn" aria-label={`Remove the shortcut ${s.name}`} onClick={() => saveProject({ shortcuts: data.project.shortcuts.filter((x) => x.id !== s.id) })}><Trash2 size={14} /></button>,
            })
            : <ShortcutLink key={s.id} shortcut={s} />))}
          {data.canEdit && !adding && <button type="button" className="side-link side-add" onClick={() => setAdding(true)}><span className="side-icon"><Plus size={17} /></span>Add shortcut</button>}
          {adding && <AddShortcut onCancel={() => setAdding(false)} onAdd={async (sc) => { if (await saveProject({ shortcuts: [...data.project.shortcuts, sc] })) setAdding(false); }} />}
          </div>
        </div>
      )}
      <div className="sidebar-heading">Settings</div>
      <SideLink to={`/projects/${key}/settings`} Icon={Settings}>Project settings</SideLink>
      <div className="side-foot">
        {editing ? (
          <>
            <button type="button" className="btn btn-primary btn-small" onClick={() => setEditing(false)}>Done</button>
            <button type="button" className="btn btn-subtle btn-small" onClick={() => savePersonal({ order: [], hidden: [], collapsed: [] })}>Reset mine</button>
          </>
        ) : (
          <button type="button" className="side-link side-customize" onClick={() => setEditing(true)}><span className="side-icon"><SlidersHorizontal size={16} /></span>Customize sidebar</button>
        )}
      </div>
      {editing && <p className="muted small side-help">Order and hide items for yourself.{data.canEdit ? ' On and Off change them for everyone in the project.' : ''}</p>}
    </aside>
  );
}

function ProjectHead({ project, starred }) {
  return (
    <div className="sidebar-project">
      <ProjectAvatar project={project} size={32} />
      <div className="sidebar-project-text">
        <div className="sidebar-project-name" title={project.name}>{project.name}</div>
        <div className="muted small">{project.projectTypeKey === 'scrum' ? 'Scrum project' : 'Kanban project'}</div>
      </div>
      {starred !== undefined && <StarButton kind="project" id={project.key} name={project.name} starred={starred} />}
    </div>
  );
}

/** A starred item: highlighted only when it's the page open now (a filter's address includes its ?filter=). */
function StarredLink({ item, here }) {
  const loc = useLocation();
  const Icon = STAR_ICONS[item.kind] ?? Star;
  const active = `${loc.pathname}${loc.search}` === item.url;
  const where = item.project && item.kind !== 'project' && item.project.key !== here ? item.project.key : item.space?.name;
  return (
    <Link to={item.url} className={`side-link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined} title={where ? `${item.name} · ${where}` : item.name}>
      <span className="side-icon">{item.kind === 'project' ? <ProjectAvatar project={{ key: item.id, name: item.name }} size={18} /> : <Icon size={17} />}</span>
      <span className="side-link-text">{item.name}</span>
      {where && <span className="side-link-where muted small">{where}</span>}
    </Link>
  );
}

function SideLink({ to, Icon, children }) {
  return <NavLink to={to} className="side-link"><span className="side-icon"><Icon size={17} /></span>{children}</NavLink>;
}

function ShortcutLink({ shortcut }) {
  const external = /^https?:/i.test(shortcut.url);
  if (!external) return <SideLink to={shortcut.url} Icon={ExternalLink}>{shortcut.name}</SideLink>;
  return <a href={shortcut.url} target="_blank" rel="noopener noreferrer" className="side-link"><span className="side-icon"><ExternalLink size={17} /></span>{shortcut.name}</a>;
}

function AddShortcut({ onAdd, onCancel }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  return (
    <form className="side-shortcut-form" onSubmit={(e) => { e.preventDefault(); if (name.trim() && url.trim()) onAdd({ name: name.trim(), url: url.trim() }); }}>
      <input aria-label="Shortcut name" placeholder="Name, e.g. Repository" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <input aria-label="Shortcut address" placeholder="https://… or /wiki/…" value={url} onChange={(e) => setUrl(e.target.value)} />
      <div className="btn-row">
        <button type="submit" className="btn btn-primary btn-small">Add</button>
        <button type="button" className="btn btn-subtle btn-small" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
