import { useState } from 'react';
import { Lock, Eye } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ProjectAvatar } from '../components/Layout.jsx';
import { Avatar, ErrorBanner, Modal, UserSelect } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { tr } from '../i18n.js';

export default function Projects() {
  const { projects, loadMeta, user, toast } = useApp();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const shown = projects.filter((p) => `${p.name} ${p.key}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page">
      <div className="page-head">
        <h1>{tr("Projects")}</h1>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>{tr("Create project")}</button>
      </div>
      <input className="search-input" placeholder={tr("Search projects")} value={q} onChange={(e) => setQ(e.target.value)} />
      <table className="table">
        <thead><tr><th>{tr("Name")}</th><th>{tr("Key")}</th><th>{tr("Type")}</th><th>{tr("Access")}</th><th>{tr("Lead")}</th><th>{tr("Open issues")}</th><th /></tr></thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.key}>
              <td><Link to={`/projects/${p.key}`} className="cell-link"><ProjectAvatar project={p} /> {p.name}</Link></td>
              <td>{p.key}</td>
              <td>{p.projectTypeKey === 'scrum' ? tr("Team-managed · Scrum") : tr("Team-managed · Kanban")}</td>
              <td><AccessBadge project={p} /></td>
              <td><span className="cell-user"><Avatar user={p.lead} size={20} /> {p.lead?.displayName ?? '—'}</span></td>
              <td>{p.openIssueCount}</td>
              <td>{p.myPermissions?.admin !== false && <Link to={`/projects/${p.key}/settings`}>{tr("Settings")}</Link>}</td>
            </tr>
          ))}
          {!shown.length && <tr><td colSpan={7} className="muted empty">{tr("No projects found.")}</td></tr>}
        </tbody>
      </table>
      {creating && <CreateProject user={user} onClose={() => setCreating(false)} onCreated={async (p) => { await loadMeta(); toast(tr("Project {0} created.", [p.name]), 'success'); setCreating(false); }} />}
    </div>
  );
}

export function AccessBadge({ project: p }) {
  const role = p.myPermissions?.role;
  const yours = role === 'viewer' ? ' · you can view' : '';
  if (p.access === 'private') return <span className="lock-badge" title={tr("Only members see this project")}><Lock size={12} /> {tr("Private")}{yours}</span>;
  if (p.access === 'limited') return <span className="lock-badge" title={tr("Everyone can view; members change issues")}><Eye size={12} /> {tr("Limited")}{yours}</span>;
  return <span className="muted small">{tr("Open")}</span>;
}

function CreateProject({ user, onClose, onCreated }) {
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', key: '', projectTypeKey: 'scrum', description: '', leadAccountId: user.accountId, access: 'open' });
  const [keyTouched, setKeyTouched] = useState(false);
  const [error, setError] = useState(null);
  const suggestKey = (name) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || name.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const submit = async (e) => {
    e.preventDefault();
    try {
      const p = await api.createProject(f);
      await onCreated(p);
      nav(`/projects/${p.key}`);
    } catch (err) { setError(err); }
  };
  return (
    <Modal title={tr("Create project")} onClose={onClose} footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="cp">{tr("Create project")}</button></>}>
      <form id="cp" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <div className="template-pick">
          {[['scrum', tr("Scrum"), tr("Plan in sprints with a backlog, then track work on a sprint board.")], ['kanban', tr("Kanban"), tr("Visualise continuous work on a board. No sprints.")]].map(([k, n, d]) => (
            <button type="button" key={k} className={`template ${f.projectTypeKey === k ? 'selected' : ''}`} onClick={() => setF({ ...f, projectTypeKey: k })}>
              <strong>{n}</strong><span className="small muted">{d}</span>
            </button>
          ))}
        </div>
        <label><span>{tr("Name")} <span className="req">*</span></span>
          <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, key: keyTouched ? f.key : suggestKey(e.target.value) })} required />
        </label>
        <label><span>{tr("Key")} <span className="req">*</span></span>
          <input value={f.key} onChange={(e) => { setKeyTouched(true); setF({ ...f, key: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) }); }} required />
          <span className="muted small">{tr("Prefix for issue keys, e.g.")} {f.key || 'KEY'}-1</span>
        </label>
        <label>{tr("Project lead")} <UserSelect value={f.leadAccountId} onChange={(v) => setF({ ...f, leadAccountId: v })} allowEmpty={false} /></label>
        <label>{tr("Access")}
          <Select value={f.access} onChange={(e) => setF({ ...f, access: e.target.value })} aria-label={tr("Access")}>
            <option value="open" hint={tr("everyone can work on it")}>{tr("Open")}</option>
            <option value="limited" hint={tr("everyone views, members change")}>{tr("Limited")}</option>
            <option value="private" hint={tr("only members see it")}>{tr("Private")}</option>
          </Select>
          <span className="muted small">{tr("Add members in the project's settings, under Access.")}</span>
        </label>
        <label>{tr("Description")} <textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      </form>
    </Modal>
  );
}
