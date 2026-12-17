import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { tr } from '../i18n.js';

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
    try { setData(await api.saveProjectNotifications(projectKey, { events: { [event]: ids } })); toast(tr("Notification settings saved."), 'success'); } catch (e) { setError(e); }
  };
  const reset = async () => {
    if (!confirm(tr("Go back to the defaults (assignee, reporter and watchers for everything)?"))) return;
    try { setData(await api.saveProjectNotifications(projectKey, { reset: true })); toast(tr("Back to the defaults."), 'success'); } catch (e) { setError(e); }
  };
  return (
    <div className="notif-scheme">
      <p className="muted">{tr("Who gets an email for each kind of change. Never the person who made it; always anyone @mentioned.")}</p>
      <ErrorBanner error={error} />
      <table className="table">
        <thead><tr><th style={{ width: 200 }}>{tr("When")}</th>{data.roles.map((r) => <th key={r.key} className="center">{tr(r.name)}</th>)}<th>{tr("Groups and people")}</th></tr></thead>
        <tbody>
          {data.events.map((e) => {
            const ids = e.recipients.map((r) => r.id);
            const toggle = (id, on) => save(e.key, on ? [...ids, id] : ids.filter((x) => x !== id));
            const named = e.recipients.filter((r) => r.kind !== 'role');
            return (
              <tr key={e.key}>
                <td><strong>{tr(e.name)}</strong>{e.about && <div className="muted small">{tr(e.about)}</div>}</td>
                {data.roles.map((r) => (
                  <td key={r.key} className="center">
                    <input type="checkbox" checked={ids.includes(r.key)} aria-label={`${tr(e.name)}: ${tr(r.name)}`} onChange={(ev) => toggle(r.key, ev.target.checked)} />
                  </td>
                ))}
                <td>
                  <div className="chips">
                    {named.map((r) => (
                      <span key={r.id} className="chip on">{r.kind === 'group' ? tr("{0} (group)", [r.name]) : r.name}
                        <button type="button" className="chip-x" aria-label={tr("Remove {0} from {1}", [r.name, e.name])} onClick={() => toggle(r.id, false)}><X size={12} /></button></span>
                    ))}
                    <Select value="" onChange={(ev) => ev.target.value && toggle(ev.target.value, true)} aria-label={tr("Add to {0}", [e.name])} placeholder={tr("Add…")} searchable>
                      <option value="">{tr("Add a group or person…")}</option>
                      {groups.filter((g) => !ids.includes(`group:${g.id}`)).map((g) => <option key={`g${g.id}`} value={`group:${g.id}`}>{g.name} {tr("(group)")}</option>)}
                      {users.filter((u) => !ids.includes(`user:${u.accountId}`)).map((u) => <option key={`u${u.accountId}`} value={`user:${u.accountId}`}>{u.displayName}</option>)}
                    </Select>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" className="btn btn-subtle" onClick={reset}>{tr("Back to the defaults")}</button>
    </div>
  );
}
