import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import Layout from './components/Layout.jsx';
import CreateIssueModal from './components/CreateIssueModal.jsx';
import Login from './pages/Login.jsx';
import Setup from './pages/Setup.jsx';
import YourWork from './pages/YourWork.jsx';
import Projects from './pages/Projects.jsx';
import Board from './pages/Board.jsx';
import Backlog from './pages/Backlog.jsx';
import IssueNavigator from './pages/IssueNavigator.jsx';
import IssuePage from './pages/IssuePage.jsx';
import People from './pages/People.jsx';
import ProjectSettings from './pages/ProjectSettings.jsx';
import Reports from './pages/Reports.jsx';
import Filters from './pages/Filters.jsx';
import SprintReport from './pages/SprintReport.jsx';
import Dashboards from './pages/Dashboards.jsx';
import Admin from './pages/Admin.jsx';
import Profile from './pages/Profile.jsx';
import Insights from './pages/Insights.jsx';
import Whiteboards from './pages/Whiteboards.jsx';
import Tests from './pages/Tests.jsx';
const Docs = lazy(() => import('./pages/Docs.jsx')); // the editor is big: loaded when Docs opens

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

  const ctx = {
    user, setUser, ...meta, loadMeta, toast, version,
    refresh: () => setVersion((v) => v + 1),
    openCreate: (defaults = {}) => setCreateDefaults(defaults),
    logout: async () => {
      try { await api.logout(); } catch { /* ignore */ }
      // also end the co-bord session (whiteboards share this origin)
      fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      // and the test management one (SparkyTC, at /sparkytc)
      fetch('/sparkytc/logout', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' } }).catch(() => {});
      setToken(null); setUser(null);
    },
  };

  if (booting) return <div className="boot">Loading…</div>;

  return (
    <AppCtx.Provider value={ctx}>
      {!user ? (
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/setup" element={<Setup />} />
          <Route path="*" element={<RedirectToLogin />} />
        </Routes>
      ) : (
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Navigate to="/your-work" replace />} />
            <Route path="/login" element={<Navigate to="/your-work" replace />} />
            <Route path="/setup" element={<Navigate to="/your-work" replace />} />
            <Route path="/your-work" element={<YourWork />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:projectKey" element={<ProjectHome />} />
            <Route path="/projects/:projectKey/board" element={<Board />} />
            <Route path="/projects/:projectKey/backlog" element={<Backlog />} />
            <Route path="/projects/:projectKey/issues" element={<IssueNavigator scoped />} />
            <Route path="/projects/:projectKey/reports" element={<Reports />} />
            <Route path="/projects/:projectKey/reports/sprint" element={<SprintReport />} />
            <Route path="/whiteboards/*" element={<Whiteboards />} />
            <Route path="/tests/*" element={<Tests />} />
            <Route path="/wiki/*" element={<Suspense fallback={<div className="page"><div className="spinner" aria-label="Loading" /></div>}><Docs /></Suspense>} />
            <Route path="/insights" element={<Navigate to="/projects" replace />} />
            <Route path="/projects/:projectKey/insights" element={<Insights />} />
            <Route path="/dashboards" element={<Dashboards />} />
            <Route path="/dashboards/:dashboardId" element={<Dashboards />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/admin/:section" element={<Admin />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/projects/:projectKey/settings" element={<ProjectSettings />} />
            <Route path="/issues" element={<IssueNavigator />} />
            <Route path="/filters" element={<Filters />} />
            <Route path="/browse/:issueKey" element={<IssuePage />} />
            <Route path="/people" element={<People />} />
            <Route path="*" element={<div className="page"><h1>Page not found</h1></div>} />
          </Route>
        </Routes>
      )}
      {createDefaults && (
        <CreateIssueModal defaults={createDefaults} onClose={() => setCreateDefaults(null)}
          onCreated={(key) => { setCreateDefaults(null); toast(`Issue ${key} has been created.`, 'success'); ctx.refresh(); loadMeta(); }} />
      )}
      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.msg}</div>)}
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
  if (!p) return null;
  return <Navigate to={`/projects/${key}/${p.projectTypeKey === 'kanban' ? 'board' : 'backlog'}`} replace />;
}
