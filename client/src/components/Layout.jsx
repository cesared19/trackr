import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import {
  ChevronDown, Columns3, LayoutDashboard, LogOut, Menu, Monitor, Moon, BookOpen, FlaskConical, Package, PenTool, Search, Settings, Sun, UserRound, Users, X, Briefcase, Server,
} from 'lucide-react';
import { useApp } from '../App.jsx';
import { api, docsApi } from '../api.js';
import { useTheme } from '../lib/theme.js';
import SearchPalette from './SearchPalette.jsx';
import ProjectSidebar from './ProjectSidebar.jsx';
import { Avatar, Dropdown } from './ui.jsx';
import { tr } from '../i18n.js';


export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--primary)" />
      <path d="M9 10h14M16 10v13" stroke="white" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

const THEMES = [
  { value: 'light', get label() { return tr('Light'); }, Icon: Sun },
  { value: 'dark', get label() { return tr('Dark'); }, Icon: Moon },
  { value: 'system', get label() { return tr('System'); }, Icon: Monitor },
];

export function ThemeSwitch() {
  const [choice, setTheme] = useTheme();
  const { user, setUser } = useApp();
  // the choice is the person's: saved with them, so it follows them to other browsers and the apps
  const setChoice = (v) => { setTheme(v); if (user && v !== user.theme) { setUser({ ...user, theme: v }); api.updateUser(user.accountId, { theme: v }).catch(() => {}); } };
  return (
    <div role="radiogroup" aria-label={tr("Theme")} className="theme-switch">
      {THEMES.map(({ value, label, Icon }) => (
        <button key={value} type="button" role="radio" aria-checked={choice === value} title={label} onClick={() => setChoice(value)}>
          <Icon size={15} />
          <span className="sr-only">{label}</span>
        </button>
      ))}
    </div>
  );
}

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
      <input value={q} onChange={(e) => { setQ(e.target.value); setPalette(e.target.value); }} onFocus={() => setPalette(q)} placeholder={tr("Search (Ctrl+K)")} aria-label={tr("Search")} />
    </form>
  );

  return (
    <div className="app">
      {palette !== null && <SearchPalette initial={palette} jqlLink={jqlLink} onClose={() => { setPalette(null); setQ(''); }} />}
      <header className="topnav">
        <Link to={home} className="logo" aria-label={tr("Trackr home")}>
          <Logo />
          <span>{tr("Trackr")}</span>
        </Link>
        <nav className="topnav-links" aria-label={tr("Main")}>
          {can('yourWork') && <NavLink to="/your-work">{tr("Your work")}</NavLink>}
          {can('projects') && <Dropdown trigger={({ toggle, open }) => (
            <button className={`navbtn ${open || projectKey ? 'active' : ''}`} onClick={toggle} aria-haspopup="menu">
              {tr("Projects")} <ChevronDown size={14} />
            </button>
          )}>
            <div className="menu-heading">{tr("Recent projects")}</div>
            {projects.map((p) => (
              <Link key={p.key} data-close to={`/projects/${p.key}`} className="menu-item">
                <ProjectAvatar project={p} /> {p.name} <span className="muted">({p.key})</span>
              </Link>
            ))}
            <div className="menu-sep" />
            <Link data-close to="/projects" className="menu-item">{tr("View all projects")}</Link>
            {(can('filters') || can('dashboards') || can('whiteboards') || hasTests) && <div className="menu-heading">{tr("Across projects")}</div>}
            {can('filters') && <Link data-close to="/filters" className="menu-item">{tr("Filters")}</Link>}
            {can('filters') && <Link data-close to="/issues" className="menu-item">{tr("Search all issues")}</Link>}
            {can('dashboards') && <Link data-close to="/dashboards" className="menu-item">{tr("Dashboards")}</Link>}
            {can('whiteboards') && <Link data-close to="/whiteboards" className="menu-item">{tr("Whiteboards")}</Link>}
            {hasTests && <Link data-close to="/tests" className="menu-item">{tr("Tests")}</Link>}
          </Dropdown>}
          {can('docs') && <NavLink to="/wiki">{tr("Docs")}</NavLink>}
          {/* people without projects have no project sidebar: their tools stay up here */}
          {!can('projects') && can('dashboards') && <NavLink to="/dashboards">{tr("Dashboards")}</NavLink>}
          {!can('projects') && can('whiteboards') && <NavLink to="/whiteboards">{tr("Whiteboards")}</NavLink>}
          {!can('projects') && hasTests && <NavLink to="/tests">{tr("Tests")}</NavLink>}
          {hasStock && <NavLink to="/stock">{tr("Stock")}</NavLink>}
          {can('people') && <NavLink to="/people">{tr("People")}</NavLink>}
          {create && <button className="btn btn-primary" onClick={create}>{tr("Create")}</button>}
        </nav>
        <div className="topnav-right">
          {can('projects') && searchForm}
          <ThemeSwitch />
          {isAdmin && (
            <Dropdown className="gear-menu" align="right" trigger={({ toggle }) => (
              <button className="icon-btn" onClick={toggle} aria-label={tr("Settings")} title={tr("Settings")}><Settings size={18} /></button>
            )}>
              <div className="menu-heading">{tr("Settings")}</div>
              <Link data-close to="/admin/server" className="menu-item">{tr("Server settings")}</Link>
              <Link data-close to="/admin/webhooks" className="menu-item">{tr("Webhooks & integrations")}</Link>
              <Link data-close to="/admin/email" className="menu-item">{tr("Email notifications")}</Link>
              <Link data-close to="/admin/incoming-email" className="menu-item">{tr("Incoming email")}</Link>
              <Link data-close to="/admin/delivery" className="menu-item">{tr("Delivery log")}</Link>
              <Link data-close to="/admin/user-types" className="menu-item">{tr("User types")}</Link>
              <Link data-close to="/admin/groups" className="menu-item">{tr("Groups and teams")}</Link>
              <Link data-close to="/admin/sign-in" className="menu-item">{tr("Sign-in and SSO")}</Link>
              <Link data-close to="/people" className="menu-item">{tr("User management")}</Link>
            </Dropdown>
          )}
          <Dropdown align="right" trigger={({ toggle }) => (
            <button className="avatar-btn" onClick={toggle} aria-label={tr("Account")}><Avatar user={user} size={30} /></button>
          )}>
            <div className="menu-heading">{user.displayName}<div className="muted small">{user.emailAddress}</div></div>
            <Link data-close to="/profile" className="menu-item"><UserRound size={16} /> {tr("Profile, notifications & API tokens")}</Link>
            {changeServer && <button data-close className="menu-item" onClick={changeServer}><Server size={16} /> {tr("Change server")}</button>}
            <button data-close className="menu-item" onClick={logout}><LogOut size={16} /> {tr("Sign out")}</button>
          </Dropdown>
          <button type="button" className="icon-btn menu-toggle" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen} aria-label={tr("Menu")}>
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
        {menuOpen && (
          <div className="mobile-menu">
            {can('projects') && searchForm}
            {can('yourWork') && <NavLink to="/your-work"><Briefcase size={17} /> {tr("Your work")}</NavLink>}
            {can('projects') && <NavLink to="/projects" end><Columns3 size={17} /> {tr("Projects")}</NavLink>}
            {can('filters') && <NavLink to="/issues"><Search size={17} /> {tr("Issues & filters")}</NavLink>}
            {can('dashboards') && <NavLink to="/dashboards"><LayoutDashboard size={17} /> {tr("Dashboards")}</NavLink>}
            {can('docs') && <NavLink to="/wiki"><BookOpen size={17} /> {tr("Docs")}</NavLink>}
            {can('whiteboards') && <NavLink to="/whiteboards"><PenTool size={17} /> {tr("Whiteboards")}</NavLink>}
            {hasTests && <NavLink to="/tests"><FlaskConical size={17} /> {tr("Tests")}</NavLink>}
            {hasStock && <NavLink to="/stock"><Package size={17} /> {tr("Stock")}</NavLink>}
            {can('people') && <NavLink to="/people"><Users size={17} /> {tr("People")}</NavLink>}
            {isAdmin && <NavLink to="/admin/server"><Settings size={17} /> {tr("Settings")}</NavLink>}
            {create && <button className="btn btn-primary" style={{ marginTop: 8 }} onClick={() => { setMenuOpen(false); create(); }}>{tr("Create issue")}</button>}
            <div className="mobile-foot">
              <ThemeSwitch />
              {changeServer && <button className="btn btn-subtle" onClick={changeServer}><Server size={16} /> {tr("Server")}</button>}
              <button className="btn btn-subtle" onClick={logout}><LogOut size={16} /> {tr("Sign out")}</button>
            </div>
          </div>
        )}
      </header>
      <div className="body">
        {project && <ProjectSidebar key={project.key} project={project} />}
        <main className="main"><Suspense fallback={<div className="page"><div className="spinner" aria-label={tr("Loading")} /></div>}><Outlet /></Suspense></main>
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
