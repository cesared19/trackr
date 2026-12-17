import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  ArrowDown, ArrowRight, ArrowUp, BarChart3, BookOpen, CalendarDays, ChartGantt, ChevronDown, ChevronRight, ExternalLink, Eye, EyeOff, FileText, Filter, FlaskConical, FolderKanban, Gauge,
  Kanban, LayoutDashboard, LayoutGrid, ListTodo, PenTool, Plus, Puzzle, Rows3, Settings, Ship, SlidersHorizontal, Star, StarOff, Trash2,
} from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ProjectAvatar } from './Layout.jsx';
import { StarButton, STARRED_EVENT } from './StarButton.jsx';
import { defaultFilters } from '../defaultFilters.js';
import { tr } from '../i18n.js';

const ICONS = {
  summary: LayoutGrid, timeline: ChartGantt, backlog: ListTodo, board: Kanban, calendar: CalendarDays, list: Rows3, reports: BarChart3,
  releases: Ship, components: Puzzle, insights: Gauge, filters: Filter, dashboards: LayoutDashboard, docs: BookOpen, whiteboards: PenTool, tests: FlaskConical,
};
const PATHS = { list: 'issues' };
const STAR_ICONS = { project: FolderKanban, filter: Filter, dashboard: LayoutDashboard, page: FileText };
const GROUPS = [['planning', tr("Planning")], ['tools', tr("Tools")]];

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

  const label = (it) => (it.id === 'board' ? (project.projectTypeKey === 'scrum' ? tr('Active sprint') : tr('Kanban board')) : tr(it.label)); // the server's labels are dictionary entries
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
      <aside className="sidebar" aria-label={tr("Project")}>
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
      {collapsed(g) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}{tr(title)}
    </button>
  );
  // Starred, in the person's own order (new stars go last)
  const starRef = (it) => `${it.kind}:${it.id}`;
  const starRank = (it) => { const i = (personal.starOrder ?? []).indexOf(starRef(it)); return i < 0 ? 100000 : i; };
  const starredSorted = (starred ?? []).map((it, i) => ({ ...it, base: i })).sort((a, b) => starRank(a) - starRank(b) || a.base - b.base);
  const moveStar = (it, dir) => {
    const refs = starredSorted.map(starRef);
    const i = refs.indexOf(starRef(it)), j = i + dir;
    if (j < 0 || j >= refs.length) return;
    [refs[i], refs[j]] = [refs[j], refs[i]];
    savePersonal({ ...personal, starOrder: refs });
  };
  const filtersOpen = (personal.expanded ?? []).includes('filters');
  const toggleFilters = () => savePersonal({ ...personal, expanded: filtersOpen ? (personal.expanded ?? []).filter((x) => x !== 'filters') : [...(personal.expanded ?? []), 'filters'] });
  const unstar = async (it) => {
    try { const r = await api.setStar(it.kind, it.id, false); window.dispatchEvent(new CustomEvent(STARRED_EVENT, { detail: { items: r.items } })); } catch (e) { setError(e.message); }
  };
  const toggleMine = (id) => savePersonal({ ...personal, hidden: hiddenForMe(id) ? personal.hidden.filter((x) => x !== id) : [...personal.hidden, id] });
  const toggleProject = (id) => saveProject({ hidden: offForProject(id) ? data.project.hidden.filter((x) => x !== id) : [...data.project.hidden, id] });

  const row = (id, ids, content, { off = false, removable = null } = {}) => (
    <div key={id} className={`side-edit-row${hiddenForMe(id) ? ' hidden-mine' : ''}${off ? ' off' : ''}`}>
      <div className="side-edit-name">{content}</div>
      <div className="side-edit-actions">
        <button type="button" className="icon-btn" aria-label={tr("Move {0} up", [typeof content === 'string' ? content : id])} onClick={() => move(ids, id, -1)} disabled={ids.indexOf(id) === 0}><ArrowUp size={14} /></button>
        <button type="button" className="icon-btn" aria-label={tr("Move {0} down", [typeof content === 'string' ? content : id])} onClick={() => move(ids, id, 1)} disabled={ids.indexOf(id) === ids.length - 1}><ArrowDown size={14} /></button>
        <button type="button" className="icon-btn" aria-pressed={!hiddenForMe(id)} aria-label={(hiddenForMe(id) ? tr('Show {0} for me', [typeof content === 'string' ? content : id]) : tr('Hide {0} for me', [typeof content === 'string' ? content : id]))}
          title={hiddenForMe(id) ? tr("Hidden for you: show it") : tr("Hide it for you")} onClick={() => toggleMine(id)}>{hiddenForMe(id) ? <EyeOff size={14} /> : <Eye size={14} />}</button>
        {removable}
      </div>
    </div>
  );

  return (
    <aside className={`sidebar${editing ? ' customizing' : ''}`} aria-label={tr("Project")}>
      <ProjectHead project={project} starred={starred?.some((x) => x.kind === 'project' && x.id === key)} />
      {error && <div className="side-error" role="alert">{error}</div>}
      {starred && (
        <div className="side-group" role="group" aria-label={tr("Starred")}>
          {heading('starred', 'Starred')}
          <div id="side-starred" className="side-group-items" hidden={collapsed('starred')}>
            {!starred.length && <p className="muted small side-empty">{tr("Star a project, filter, dashboard or Docs page to keep it here.")}</p>}
            {starredSorted.map((it, i) => (editing ? (
              <div key={starRef(it)} className="side-edit-row">
                <div className="side-edit-name">{it.name}</div>
                <div className="side-edit-actions">
                  <button type="button" className="icon-btn" aria-label={tr("Move {0} up", [it.name])} onClick={() => moveStar(it, -1)} disabled={i === 0}><ArrowUp size={14} /></button>
                  <button type="button" className="icon-btn" aria-label={tr("Move {0} down", [it.name])} onClick={() => moveStar(it, 1)} disabled={i === starredSorted.length - 1}><ArrowDown size={14} /></button>
                  <button type="button" className="icon-btn" aria-label={tr("Unstar {0}", [it.name])} title={tr("Unstar: take it out of Starred")} onClick={() => unstar(it)}><StarOff size={14} /></button>
                </div>
              </div>
            ) : <StarredLink key={starRef(it)} item={it} here={key} />))}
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
              if (!editing && it.id === 'filters') {
                return <FiltersItem key={it.id} projectKey={key} open={filtersOpen} onToggle={toggleFilters} starred={starredSorted.filter((x) => x.kind === 'filter')} />;
              }
              if (!editing) return <SideLink key={it.id} to={to(it)} Icon={Icon}>{label(it)}</SideLink>;
              return row(it.id, ids, label(it), {
                off: offForProject(it.id),
                removable: data.canEdit && (
                  <button type="button" className={`icon-btn side-project-toggle${offForProject(it.id) ? '' : ' on'}`} aria-pressed={!offForProject(it.id)}
                    aria-label={(offForProject(it.id) ? tr('Turn on {0} for the project', [label(it)]) : tr('Turn off {0} for the project', [label(it)]))}
                    title={offForProject(it.id) ? tr("Off for everyone in the project: turn it on") : tr("On for the project: turn it off for everyone")}
                    onClick={() => toggleProject(it.id)}>{offForProject(it.id) ? tr("Off") : tr("On")}</button>
                ),
              });
            })}
            </div>
          </div>
        );
      })}
      {(shortcuts.length > 0 || data.canEdit) && (
        <div className="side-group" role="group" aria-label={tr("Shortcuts")}>
          {heading('shortcuts', 'Shortcuts')}
          <div id="side-shortcuts" className="side-group-items" hidden={collapsed('shortcuts')}>
          {shortcuts.filter((s) => editing || !hiddenForMe(s.sid)).map((s) => (editing
            ? row(s.sid, shortcuts.map((x) => x.sid), s.name, {
              removable: data.canEdit && <button type="button" className="icon-btn" aria-label={tr("Remove the shortcut {0}", [s.name])} onClick={() => saveProject({ shortcuts: data.project.shortcuts.filter((x) => x.id !== s.id) })}><Trash2 size={14} /></button>,
            })
            : <ShortcutLink key={s.id} shortcut={s} />))}
          {data.canEdit && !adding && <button type="button" className="side-link side-add" onClick={() => setAdding(true)}><span className="side-icon"><Plus size={17} /></span>{tr("Add shortcut")}</button>}
          {adding && <AddShortcut onCancel={() => setAdding(false)} onAdd={async (sc) => { if (await saveProject({ shortcuts: [...data.project.shortcuts, sc] })) setAdding(false); }} />}
          </div>
        </div>
      )}
      <div className="sidebar-heading">{tr("Settings")}</div>
      <SideLink to={`/projects/${key}/settings`} Icon={Settings}>{tr("Project settings")}</SideLink>
      <div className="side-foot">
        {editing ? (
          <>
            <button type="button" className="btn btn-primary btn-small" onClick={() => setEditing(false)}>{tr("Done")}</button>
            <button type="button" className="btn btn-subtle btn-small" onClick={() => savePersonal({ order: [], hidden: [], collapsed: [], expanded: [], starOrder: [] })}>{tr("Reset mine")}</button>
          </>
        ) : (
          <button type="button" className="side-link side-customize" onClick={() => setEditing(true)}><span className="side-icon"><SlidersHorizontal size={16} /></span>{tr("Customize sidebar")}</button>
        )}
      </div>
      {editing && <p className="muted small side-help">{tr("Order and hide items for yourself.")}{data.canEdit ? tr(" On and Off change them for everyone in the project.") : ''}</p>}
    </aside>
  );
}

function ProjectHead({ project, starred }) {
  return (
    <div className="sidebar-project">
      <ProjectAvatar project={project} size={32} />
      <div className="sidebar-project-text">
        <div className="sidebar-project-name" title={project.name}>{project.name}</div>
        <div className="muted small">{project.projectTypeKey === 'scrum' ? tr("Scrum project") : tr("Kanban project")}</div>
      </div>
      {starred !== undefined && <StarButton kind="project" id={project.key} name={project.name} starred={starred} />}
    </div>
  );
}

/**
 * Filters, as in Jira's sidebar: opens into the person's starred filters, the project's default filters (My open
 * issues, Reported by me…) and View all filters, the project's Filters page.
 */
function FiltersItem({ projectKey, open, onToggle, starred }) {
  const loc = useLocation();
  const here = `${loc.pathname}${loc.search}`;
  // filters have an icon (a star for starred ones); headings are small capitals with no icon; View all is an action
  const sub = (to, name, { title, icon: Icon = Filter, starredIcon = false, className = '' } = {}) => (
    <Link key={to} to={to} className={`side-link side-sub-link${className}${here === to ? ' active' : ''}`} aria-current={here === to ? 'page' : undefined} title={title ?? name}>
      <span className="side-sub-icon"><Icon size={13} fill={starredIcon ? 'currentColor' : 'none'} /></span>
      <span className="side-link-text">{name}</span>
    </Link>
  );
  return (
    <>
      <button type="button" className={`side-link side-expand${open ? ' open' : ''}`} aria-expanded={open} aria-controls="side-filters-list" onClick={onToggle}>
        <span className="side-icon"><Filter size={17} /></span>{tr("Filters")}
        <span className="side-expand-chevron">{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</span>
      </button>
      <Link to={`/projects/${projectKey}/filters`} className="side-link side-phone-only"><span className="side-icon"><Filter size={17} /></span>{tr("Filters")}</Link>
      <div id="side-filters-list" className="side-sub" hidden={!open} role="group" aria-label={tr("Filters")}>
        <div className="side-sub-heading" role="heading" aria-level={3}>{tr("Starred")}</div>
        {starred.length ? starred.map((f) => sub(f.url, f.name, { title: f.project && f.project.key !== projectKey ? `${f.name} · ${f.project.key}` : f.name, icon: Star, starredIcon: true, className: ' starred' }))
          : <p className="muted small side-sub-empty">{tr("Star a filter to see it here.")}</p>}
        <div className="side-sub-heading" role="heading" aria-level={3}>{tr("Default filters")}</div>
        {defaultFilters(projectKey).map((f) => sub(f.url, f.name, { title: f.jql }))}
        <div className="side-sub-sep" />
        {sub(`/projects/${projectKey}/filters`, tr('View all filters'), { icon: ArrowRight, className: ' side-sub-all' })}
      </div>
    </>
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
  const loc = useLocation();
  // the List is the project's issues; a filter opened there (default or saved) is highlighted under Filters instead
  const filtered = /\/issues$/.test(to) && /[?&](view|filter)=/.test(loc.search);
  return (
    <NavLink to={to} className={({ isActive }) => `side-link${isActive && !filtered ? ' active' : ''}`} aria-current={filtered ? 'false' : 'page'}>
      <span className="side-icon"><Icon size={17} /></span>{children}
    </NavLink>
  );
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
      <input aria-label={tr("Shortcut name")} placeholder={tr("Name, e.g. Repository")} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <input aria-label={tr("Shortcut address")} placeholder="https://… or /wiki/…" value={url} onChange={(e) => setUrl(e.target.value)} />
      <div className="btn-row">
        <button type="submit" className="btn btn-primary btn-small">{tr("Add")}</button>
        <button type="button" className="btn btn-subtle btn-small" onClick={onCancel}>{tr("Cancel")}</button>
      </div>
    </form>
  );
}
