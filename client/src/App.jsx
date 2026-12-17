import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, Route, Routes, matchPath, useLocation } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import { getLang, setLanguage, trm } from './i18n.js';
import { readTheme, setThemeChoice } from './lib/theme.js';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import { tr } from './i18n.js';
const Invite = lazy(() => import('./pages/Invite.jsx'));

// Every page is its own download, fetched the first time someone opens it; the routes of parts a person's user type
// doesn't include aren't even registered, so their code is never loaded.
const Setup = lazy(() => import('./pages/Setup.jsx')); // first run only
const CreateIssueModal = lazy(() => import('./components/CreateIssueModal.jsx'));
const YourWork = lazy(() => import('./pages/YourWork.jsx'));
const Projects = lazy(() => import('./pages/Projects.jsx'));
const Board = lazy(() => import('./pages/Board.jsx'));
const Backlog = lazy(() => import('./pages/Backlog.jsx'));
const IssueNavigator = lazy(() => import('./pages/IssueNavigator.jsx'));
const IssuePage = lazy(() => import('./pages/IssuePage.jsx'));
const People = lazy(() => import('./pages/People.jsx'));
const ProjectSettings = lazy(() => import('./pages/ProjectSettings.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Timeline = lazy(() => import('./pages/Timeline.jsx'));
const ProjectSummary = lazy(() => import('./pages/ProjectPages.jsx').then((m) => ({ default: m.ProjectSummary })));
const ProjectCalendar = lazy(() => import('./pages/ProjectPages.jsx').then((m) => ({ default: m.ProjectCalendar })));
const ProjectReleases = lazy(() => import('./pages/ProjectPages.jsx').then((m) => ({ default: m.ProjectReleases })));
const ProjectComponents = lazy(() => import('./pages/ProjectPages.jsx').then((m) => ({ default: m.ProjectComponents })));
const ProjectFilters = lazy(() => import('./pages/ProjectPages.jsx').then((m) => ({ default: m.ProjectFilters })));
const ProjectTool = lazy(() => import('./pages/ProjectPages.jsx').then((m) => ({ default: m.ProjectTool })));
const ProjectDocs = lazy(() => import('./pages/ProjectPages.jsx').then((m) => ({ default: m.ProjectDocs })));
const Filters = lazy(() => import('./pages/Filters.jsx'));
const SprintReport = lazy(() => import('./pages/SprintReport.jsx'));
const Dashboards = lazy(() => import('./pages/Dashboards.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const Profile = lazy(() => import('./pages/Profile.jsx'));
const Insights = lazy(() => import('./pages/Insights.jsx'));
const Whiteboards = lazy(() => import('./pages/Whiteboards.jsx'));
const Tests = lazy(() => import('./pages/Tests.jsx'));
const Stock = lazy(() => import('./pages/Stock.jsx'));
const Docs = lazy(() => import('./pages/Docs.jsx'));

/** Each route and the part of Trackr (user type feature) it belongs to; null: everyone. */
const ROUTES = [
  ['/your-work', 'yourWork', <YourWork />],
  ['/projects', 'projects', <Projects />],
  ['/projects/:projectKey', 'projects', <ProjectHome />],
  ['/projects/:projectKey/board', 'boards', <Board />],
  ['/projects/:projectKey/backlog', 'boards', <Backlog />],
  ['/projects/:projectKey/timeline', 'boards', <Timeline />],
  ['/projects/:projectKey/summary', 'projects', <ProjectSummary />],
  ['/projects/:projectKey/calendar', 'projects', <ProjectCalendar />],
  ['/projects/:projectKey/releases', 'projects', <ProjectReleases />],
  ['/projects/:projectKey/components', 'projects', <ProjectComponents />],
  ['/projects/:projectKey/filters', 'filters', <ProjectFilters />],
  ['/projects/:projectKey/dashboards', 'dashboards', <Dashboards />],
  ['/projects/:projectKey/dashboards/:dashboardId', 'dashboards', <Dashboards />],
  ['/projects/:projectKey/docs', 'docs', <ProjectDocs />],
  ['/projects/:projectKey/whiteboards', 'whiteboards', <ProjectTool tool="whiteboards" />],
  ['/projects/:projectKey/tests', 'tests', <ProjectTool tool="tests" />],
  ['/projects/:projectKey/issues', 'projects', <IssueNavigator scoped />],
  ['/projects/:projectKey/reports', 'reports', <Reports />],
  ['/projects/:projectKey/reports/sprint', 'reports', <SprintReport />],
  ['/projects/:projectKey/insights', 'insights', <Insights />],
  ['/projects/:projectKey/settings', 'projects', <ProjectSettings />],
  ['/browse/:issueKey', 'projects', <IssuePage />],
  ['/issues', 'filters', <IssueNavigator />],
  ['/filters', 'filters', <Filters />],
  ['/whiteboards/*', 'whiteboards', <Whiteboards />],
  ['/tests/*', 'tests', <Tests />],
  ['/stock/*', 'stock', <Stock />],
  ['/wiki/*', 'docs', <Docs />],
  ['/dashboards', 'dashboards', <Dashboards />],
  ['/dashboards/:dashboardId', 'dashboards', <Dashboards />],
  ['/people', 'people', <People />],
  ['/profile', null, <Profile />],
  ['/profile/:section', null, <Profile />],
];
/** Where someone lands: the first of these they have. */
const HOMES = [['yourWork', '/your-work'], ['projects', '/projects'], ['docs', '/wiki'], ['whiteboards', '/whiteboards'], ['tests', '/tests'], ['stock', '/stock'], ['dashboards', '/dashboards'], ['people', '/people']];

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(!!getToken());
  const [meta, setMeta] = useState({ users: [], statuses: [], projects: [] });
  const [createDefaults, setCreateDefaults] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [version, setVersion] = useState(0); // bump to make pages refetch after global changes

  const toast = useCallback((msg, kind = 'info') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);

  const loadMeta = useCallback(async () => {
    const [users, statuses, projects] = await Promise.all([api.users(), api.statuses(), api.projects()]);
    setMeta({ users, statuses, projects });
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    api.myself().then(setUser).catch(() => setToken(null)).finally(() => setBooting(false));
  }, []);
  useEffect(() => { if (user) loadMeta(); }, [user, loadMeta]);
  useEffect(() => {
    const onLogout = () => setUser(null);
    window.addEventListener('trackr:logout', onLogout);
    return () => window.removeEventListener('trackr:logout', onLogout);
  }, []);

  // the person's language (Profile → Language), for the parts that have more than one: Insights reads it from here,
  // Stock (served by Trackr on the same address) from this cookie
  const language = user?.language ?? 'en';
  useEffect(() => {
    if (!user) return;
    document.cookie = `trackr_lang=${language}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    // the person's theme: theirs wherever they sign in (a choice made in this browser before themes were saved is kept)
    if (user.theme === 'system' && readTheme() !== 'system') api.updateUser(user.accountId, { theme: readTheme() }).then(() => setUser((u) => ({ ...u, theme: readTheme() })), () => {});
    else if (user.theme && user.theme !== readTheme()) setThemeChoice(user.theme);
    // another language: remember it and start again in it (text in Trackr's code is worked out as it loads)
    if (language !== getLang()) setLanguage(language).then(() => window.location.reload(), () => {});
  }, [user, language]);

  // the parts of Trackr this person has (their user type); a server without user types gives everything
  const features = useMemo(() => (user?.features ? new Set(user.features) : null), [user]);
  const can = useCallback((key) => !key || !features || features.has(key), [features]);
  const home = HOMES.find(([k]) => can(k))?.[1] ?? '/profile';
  // an admin may change someone's user type while they work: pick it up when they come back to the tab
  useEffect(() => {
    if (!user) return undefined;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      api.myself().then((me) => { if (JSON.stringify(me.features) !== JSON.stringify(user.features) || me.language !== user.language) setUser(me); }).catch(() => {});
      loadMeta?.().catch?.(() => {}); // project access may have changed too
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [user]);

  const ctx = {
    user, setUser, ...meta, loadMeta, toast, version, can, home,
    refresh: () => setVersion((v) => v + 1),
    // null when this person may not create issues: callers hide their Create buttons
    // (and in no project where they can work, per its access and their role)
    openCreate: can('createIssues') && (meta.projects ?? []).some((p) => (p.myPermissions?.createIssues ?? p.myPermissions?.work) !== false)
      ? (defaults = {}) => setCreateDefaults(defaults) : null,
    logout: async () => {
      try { await api.logout(); } catch { /* ignore */ }
      // also end the co-bord session (whiteboards share this origin)
      fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      // and the test management one (SparkyTC, at /sparkytc)
      fetch('/sparkytc/logout', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' } }).catch(() => {});
      setToken(null); setUser(null);
    },
  };

  if (booting) return <div className="boot">{tr("Loading…")}</div>;

  return (
    <AppCtx.Provider value={ctx}>
      {!user ? (
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/invite/:token" element={<Suspense fallback={<div className="boot">{tr("Loading…")}</div>}><Invite /></Suspense>} />
          <Route path="/setup" element={<Suspense fallback={<div className="boot">{tr("Loading…")}</div>}><Setup /></Suspense>} />
          <Route path="*" element={<RedirectToLogin />} />
        </Routes>
      ) : (
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Navigate to={home} replace />} />
            {/* back from single sign-on while already signed in (another tab): finish it, which may switch account */}
            <Route path="/login" element={new URLSearchParams(window.location.search).has('sso') ? <Login /> : <Navigate to={home} replace />} />
            <Route path="/setup" element={<Navigate to={home} replace />} />
            <Route path="/invite/:token" element={<Invite />} />
            <Route path="/insights" element={<Navigate to="/projects" replace />} />
            {ROUTES.filter(([, feature]) => can(feature)).map(([path, , element]) => <Route key={path} path={path} element={element} />)}
            {user.role === 'admin' && <Route path="/admin" element={<Admin />} />}
            {user.role === 'admin' && <Route path="/admin/:section" element={<Admin />} />}
            <Route path="*" element={<NotHere />} />
          </Route>
        </Routes>
      )}
      {createDefaults && ctx.openCreate && (
        <Suspense fallback={null}><CreateIssueModal defaults={createDefaults} onClose={() => setCreateDefaults(null)}
          onCreated={(key) => { setCreateDefaults(null); toast(tr("Issue {0} has been created.", [key]), 'success'); ctx.refresh(); loadMeta(); }} /></Suspense>
      )}
      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{trm(t.msg)}</div>)}
      </div>
    </AppCtx.Provider>
  );
}

function RedirectToLogin() {
  const loc = useLocation();
  return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
}

function ProjectHome() {
  const { projects } = useApp();
  const key = useLocation().pathname.split('/')[2];
  const p = projects.find((x) => x.key === key);
  const { can } = useApp();
  if (!p) return null;
  if (!can('boards')) return <Navigate to={`/projects/${key}/issues`} replace />;
  return <Navigate to={`/projects/${key}/${p.projectTypeKey === 'kanban' ? 'board' : 'backlog'}`} replace />;
}

/** An address that isn't here: either no such page, or a part of Trackr this person's user type leaves out. */
function NotHere() {
  const { home } = useApp();
  const { pathname } = useLocation();
  const elsewhere = ROUTES.some(([path]) => matchPath(path, pathname)) || pathname.startsWith('/admin');
  return (
    <div className="page">
      <h1>{elsewhere ? tr("This isn't part of your Trackr") : tr("Page not found")}</h1>
      {elsewhere && <p className="muted">{tr("Your user type doesn't include it. An administrator can change that in People.")}</p>}
      <p><Link to={home}>{tr("Go to your start page")}</Link></p>
    </div>
  );
}
