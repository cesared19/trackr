import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner, UserSelect } from '../components/ui.jsx';

export default function ProjectSettings() {
  const { projectKey } = useParams();
  const { user, loadMeta, toast } = useApp();
  const nav = useNavigate();
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api.project(projectKey).then(setP).catch(setError); }, [projectKey]);
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!p) return <div className="page"><Spinner /></div>;
  const canEdit = user.role === 'admin' || p.lead?.accountId === user.accountId;

  const save = async (e) => {
    e.preventDefault();
    try {
      await api.updateProject(projectKey, { name: p.name, description: p.description, leadAccountId: p.lead?.accountId ?? null, projectTypeKey: p.projectTypeKey });
      await loadMeta(); toast('Project details saved', 'success'); setError(null);
    } catch (err) { setError(err); }
  };
  const del = async () => {
    if (prompt(`This permanently deletes ${p.name} and all ${p.issueCount} issues. Type the project key (${p.key}) to confirm.`) !== p.key) return;
    try { await api.deleteProject(p.key); await loadMeta(); toast('Project deleted'); nav('/projects'); } catch (err) { setError(err); }
  };
  return (
    <div className="page narrow">
      <h1>Project details</h1>
      {!canEdit && <div className="banner">Only the project lead or an administrator can change these settings.</div>}
      <form className="form" onSubmit={save}>
        <ErrorBanner error={error} />
        <fieldset disabled={!canEdit}>
          <label>Name <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} required /></label>
          <label>Key <input value={p.key} disabled /><span className="muted small">Project keys can't be changed after creation.</span></label>
          <label>Board type
            <select value={p.projectTypeKey} onChange={(e) => setP({ ...p, projectTypeKey: e.target.value })}>
              <option value="scrum">Scrum (backlog + sprints)</option><option value="kanban">Kanban (continuous flow)</option>
            </select>
          </label>
          <label>Project lead <UserSelect value={p.lead?.accountId} current={p.lead} emptyLabel="No lead" onChange={(v) => setP({ ...p, lead: v ? { accountId: v } : null })} /></label>
          <label>Description <textarea rows={4} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></label>
          <button className="btn btn-primary">Save</button>
        </fieldset>
      </form>
      {user.role === 'admin' && (
        <div className="danger-zone">
          <h3>Delete project</h3>
          <p className="muted small">Removes the project, its board, sprints and all issues.</p>
          <button className="btn btn-danger" onClick={del}>Delete project</button>
        </div>
      )}
    </div>
  );
}
