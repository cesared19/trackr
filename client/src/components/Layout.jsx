import { useState } from 'react';
import { Link, NavLink, Outlet, useMatch, useNavigate } from 'react-router-dom';
import { useApp } from '../App.jsx';
import { Avatar, Dropdown } from './ui.jsx';

export default function Layout() {
  const { user, projects, openCreate, logout } = useApp();
  const nav = useNavigate();
  const projectMatch = useMatch('/projects/:projectKey/*');
  const projectKey = projectMatch?.params.projectKey;
  const project = projects.find((p) => p.key === projectKey);
  const [q, setQ] = useState('');

  const onSearch = (e) => {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    if (/^[A-Za-z][A-Za-z0-9]*-\d+$/.test(term)) nav(`/browse/${term.toUpperCase()}`);
    else nav(`/issues?jql=${encodeURIComponent(`text ~ "${term.replace(/"/g, '\\"')}" ORDER BY updated DESC`)}`);
    setQ('');
  };

  return (
    <div className="app">
      <header className="topnav">
        <Link to="/your-work" className="logo" aria-label="Home">
          <svg width="24" height="24" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#4c3fd1" /><path d="M9 10h14M16 10v13" stroke="white" strokeWidth="3.5" strokeLinecap="round" /></svg>
          <span>Trackr</span>
        </Link>
        <nav className="topnav-links">
          <NavLink to="/your-work">Your work</NavLink>
          <Dropdown trigger={({ toggle, open }) => (
            <button className={`navbtn ${open || projectKey ? 'active' : ''}`} onClick={toggle}>Projects ▾</button>
          )}>
            <div className="menu-heading">Recent projects</div>
            {projects.map((p) => (
              <Link key={p.key} data-close to={`/projects/${p.key}`} className="menu-item">
                <ProjectAvatar project={p} /> {p.name} <span className="muted">({p.key})</span>
              </Link>
            ))}
            <div className="menu-sep" />
            <Link data-close to="/projects" className="menu-item">View all projects</Link>
          </Dropdown>
          <Dropdown trigger={({ toggle, open }) => <button className={`navbtn ${open ? 'active' : ''}`} onClick={toggle}>Filters ▾</button>}>
            <Link data-close to="/issues?jql=assignee%20%3D%20currentUser()%20AND%20resolution%20%3D%20Unresolved%20ORDER%20BY%20updated%20DESC" className="menu-item">My open issues</Link>
            <Link data-close to="/issues?jql=reporter%20%3D%20currentUser()%20ORDER%20BY%20created%20DESC" className="menu-item">Reported by me</Link>
            <Link data-close to="/issues?jql=ORDER%20BY%20updated%20DESC" className="menu-item">All issues</Link>
            <Link data-close to="/issues?jql=updated%20%3E%3D%20-1w%20ORDER%20BY%20updated%20DESC" className="menu-item">Updated recently</Link>
            <div className="menu-sep" />
            <Link data-close to="/issues" className="menu-item">Advanced issue search</Link>
            <Link data-close to="/filters" className="menu-item">View all filters</Link>
          </Dropdown>
          <NavLink to="/dashboards">Dashboards</NavLink>
          <NavLink to="/people">People</NavLink>
          <button className="btn btn-primary" onClick={() => openCreate(project ? { project: project.key } : {})}>Create</button>
        </nav>
        <form className="topnav-search" onSubmit={onSearch}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search (text or issue key)" aria-label="Search" />
        </form>
        {user.role === 'admin' && (
          <Dropdown align="right" trigger={({ toggle }) => <button className="icon-btn gear" onClick={toggle} aria-label="Settings" title="Settings">⚙</button>}>
            <div className="menu-heading">Settings</div>
            <Link data-close to="/admin/webhooks" className="menu-item">Webhooks & integrations</Link>
            <Link data-close to="/admin/email" className="menu-item">Email notifications</Link>
            <Link data-close to="/admin/delivery" className="menu-item">Delivery log</Link>
            <Link data-close to="/people" className="menu-item">User management</Link>
          </Dropdown>
        )}
        <Dropdown align="right" trigger={({ toggle }) => (
          <button className="avatar-btn" onClick={toggle} aria-label="Account"><Avatar user={user} size={30} /></button>
        )}>
          <div className="menu-heading">{user.displayName}<div className="muted small">{user.emailAddress}</div></div>
          <Link data-close to="/profile" className="menu-item">Profile, notifications & API tokens</Link>
          <button data-close className="menu-item" onClick={logout}>Log out</button>
        </Dropdown>
      </header>
      <div className="body">
        {project && (
          <aside className="sidebar">
            <div className="sidebar-project">
              <ProjectAvatar project={project} size={32} />
              <div>
                <div className="sidebar-project-name">{project.name}</div>
                <div className="muted small">{project.projectTypeKey === 'scrum' ? 'Software project · Scrum' : 'Software project · Kanban'}</div>
              </div>
            </div>
            <div className="sidebar-heading">Planning</div>
            {project.projectTypeKey === 'scrum' && <SideLink to={`/projects/${project.key}/backlog`} icon="☰">Backlog</SideLink>}
            <SideLink to={`/projects/${project.key}/board`} icon="▦">{project.projectTypeKey === 'scrum' ? 'Active sprint' : 'Kanban board'}</SideLink>
            <SideLink to={`/projects/${project.key}/reports`} icon="📈">Reports</SideLink>
            <SideLink to={`/projects/${project.key}/issues`} icon="≡">Issues</SideLink>
            <div className="sidebar-heading">Settings</div>
            <SideLink to={`/projects/${project.key}/settings`} icon="⚙">Project settings</SideLink>
          </aside>
        )}
        <main className="main"><Outlet /></main>
      </div>
    </div>
  );
}

function SideLink({ to, icon, children }) {
  return <NavLink to={to} className="side-link"><span className="side-icon">{icon}</span>{children}</NavLink>;
}

export function ProjectAvatar({ project, size = 20 }) {
  const hue = [...project.key].reduce((a, c) => a + c.charCodeAt(0) * 37, 0) % 360;
  return (
    <span className="project-avatar" style={{ width: size, height: size, background: `hsl(${hue} 60% 50%)`, fontSize: size * 0.45 }}>
      {project.key.slice(0, 2)}
    </span>
  );
}
