import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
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
  const { toast, loadMeta, users } = useApp();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [grants, setGrants] = useState({}); // permission → ["user:7", "group:3"]
  const [groupList, setGroupList] = useState([]);
  const [adding, setAdding] = useState(null); // the permission whose "also give to" picker is open
  const [error, setError] = useState(null);
  const savedGrants = (d) => Object.fromEntries(d.permissions.map((p) => [p.key, (p.grants ?? []).map((g) => g.id)]));
  const take = (d) => { setData(d); setDraft(Object.fromEntries(d.permissions.map((p) => [p.key, p.least]))); setGrants(savedGrants(d)); };
  const load = () => api.permissionScheme(projectKey).then(take).catch(setError);
  useEffect(() => { load(); api.groups().then((g) => setGroupList(g.groups ?? g)).catch(() => {}); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const saved = Object.fromEntries(data.permissions.map((p) => [p.key, p.least]));
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft) || JSON.stringify(savedGrants(data)) !== JSON.stringify(grants);
  const nameOf = (id) => (id.startsWith('group:') ? `${groupList.find((g) => `group:${g.id}` === id)?.name ?? data.permissions.flatMap((p) => p.grants ?? []).find((g) => g.id === id)?.name ?? 'Group'} (group)`
    : users.find((u) => `user:${u.accountId}` === id)?.displayName ?? data.permissions.flatMap((p) => p.grants ?? []).find((g) => g.id === id)?.name ?? 'Someone');
  const groups = [...new Set(data.permissions.map((p) => p.group))];
  const save = async () => {
    try {
      const d = await api.savePermissionScheme(projectKey, draft, grants);
      take(d); setError(null); toast('Permissions saved.', 'success'); loadMeta?.();
    } catch (e) { setError(e); }
  };
  return (
    <div className="narrow-col permission-scheme">
      <p className="muted">What people may do in the project, by their role in it (set in the Access tab), and named people or groups who may do it too, whatever their role. A grant never lets in anyone who can't see the project. Project admins, and Trackr administrators, can always do everything. The defaults are what Trackr does out of the box; a permission only differs from them where you change it.</p>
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
                  {(grants[p.key]?.length > 0 || (data.canEdit && draft[p.key] !== 'viewer')) && (
                    <div className="perm-grants">
                      {(grants[p.key] ?? []).map((id) => (
                        <span key={id} className="chip on">{nameOf(id)}
                          {data.canEdit && <button type="button" className="chip-x" aria-label={`Take ${p.name.toLowerCase()} from ${nameOf(id)}`} onClick={() => setGrants({ ...grants, [p.key]: grants[p.key].filter((x) => x !== id) })}><X size={12} /></button>}</span>
                      ))}
                      {data.canEdit && draft[p.key] !== 'viewer' && adding !== p.key && (
                        <button type="button" className="link-btn small" onClick={() => setAdding(p.key)} aria-label={`Also give ${p.name.toLowerCase()} to someone`}>+ Also give to…</button>
                      )}
                      {data.canEdit && draft[p.key] !== 'viewer' && adding === p.key && (
                        <Select value="" searchable autoFocus placeholder="Also…" aria-label={`Also give ${p.name.toLowerCase()} to`} onChange={(e) => { if (e.target.value) setGrants({ ...grants, [p.key]: [...(grants[p.key] ?? []), e.target.value] }); setAdding(null); }}>
                          <option value="">Also give to…</option>
                          {groupList.filter((g) => !(grants[p.key] ?? []).includes(`group:${g.id}`)).map((g) => <option key={`g${g.id}`} value={`group:${g.id}`}>{g.name} (group)</option>)}
                          {users.filter((u) => !(grants[p.key] ?? []).includes(`user:${u.accountId}`)).map((u) => <option key={`u${u.accountId}`} value={`user:${u.accountId}`}>{u.displayName}</option>)}
                        </Select>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      ))}
      {data.canEdit && (
        <div className="btn-row">
          <button className="btn btn-primary" disabled={!dirty} onClick={save}>Save permissions</button>
          {dirty && <button className="btn btn-subtle" onClick={() => { setDraft(saved); setGrants(savedGrants(data)); }}>Discard changes</button>}
          <span className="spacer" />
          <button className="btn btn-subtle" onClick={() => { setDraft(Object.fromEntries(data.permissions.map((p) => [p.key, p.default]))); setGrants(Object.fromEntries(data.permissions.map((p) => [p.key, []]))); }}>Back to the defaults</button>
        </div>
      )}
    </div>
  );
}
