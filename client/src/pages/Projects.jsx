import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ProjectAvatar } from '../components/Layout.jsx';
import { Avatar, ErrorBanner, Modal, UserSelect } from '../components/ui.jsx';

export default function Projects() {
  const { projects, loadMeta, user, toast } = useApp();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const shown = projects.filter((p) => `${p.name} ${p.key}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page">
      <div className="page-head">
        <h1>Projects</h1>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>Create project</button>
      </div>
      <input className="search-input" placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} />
      <table className="table">
        <thead><tr><th>Name</th><th>Key</th><th>Type</th><th>Lead</th><th>Open issues</th><th /></tr></thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.key}>
              <td><Link to={`/projects/${p.key}`} className="cell-link"><ProjectAvatar project={p} /> {p.name}</Link></td>
              <td>{p.key}</td>
              <td>{p.projectTypeKey === 'scrum' ? 'Team-managed · Scrum' : 'Team-managed · Kanban'}</td>
              <td><span className="cell-user"><Avatar user={p.lead} size={20} /> {p.lead?.displayName ?? '—'}</span></td>
              <td>{p.openIssueCount}</td>
              <td><Link to={`/projects/${p.key}/settings`}>Settings</Link></td>
            </tr>
          ))}
          {!shown.length && <tr><td colSpan={6} className="muted empty">No projects found.</td></tr>}
        </tbody>
      </table>
      {creating && <CreateProject user={user} onClose={() => setCreating(false)} onCreated={async (p) => { await loadMeta(); toast(`Project ${p.name} created.`, 'success'); setCreating(false); }} />}
    </div>
  );
}

function CreateProject({ user, onClose, onCreated }) {
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', key: '', projectTypeKey: 'scrum', description: '', leadAccountId: user.accountId });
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
    <Modal title="Create project" onClose={onClose} footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="cp">Create project</button></>}>
      <form id="cp" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <div className="template-pick">
          {[['scrum', 'Scrum', 'Plan in sprints with a backlog, then track work on a sprint board.'], ['kanban', 'Kanban', 'Visualise continuous work on a board. No sprints.']].map(([k, n, d]) => (
            <button type="button" key={k} className={`template ${f.projectTypeKey === k ? 'selected' : ''}`} onClick={() => setF({ ...f, projectTypeKey: k })}>
              <strong>{n}</strong><span className="small muted">{d}</span>
            </button>
          ))}
        </div>
        <label><span>Name <span className="req">*</span></span>
          <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, key: keyTouched ? f.key : suggestKey(e.target.value) })} required />
        </label>
        <label><span>Key <span className="req">*</span></span>
          <input value={f.key} onChange={(e) => { setKeyTouched(true); setF({ ...f, key: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) }); }} required />
          <span className="muted small">Prefix for issue keys, e.g. {f.key || 'KEY'}-1</span>
        </label>
        <label>Project lead <UserSelect value={f.leadAccountId} onChange={(v) => setF({ ...f, leadAccountId: v })} allowEmpty={false} /></label>
        <label>Description <textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      </form>
    </Modal>
  );
}
