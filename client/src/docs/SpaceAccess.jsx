import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Globe, Lock, Eye } from 'lucide-react';
import { api, docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { GroupIcon, KIND, flatTree, groupTree } from '../pages/Groups.jsx';
import InviteModal, { PendingInvitations } from '../components/InviteModal.jsx';

export const SPACE_ACCESS = [
  ['open', 'Open', 'Everyone in Trackr reads and writes pages.'],
  ['limited', 'Limited', 'Everyone reads and comments; only members write pages.'],
  ['private', 'Private', 'Only its members see it. Everyone else gets “not found”.'],
];
const ROLES = [
  ['viewer', 'Viewer', 'reads and comments'],
  ['editor', 'Editor', 'also writes, moves and deletes pages'],
  ['admin', 'Admin', 'also changes the settings and who has access'],
];
const roleWord = (r) => (r === 'admin' ? 'an admin' : `a ${r}`);
const roleLabel = (r) => ROLES.find(([k]) => k === r)?.[1] ?? r;

/** The small badge next to a limited or private space's name. */
export function SpaceAccessBadge({ access }) {
  if (!access || access === 'open') return null;
  const Icon = access === 'private' ? Lock : Eye;
  return <span className={`space-access-badge ${access}`} title={SPACE_ACCESS.find(([k]) => k === access)?.[2]}><Icon size={12} /> {access === 'private' ? 'Private' : 'Limited'}</span>;
}

/** Space settings → Access: the access level, and people and groups with a role. */
export default function SpaceAccess({ space, onChange }) {
  const { users, toast, user } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState({ who: '', role: 'editor' }); // who: u:<accountId> or g:<groupId>
  const [allGroups, setAllGroups] = useState([]);
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState(0);
  useEffect(() => { api.groups().then((d) => setAllGroups(flatTree(groupTree(d.groups)))).catch(() => {}); }, []);
  useEffect(() => { docsApi.spaceAccess(space.key).then(setData).catch(setError); }, [space.key]);
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const act = async (fn, msg) => {
    try { const d = await fn(); setData(d); setError(null); if (msg) toast(msg, 'success'); return d; } catch (e) { setError(e); return null; }
  };
  const setLevel = async (level) => {
    if (level === data.access) return;
    if (level === 'private' && !confirm(`Make ${space.name} private? Only its members${data.project ? ` and ${data.project.name}'s members` : ''} will see it.`)) return;
    const d = await act(() => docsApi.setSpaceAccess(space.key, level), `${space.name} is now ${level}.`);
    if (d) onChange?.();
  };
  const memberIds = new Set([...data.members.map((m) => m.accountId), data.creator?.accountId]);
  const candidates = users.filter((u) => !memberIds.has(u.accountId) && u.active !== false);
  const groupIds = new Set(data.groups.map((g) => g.id));
  const groupCandidates = allGroups.filter((g) => !groupIds.has(g.id));
  const defaultRole = { open: 'editor', limited: 'viewer', private: null }[data.access];
  return (
    <section className="access-tab space-access">
      <ErrorBanner error={error} />
      <h2>Who can see it</h2>
      <div className="access-levels" role="radiogroup" aria-label="Space access">
        {SPACE_ACCESS.map(([k, label, about]) => (
          <label key={k} className={`radio-card ${data.access === k ? 'active' : ''}`}>
            <input type="radio" name="space-access" value={k} checked={data.access === k} onChange={() => setLevel(k)} />
            {k === 'open' ? <Globe size={16} /> : k === 'limited' ? <Eye size={16} /> : <Lock size={16} />}
            <span><strong>{label}</strong><small>{about}</small></span>
          </label>
        ))}
      </div>
      <h2>Members</h2>
      <p className="muted small">
        {defaultRole ? `Everyone else counts as ${roleWord(defaultRole)}, except guests, who see only the spaces they're given. ` : 'Nobody else can see the space. '}
        {ROLES.map(([, l, what]) => `${l} ${what}`).join('; ')}. A group's role reaches everyone in it. Someone with several roles gets the highest.
        {data.project && <> Members of the linked project <Link to={`/projects/${data.project.key}/settings?tab=access`}>{data.project.name}</Link> count too: its admins as admins, members as editors, viewers as viewers.</>}
        {' '}The space's creator and Trackr administrators are always admins.
      </p>
      <form className="add-member" onSubmit={async (e) => {
        e.preventDefault();
        if (!adding.who) return;
        const [t, id] = adding.who.split(':');
        const name = t === 'g' ? allGroups.find((g) => g.id === id)?.name : users.find((u) => u.accountId === id)?.displayName;
        const done = await act(() => (t === 'g' ? docsApi.setSpaceGroup(space.key, id, adding.role) : docsApi.setSpaceMember(space.key, id, adding.role)), `${name} added as ${roleWord(adding.role)}.`);
        if (done) setAdding({ who: '', role: adding.role });
      }}>
        <Select value={adding.who} onChange={(e) => setAdding({ ...adding, who: e.target.value })} searchable aria-label="Person or group to add">
          <option value="">Add a person or group…</option>
          {groupCandidates.length > 0 && (
            <optgroup label="Organizations, teams and groups">
              {groupCandidates.map((g) => <option key={g.id} value={`g:${g.id}`} icon={<GroupIcon kind={g.kind} />} hint={`${g.memberCount} ${g.memberCount === 1 ? 'person' : 'people'}`}>{g.name}</option>)}
            </optgroup>
          )}
          <optgroup label="People">
            {candidates.map((u) => <option key={u.accountId} value={`u:${u.accountId}`}>{u.displayName}</option>)}
          </optgroup>
        </Select>
        <Select value={adding.role} onChange={(e) => setAdding({ ...adding, role: e.target.value })} aria-label="Role for the new member">
          {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <button className="btn btn-primary" disabled={!adding.who}>Add</button>
      </form>
      <p className="small"><button type="button" className="link-btn" onClick={() => setInviting(true)}>Invite someone by email</button>
        <span className="muted"> — a guest from outside, who will see only this space (and what else you give them).</span></p>
      {inviting && <InviteModal space={space.key} onClose={() => setInviting(false)} onDone={() => { setInvited((n) => n + 1); docsApi.spaceAccess(space.key).then(setData).catch(() => {}); }} />}
      <table className="table members-table">
        <thead><tr><th>Person or group</th><th>Role</th><th /></tr></thead>
        <tbody>
          {data.creator && <tr><td>{data.creator.displayName}</td><td>Admin <span className="muted small">(created the space)</span></td><td /></tr>}
          {data.members.filter((m) => m.accountId !== data.creator?.accountId).map((m) => (
            <tr key={m.accountId}>
              <td>{m.displayName}{m.accountId === user.accountId && <span className="muted small"> (you)</span>}{m.guest && <span className="signin-chip">Guest</span>}</td>
              <td>
                <Select value={m.spaceRole} onChange={(e) => act(() => docsApi.setSpaceMember(space.key, m.accountId, e.target.value), `${m.displayName} is now ${roleWord(e.target.value)}.`)} aria-label={`Role of ${m.displayName}`}>
                  {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </td>
              <td><button className="link-btn danger" onClick={() => act(() => docsApi.removeSpaceMember(space.key, m.accountId), `${m.displayName} removed.`)}>Remove</button></td>
            </tr>
          ))}
          {data.groups.map((g) => (
            <tr key={`g${g.id}`}>
              <td><span className="cell-user"><GroupIcon kind={g.kind} /> {g.name} <span className="muted small">{KIND[g.kind]?.label.toLowerCase()}</span></span></td>
              <td>
                <Select value={g.spaceRole} onChange={(e) => act(() => docsApi.setSpaceGroup(space.key, g.id, e.target.value), `Everyone in ${g.name} is now ${roleWord(e.target.value)}.`)} aria-label={`Role of ${g.name}`}>
                  {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              </td>
              <td><button className="link-btn danger" onClick={() => act(() => docsApi.removeSpaceGroup(space.key, g.id), `${g.name} removed.`)}>Remove</button></td>
            </tr>
          ))}
          {!data.members.length && !data.groups.length && <tr><td colSpan={3} className="muted empty">No members yet.</td></tr>}
        </tbody>
      </table>
      {data.myRole !== 'admin' && <p className="muted small">Your role: {roleLabel(data.myRole)}.</p>}
      <PendingInvitations space={space.key} refresh={invited} />
    </section>
  );
}
