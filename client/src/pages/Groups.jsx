// System settings → Groups: organizations, the teams in them, and groups, with their people. Projects give roles to
// groups (Project settings → Access) and filters can be shared with them. Being in a team counts as being in its org.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Building2, Plus, Users, UsersRound } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

export const KIND = {
  org: { label: 'Organization', Icon: Building2, inside: 'teams and groups' },
  team: { label: 'Team', Icon: UsersRound, inside: 'groups' },
  group: { label: 'Group', Icon: Users, inside: null },
};
const LEVEL = { org: 0, team: 1, group: 2 };
const ROLE = { viewer: 'Viewer', member: 'Member', admin: 'Admin' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function GroupIcon({ kind, size = 16 }) {
  const { Icon } = KIND[kind] ?? KIND.group;
  return <Icon size={size} className={`group-icon group-icon-${kind}`} aria-hidden="true" />;
}

/** Groups as a tree: [{ ...group, children: [...] }], orgs first, then teams, then groups, by name. */
export function groupTree(groups) {
  const byParent = new Map();
  for (const g of groups) {
    const k = g.parentId && groups.some((x) => x.id === g.parentId) ? g.parentId : null;
    byParent.set(k, [...(byParent.get(k) ?? []), g]);
  }
  const sort = (list) => list.sort((a, b) => LEVEL[a.kind] - LEVEL[b.kind] || a.name.localeCompare(b.name));
  const build = (pid, depth) => sort(byParent.get(pid) ?? []).map((g) => ({ ...g, depth, children: build(g.id, depth + 1) }));
  return build(null, 0);
}
export const flatTree = (tree) => tree.flatMap((g) => [g, ...flatTree(g.children)]);

export default function Groups() {
  const { toast } = useApp();
  const [params, setParams] = useSearchParams();
  const [groups, setGroups] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // a group, or { kind, parentId } for a new one
  const selectedId = params.get('group');
  const load = useCallback(() => api.groups().then((d) => setGroups(d.groups)).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const tree = useMemo(() => (groups ? flatTree(groupTree(groups)) : []), [groups]);
  if (!groups) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const select = (id) => setParams(id ? { group: id } : {});

  return (
    <div className="groups-admin">
      <p className="muted ut-intro-text">
        Put people in organizations, teams and groups, then give a group a role in a project under <strong>Project settings → Access</strong>, or share filters with it.
        A team sits in an organization and a group can sit in either: everyone in a team also counts as being in its organization.
      </p>
      <div className="groups-layout">
        <aside className="groups-tree settings-card" aria-label="Groups">
          <div className="groups-tree-head">
            <strong>All groups</strong>
            <button className="btn btn-primary btn-small" onClick={() => setEditing({ kind: 'org' })}><Plus size={14} /> New</button>
          </div>
          {!tree.length && <p className="muted small">No groups yet. Start with your organization, then add its teams.</p>}
          <ul>
            {tree.map((g) => (
              <li key={g.id}>
                <button className={`group-node ${selectedId === g.id ? 'active' : ''}`} style={{ paddingLeft: 8 + g.depth * 18 }} onClick={() => select(g.id)}>
                  <GroupIcon kind={g.kind} /> <span className="grow">{g.name}</span> <span className="muted small">{g.memberCount}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <div className="groups-detail">
          {selectedId && groups.some((g) => g.id === selectedId)
            ? <GroupDetail key={selectedId} id={selectedId} groups={groups} onEdit={setEditing} onNew={setEditing}
                onChanged={load} onDeleted={() => { select(null); load(); }} />
            : <div className="settings-card muted">Choose a group on the left to see and change its people, or create one.</div>}
        </div>
      </div>
      {editing && <GroupForm group={editing.id ? editing : null} draft={editing.id ? null : editing} groups={groups} onClose={() => setEditing(null)}
        onSaved={(g) => { setEditing(null); toast(`${g.name} saved.`, 'success'); load(); select(g.id); }} />}
    </div>
  );
}

function GroupDetail({ id, groups, onEdit, onNew, onChanged, onDeleted }) {
  const { users, toast } = useApp();
  const [g, setG] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState('');
  const load = useCallback(() => api.group(id).then(setG).catch(setError), [id]);
  useEffect(() => { load(); }, [load]);
  if (!g) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const children = groups.filter((x) => x.parentId === g.id);
  const act = async (fn, msg) => {
    try { setG(await fn()); onChanged(); if (msg) toast(msg, 'success'); } catch (e) { toast(e.message, 'error'); }
  };
  const ids = new Set(g.members.map((m) => m.accountId));
  const candidates = users.filter((u) => !ids.has(u.accountId) && u.active !== false);
  const remove = async () => {
    const inside = children.length ? ` Its ${plural(children.length, 'team or group', 'teams and groups')} will move up a level.` : '';
    if (!confirm(`Delete ${g.name}?${inside} Projects and filters shared with it lose that access.`)) return;
    try { await api.deleteGroup(g.id); toast(`${g.name} deleted.`, 'success'); onDeleted(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <section className="settings-card group-card">
      <div className="group-card-head">
        <div>
          <div className="muted small">{[...g.path, ''].join(' › ')}{KIND[g.kind].label}</div>
          <h2><GroupIcon kind={g.kind} size={20} /> {g.name} {g.source === 'google' && <span className="signin-chip" title={`Synced with ${g.sourceEmail}`}>From Google</span>}{g.source === 'scim' && <span className="signin-chip" title="Pushed by your identity provider (SCIM)">From your identity provider</span>}</h2>
          {g.description && <p className="muted">{g.description}</p>}
          <p className="small">{plural(g.memberCount, 'person', 'people')}{g.memberCount !== g.directMemberCount && ` (${g.directMemberCount} directly, the rest through the ${KIND[g.kind].inside} inside)`}</p>
        </div>
        <div className="head-actions">
          <button className="btn" onClick={() => onEdit(groups.find((x) => x.id === g.id))}>Edit</button>
          <button className="btn btn-subtle danger" onClick={remove}>Delete</button>
        </div>
      </div>

      <h3>People</h3>
      {g.source === 'scim' && <p className="muted small">Pushed by your identity provider (SCIM): change its people there.</p>}
      {g.source === 'google' && <p className="muted small">Synced with the Google group {g.sourceEmail}: change its people in Google, Trackr follows at the next sync (<Link to="/admin/sign-in">Sign-in → Google groups</Link>).</p>}
      {!g.source && <form className="add-member" onSubmit={(e) => {
        e.preventDefault();
        if (!adding) return;
        const who = users.find((u) => u.accountId === adding);
        act(() => api.addGroupMember(g.id, adding), `${who?.displayName} added to ${g.name}.`).then(() => setAdding(''));
      }}>
        <Select value={adding} onChange={(e) => setAdding(e.target.value)} searchable aria-label={`Person to add to ${g.name}`}>
          <option value="">Add a person…</option>
          {candidates.map((u) => <option key={u.accountId} value={u.accountId} icon={<Avatar user={u} size={20} />}>{u.displayName}</option>)}
        </Select>
        <button className="btn btn-primary" disabled={!adding}>Add</button>
      </form>}
      <table className="table members-table">
        <tbody>
          {g.members.map((m) => (
            <tr key={m.accountId}>
              <td><span className="cell-user"><Avatar user={m} size={22} /> {m.displayName}</span></td>
              <td className="muted small">{m.emailAddress}</td>
              <td>{!g.source && <button className="link-btn danger" onClick={() => act(() => api.removeGroupMember(g.id, m.accountId), `${m.displayName} removed from ${g.name}.`)}>Remove</button>}</td>
            </tr>
          ))}
          {!g.members.length && <tr><td colSpan={3} className="muted empty">Nobody directly in {g.name} yet.</td></tr>}
        </tbody>
      </table>

      {KIND[g.kind].inside && (
        <>
          <h3>Inside {g.name}</h3>
          <div className="group-children">
            {children.map((c) => (
              <Link key={c.id} to={`/admin/groups?group=${c.id}`} className="chip"><GroupIcon kind={c.kind} size={14} /> {c.name} <span className="muted">{c.memberCount}</span></Link>
            ))}
            {g.kind === 'org' && <button className="chip" onClick={() => onNew({ kind: 'team', parentId: g.id })}><Plus size={14} /> Team</button>}
            <button className="chip" onClick={() => onNew({ kind: 'group', parentId: g.id })}><Plus size={14} /> Group</button>
          </div>
        </>
      )}

      <h3>Project access</h3>
      {g.projects.length ? (
        <ul className="group-projects">
          {g.projects.map((p) => (
            <li key={`${p.key}-${p.through}`}>
              <Link to={`/projects/${p.key}/settings?tab=access`}>{p.name}</Link> · {ROLE[p.role]}
              {p.through && <span className="muted small"> (through {p.through})</span>}
            </li>
          ))}
        </ul>
      ) : <p className="muted small">No project gives {g.name} a role yet. Add it in a project's settings, under Access.</p>}
    </section>
  );
}

function GroupForm({ group, draft, groups, onClose, onSaved }) {
  const [f, setF] = useState({
    name: group?.name ?? '', description: group?.description ?? '',
    kind: group?.kind ?? draft?.kind ?? 'org', parentId: group?.parentId ?? draft?.parentId ?? '',
  });
  const [error, setError] = useState(null);
  // a parent sits higher: an org holds teams and groups, a team holds groups; never itself or something inside it
  const inside = useMemo(() => {
    if (!group) return new Set();
    const out = new Set([group.id]);
    let grew = true;
    while (grew) { grew = false; for (const x of groups) if (x.parentId && out.has(x.parentId) && !out.has(x.id)) { out.add(x.id); grew = true; } }
    return out;
  }, [group, groups]);
  const parents = flatTree(groupTree(groups)).filter((p) => LEVEL[p.kind] < LEVEL[f.kind] && !inside.has(p.id));
  const submit = async (e) => {
    e.preventDefault();
    const body = { ...f, parentId: f.kind === 'org' ? null : f.parentId || null };
    try { onSaved(group ? await api.updateGroup(group.id, body) : await api.createGroup(body)); } catch (err) { setError(err); }
  };
  return (
    <Modal title={group ? `Edit ${group.name}` : `New ${KIND[f.kind].label.toLowerCase()}`} onClose={onClose} width={480}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="group-form">Save</button></>}>
      <form id="group-form" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <div className="radio-cards" role="radiogroup" aria-label="Kind">
          {Object.entries(KIND).map(([k, { label }]) => (
            <label key={k} className={`radio-card ${f.kind === k ? 'active' : ''}`}>
              <input type="radio" name="kind" checked={f.kind === k} onChange={() => setF({ ...f, kind: k, parentId: k === 'org' ? '' : f.parentId })} />
              <GroupIcon kind={k} /> <span><strong>{label}</strong> <small className="muted">{k === 'org' ? 'the top level, e.g. your company' : k === 'team' ? 'sits in an organization' : 'any set of people; can sit in an organization or a team'}</small></span>
            </label>
          ))}
        </div>
        <label>Name <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={120} disabled={!!group?.source} />
          {group?.source && <span className="muted small">Comes from {group.source === 'google' ? 'Google' : 'your identity provider'}; rename it there.</span>}</label>
        {f.kind !== 'org' && (
          <label>Sits in
            <Select value={f.parentId ?? ''} onChange={(e) => setF({ ...f, parentId: e.target.value })} aria-label="Sits in">
              <option value="">Nothing (stands on its own)</option>
              {parents.map((p) => <option key={p.id} value={p.id} icon={<GroupIcon kind={p.kind} />}>{`${'  '.repeat(p.depth)}${p.name}`}</option>)}
            </Select>
          </label>
        )}
        <label>Description <span className="muted small">(optional)</span><textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      </form>
    </Modal>
  );
}
