import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const LEAST = [['viewer', 'Viewers and up'], ['member', 'Members and up'], ['admin', 'Admins only']];

/**
 * Project settings → Permissions: what each role may do in the project, beyond seeing it. Each permission goes to
 * viewers and up, members and up, or admins only; project admins always have every permission.
 */
export default function PermissionScheme({ projectKey }) {
  const { toast, loadMeta } = useApp();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [error, setError] = useState(null);
  const load = () => api.permissionScheme(projectKey).then((d) => { setData(d); setDraft(Object.fromEntries(d.permissions.map((p) => [p.key, p.least]))); }).catch(setError);
  useEffect(() => { load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const saved = Object.fromEntries(data.permissions.map((p) => [p.key, p.least]));
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  const groups = [...new Set(data.permissions.map((p) => p.group))];
  const save = async () => {
    try {
      const d = await api.savePermissionScheme(projectKey, draft);
      setData(d); setError(null); toast('Permissions saved.', 'success'); loadMeta?.();
    } catch (e) { setError(e); }
  };
  return (
    <div className="narrow-col permission-scheme">
      <p className="muted">What people may do in the project, by their role in it (set in the Access tab). Project admins, and Trackr administrators, can always do everything. The defaults are what Trackr does out of the box; a permission only differs from them where you change it.</p>
      <ErrorBanner error={error} />
      {groups.map((g) => (
        <section key={g} className="settings-card">
          <h2>{g}</h2>
          <table className="table perm-table">
            <tbody>{data.permissions.filter((p) => p.group === g).map((p) => (
              <tr key={p.key} className={draft[p.key] !== p.default ? 'changed' : ''}>
                <td><strong>{p.name}</strong>{p.about && <div className="muted small">{p.about}</div>}</td>
                <td className="perm-least">
                  <Select value={draft[p.key]} disabled={!data.canEdit} onChange={(e) => setDraft({ ...draft, [p.key]: e.target.value })} aria-label={p.name}>
                    {LEAST.map(([k, l]) => <option key={k} value={k}>{l}{k === p.default ? ' (default)' : ''}</option>)}
                  </Select>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      ))}
      {data.canEdit && (
        <div className="btn-row">
          <button className="btn btn-primary" disabled={!dirty} onClick={save}>Save permissions</button>
          {dirty && <button className="btn btn-subtle" onClick={() => setDraft(saved)}>Discard changes</button>}
          <span className="spacer" />
          <button className="btn btn-subtle" onClick={() => setDraft(Object.fromEntries(data.permissions.map((p) => [p.key, p.default])))}>Back to the defaults</button>
        </div>
      )}
    </div>
  );
}
