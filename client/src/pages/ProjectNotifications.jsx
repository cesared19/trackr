import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

/** Project settings → Notifications: for each kind of change, who gets an email. */
export default function ProjectNotifications({ projectKey }) {
  const { users, toast } = useApp();
  const [data, setData] = useState(null);
  const [groups, setGroups] = useState([]);
  const [error, setError] = useState(null);
  useEffect(() => {
    api.projectNotifications(projectKey).then(setData).catch(setError);
    api.groups().then((g) => setGroups(g.groups ?? g)).catch(() => {});
  }, [projectKey]);
  if (!data) return <><ErrorBanner error={error} />{!error && <Spinner />}</>;
  const save = async (event, ids) => {
    try { setData(await api.saveProjectNotifications(projectKey, { events: { [event]: ids } })); toast('Notification settings saved.', 'success'); } catch (e) { setError(e); }
  };
  const reset = async () => {
    if (!confirm('Go back to the defaults (assignee, reporter and watchers for everything)?')) return;
    try { setData(await api.saveProjectNotifications(projectKey, { reset: true })); toast('Back to the defaults.', 'success'); } catch (e) { setError(e); }
  };
  return (
    <div className="notif-scheme">
      <p className="muted">Who gets an email for each kind of change in this project. Whoever made the change doesn't, nor anyone who can't see the issue or has turned emails off. People @mentioned in a comment always hear about it. Each person can also choose a daily digest in their profile.</p>
      <ErrorBanner error={error} />
      <table className="table">
        <thead><tr><th style={{ width: 200 }}>When</th>{data.roles.map((r) => <th key={r.key} className="center">{r.name}</th>)}<th>Groups and people</th></tr></thead>
        <tbody>
          {data.events.map((e) => {
            const ids = e.recipients.map((r) => r.id);
            const toggle = (id, on) => save(e.key, on ? [...ids, id] : ids.filter((x) => x !== id));
            const named = e.recipients.filter((r) => r.kind !== 'role');
            return (
              <tr key={e.key}>
                <td><strong>{e.name}</strong>{e.about && <div className="muted small">{e.about}</div>}</td>
                {data.roles.map((r) => (
                  <td key={r.key} className="center">
                    <input type="checkbox" checked={ids.includes(r.key)} aria-label={`${e.name}: ${r.name}`} onChange={(ev) => toggle(r.key, ev.target.checked)} />
                  </td>
                ))}
                <td>
                  <div className="chips">
                    {named.map((r) => (
                      <span key={r.id} className="chip on">{r.kind === 'group' ? `${r.name} (group)` : r.name}
                        <button type="button" className="chip-x" aria-label={`Remove ${r.name} from ${e.name}`} onClick={() => toggle(r.id, false)}><X size={12} /></button></span>
                    ))}
                    <Select value="" onChange={(ev) => ev.target.value && toggle(ev.target.value, true)} aria-label={`Add to ${e.name}`} placeholder="Add…" searchable>
                      <option value="">Add a group or person…</option>
                      {groups.filter((g) => !ids.includes(`group:${g.id}`)).map((g) => <option key={`g${g.id}`} value={`group:${g.id}`}>{g.name} (group)</option>)}
                      {users.filter((u) => !ids.includes(`user:${u.accountId}`)).map((u) => <option key={`u${u.accountId}`} value={`user:${u.accountId}`}>{u.displayName}</option>)}
                    </Select>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" className="btn btn-subtle" onClick={reset}>Back to the defaults</button>
    </div>
  );
}
