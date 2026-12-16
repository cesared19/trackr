import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import {
  BarChart3, ChartGantt, ChevronDown, Columns3, Gauge, Kanban, LayoutDashboard, ListTodo, LogOut, Menu, Monitor, Moon,
  BookOpen, FlaskConical, Package, PenTool, Search, Settings, Star, Sun, UserRound, Users, X, Rows3, Briefcase, Server,
} from 'lucide-react';
import { useApp } from '../App.jsx';
import { api, docsApi } from '../api.js';
import { useTheme } from '../lib/theme.js';
import SearchPalette from './SearchPalette.jsx';
import { Avatar, Dropdown } from './ui.jsx';

/** Your starred filters, at the top of the Filters menu (loaded each time it opens). */
function StarredFilters() {
  const [list, setList] = useState(null);
  useEffect(() => { api.starredFilters().then(setList).catch(() => setList([])); }, []);
  if (!list?.length) return null;
  return (
    <>
      <div className="menu-heading">Starred filters</div>
      {list.slice(0, 12).map((f) => (
        <Link key={f.id} data-close to={`/issues?jql=${encodeURIComponent(f.jql)}&filter=${f.id}`} className="menu-item">
          <Star size={14} fill="currentColor" className="star-icon" /> {f.name}
        </Link>
      ))}
      <div className="menu-sep" />
    </>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--primary)" />
      <path d="M9 10h14M16 10v13" stroke="white" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

const THEMES = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

export function ThemeSwitch() {
  const [choice, setChoice] = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className="theme-switch">
      {THEMES.map(({ value, label, Icon }) => (
        <button key={value} type="button" role="radio" aria-checked={choice === value} title={label} onClick={() => setChoice(value)}>
          <Icon size={15} />
          <span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
}

const FILTERS = [
  ['My open issues', 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC'],
  ['Reported by me', 'reporter = currentUser() ORDER BY created DESC'],
  ['All issues', 'ORDER BY updated DESC'],
  ['Updated recently', 'updated >= -1w ORDER BY updated DESC'],
];
const jqlLink = (jql) => `/issues?jql=${encodeURIComponent(jql)}`;

// Inside the desktop app (Electron preload) or the iOS/Android app (Capacitor): offer to switch servers.
function nativeChangeServer() {
  if (window.trackrNative?.changeServer) return () => window.trackrNative.changeServer();
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.()) {
    const local = cap.getPlatform() === 'ios' ? 'capacitor://localhost' : 'https://localhost';
    return () => { window.location.href = `${local}/?change=1`; };
  }
  return null;
}

export default function Layout() {
  const { user, projects, openCreate, logout, can, home } = useApp();
  const nav = useNavigate();
  const location = useLocation();
  const projectMatch = useMatch('/projects/:projectKey/*');
  const projectKey = projectMatch?.params.projectKey;
  const project = projects.find((p) => p.key === projectKey);
  const [q, setQ] = useState('');
  const [palette, setPalette] = useState(null); // the search palette, with what was typed so far
  // Ctrl+K / ⌘K opens it from anywhere
  useEffect(() => {
    const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => (p === null ? '' : p)); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  // Tests (SparkyTC) shows when this server runs it (or is starting it)
  const [hasTests, setHasTests] = useState(false);
  useEffect(() => { if (can('tests')) api.sparkyConfig().then((c) => setHasTests(c.status !== 'off'), () => {}); }, [can]);
  // Stock (SparkStock) likewise; it runs with Tests
  const [hasStock, setHasStock] = useState(false);
  useEffect(() => { if (can('stock')) api.stockConfig().then((c) => setHasStock(c.status !== 'off'), () => {}); }, [can]);
  const isAdmin = user.role === 'admin';
  const changeServer = nativeChangeServer();

  useEffect(() => setMenuOpen(false), [location.pathname, location.search]);
  // the Docs space linked to the open project, for its sidebar
  const [docSpaces, setDocSpaces] = useState(null);
  useEffect(() => { if (projectKey && !docSpaces && can('docs')) docsApi.spaces().then(setDocSpaces).catch(() => setDocSpaces([])); }, [projectKey, docSpaces]);
  const projectSpace = docSpaces?.find((s) => s.project?.key === projectKey);

  const onSearch = (e) => {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    if (/^[A-Za-z][A-Za-z0-9]*-\d+$/.test(term)) nav(`/browse/${term.toUpperCase()}`);
    else nav(jqlLink(`text ~ "${term.replace(/"/g, '\\"')}" ORDER BY updated DESC`));
    setQ('');
  };
  const create = openCreate && (() => openCreate(project ? { project: project.key } : {}));
  const searchForm = (
    <form className="topnav-search" onSubmit={onSearch} role="search">
      <Search size={15} />
      <input value={q} onChange={(e) => { setQ(e.target.value); setPalette(e.target.value); }} onFocus={() => setPalette(q)} placeholder="Search everything (Ctrl+K)" aria-label="Search" />
    </form>
  );

  return (
    <div className="app">
      {palette !== null && <SearchPalette initial={palette} jqlLink={jqlLink} onClose={() => { setPalette(null); setQ(''); }} />}
      <header className="topnav">
        <Link to={home} className="logo" aria-label="Trackr home">
          <Logo />
          <span>Trackr</span>
        </Link>
        <nav className="topnav-links" aria-label="Main">
          {can('yourWork') && <NavLink to="/your-work">Your work</NavLink>}
          {can('projects') && <Dropdown trigger={({ toggle, open }) => (
            <button className={`navbtn ${open || projectKey ? 'active' : ''}`} onClick={toggle} aria-haspopup="menu">
              Projects <ChevronDown size={14} />
            </button>
          )}>
            <div className="menu-heading">Recent projects</div>
            {projects.map((p) => (
              <Link key={p.key} data-close to={`/projects/${p.key}`} className="menu-item">
                <ProjectAvatar project={p} /> {p.name} <span className="muted">({p.key})</span>
              </Link>
            ))}
            <div className="menu-sep" />
            <Link data-close to="/projects" className="menu-item">View all projects</Link>
          </Dropdown>}
          {can('filters') && <Dropdown trigger={({ toggle, open }) => (
            <button className={`navbtn ${open ? 'active' : ''}`} onClick={toggle} aria-haspopup="menu">
              Filters <ChevronDown size={14} />
            </button>
          )}>
            <StarredFilters />
            <div className="menu-heading">Default filters</div>
            {FILTERS.map(([label, jql]) => <Link key={label} data-close to={jqlLink(jql)} className="menu-item">{label}</Link>)}
            <div className="menu-sep" />
            <Link data-close to="/issues" className="menu-item">Advanced issue search</Link>
            <Link data-close to="/filters" className="menu-item">View all filters</Link>
          </Dropdown>}
          {can('dashboards') && <NavLink to="/dashboards">Dashboards</NavLink>}
          {can('docs') && <NavLink to="/wiki">Docs</NavLink>}
          {can('whiteboards') && <NavLink to="/whiteboards">Whiteboards</NavLink>}
          {hasTests && <NavLink to="/tests">Tests</NavLink>}
          {hasStock && <NavLink to="/stock">Stock</NavLink>}
          {can('people') && <NavLink to="/people">People</NavLink>}
          {create && <button className="btn btn-primary" onClick={create}>Create</button>}
        </nav>
        <div className="topnav-right">
          {can('projects') && searchForm}
          <ThemeSwitch />
          {isAdmin && (
            <Dropdown className="gear-menu" align="right" trigger={({ toggle }) => (
              <button className="icon-btn" onClick={toggle} aria-label="Settings" title="Settings"><Settings size={18} /></button>
            )}>
              <div className="menu-heading">Settings</div>
              <Link data-close to="/admin/server" className="menu-item">Server settings</Link>
              <Link data-close to="/admin/webhooks" className="menu-item">Webhooks & integrations</Link>
              <Link data-close to="/admin/email" className="menu-item">Email notifications</Link>
              <Link data-close to="/admin/incoming-email" className="menu-item">Incoming email</Link>
              <Link data-close to="/admin/delivery" className="menu-item">Delivery log</Link>
              <Link data-close to="/admin/user-types" className="menu-item">User types</Link>
              <Link data-close to="/admin/groups" className="menu-item">Groups and teams</Link>
              <Link data-close to="/admin/sign-in" className="menu-item">Sign-in and SSO</Link>
              <Link data-close to="/people" className="menu-item">User management</Link>
            </Dropdown>
          )}
          <Dropdown align="right" trigger={({ toggle }) => (
            <button className="avatar-btn" onClick={toggle} aria-label="Account"><Avatar user={user} size={30} /></button>
          )}>
            <div className="menu-heading">{user.displayName}<div className="muted small">{user.emailAddress}</div></div>
            <Link data-close to="/profile" className="menu-item"><UserRound size={16} /> Profile, notifications & API tokens</Link>
            {changeServer && <button data-close className="menu-item" onClick={changeServer}><Server size={16} /> Change server</button>}
            <button data-close className="menu-item" onClick={logout}><LogOut size={16} /> Sign out</button>
          </Dropdown>
          <button type="button" className="icon-btn menu-toggle" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} aria-label="Menu">
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
        {menuOpen && (
          <div className="mobile-menu">
            {can('projects') && searchForm}
            {can('yourWork') && <NavLink to="/your-work"><Briefcase size={17} /> Your work</NavLink>}
            {can('projects') && <NavLink to="/projects" end><Columns3 size={17} /> Projects</NavLink>}
            {can('filters') && <NavLink to="/issues"><Search size={17} /> Issues & filters</NavLink>}
            {can('dashboards') && <NavLink to="/dashboards"><LayoutDashboard size={17} /> Dashboards</NavLink>}
            {can('docs') && <NavLink to="/wiki"><BookOpen size={17} /> Docs</NavLink>}
            {can('whiteboards') && <NavLink to="/whiteboards"><PenTool size={17} /> Whiteboards</NavLink>}
            {hasTests && <NavLink to="/tests"><FlaskConical size={17} /> Tests</NavLink>}
            {hasStock && <NavLink to="/stock"><Package size={17} /> Stock</NavLink>}
            {can('people') && <NavLink to="/people"><Users size={17} /> People</NavLink>}
            {isAdmin && <NavLink to="/admin/server"><Settings size={17} /> Settings</NavLink>}
            {create && <button className="btn btn-primary" style={{ marginTop: 8 }} onClick={() => { setMenuOpen(false); create(); }}>Create issue</button>}
            <div className="mobile-foot">
              <ThemeSwitch />
              {changeServer && <button className="btn btn-subtle" onClick={changeServer}><Server size={16} /> Server</button>}
              <button className="btn btn-subtle" onClick={logout}><LogOut size={16} /> Sign out</button>
            </div>
          </div>
        )}
      </header>
      <div className="body">
        {project && (
          <aside className="sidebar" aria-label="Project">
            <div className="sidebar-project">
              <ProjectAvatar project={project} size={32} />
              <div>
                <div className="sidebar-project-name">{project.name}</div>
                <div className="muted small">{project.projectTypeKey === 'scrum' ? 'Software project · Scrum' : 'Software project · Kanban'}</div>
              </div>
            </div>
            <div className="sidebar-heading">Planning</div>
            {can('boards') && <SideLink to={`/projects/${project.key}/timeline`} Icon={ChartGantt}>Timeline</SideLink>}
            {can('boards') && project.projectTypeKey === 'scrum' && <SideLink to={`/projects/${project.key}/backlog`} Icon={ListTodo}>Backlog</SideLink>}
            {can('boards') && <SideLink to={`/projects/${project.key}/board`} Icon={Kanban}>{project.projectTypeKey === 'scrum' ? 'Active sprint' : 'Kanban board'}</SideLink>}
            {can('reports') && <SideLink to={`/projects/${project.key}/reports`} Icon={BarChart3}>Reports</SideLink>}
            {can('insights') && <SideLink to={`/projects/${project.key}/insights`} Icon={Gauge}>Insights</SideLink>}
            <SideLink to={`/projects/${project.key}/issues`} Icon={Rows3}>Issues</SideLink>
            {projectSpace && <SideLink to={`/wiki/spaces/${projectSpace.key}/overview`} Icon={BookOpen}>Docs</SideLink>}
            <div className="sidebar-heading">Settings</div>
            <SideLink to={`/projects/${project.key}/settings`} Icon={Settings}>Project settings</SideLink>
          </aside>
        )}
        <main className="main"><Suspense fallback={<div className="page"><div className="spinner" aria-label="Loading" /></div>}><Outlet /></Suspense></main>
      </div>
    </div>
  );
}

function SideLink({ to, Icon, children }) {
  return <NavLink to={to} className="side-link"><span className="side-icon"><Icon size={17} /></span>{children}</NavLink>;
}

export function ProjectAvatar({ project, size = 20 }) {
  const hue = [...project.key].reduce((a, c) => a + c.charCodeAt(0) * 37, 0) % 360;
  return (
    <span className="project-avatar" style={{ width: size, height: size, background: `hsl(${hue} 60% 50%)`, fontSize: size * 0.45 }}>
      {project.key.slice(0, 2)}
    </span>
  );
}
