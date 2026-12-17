import { useEffect, useState } from 'react';
import { Lock, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { GroupIcon, flatTree, groupTree } from './Groups.jsx';
import { tr } from '../i18n.js';

const ROLE_TEXT = { viewer: tr("Everyone in the project (viewers and up)"), member: tr("Project members and admins"), admin: tr("Project admins") };
const KIND_CHOICES = [
  ['user', tr("A person…")], ['group', tr("A group or team…")],
  ['role:viewer', ROLE_TEXT.viewer], ['role:member', ROLE_TEXT.member], ['role:admin', ROLE_TEXT.admin],
  ['reporter', tr("The issue's reporter")], ['assignee', tr("The issue's assignee")],
];

const memberText = (m) => (m.kind === 'user' ? m.user.displayName : m.kind === 'group' ? m.group.name
  : m.kind === 'role' ? ROLE_TEXT[m.ref] : m.kind === 'reporter' ? tr("The issue's reporter") : tr("The issue's assignee"));

/**
 * Project settings → Security: levels that limit who sees an issue. Each has members; issues in it are hidden from
 * everyone else (project admins always see them). One level can be the default for new issues.
 */
export default function SecurityLevels({ projectKey, canEdit }) {
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState({ name: '', description: '' });
  const [deleting, setDeleting] = useState(null);
  const [groups, setGroups] = useState([]);
  const load = () => api.securityLevels(projectKey).then(setData).catch(setError);
  useEffect(() => { load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (canEdit) api.groups().then((d) => setGroups(flatTree(groupTree(d.groups)))).catch(() => {}); }, [canEdit]);
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const act = async (fn, msg) => {
    try { await fn(); setError(null); if (msg) toast(msg, 'success'); await load(); return true; } catch (e) { setError(e); return false; }
  };
  const membersBody = (l, members) => members.map((m) => ({ kind: m.kind, ref: m.ref }));

  return (
    <div className="narrow-col security-levels">
      <p className="muted">
        {tr("Keep some issues to fewer people: only a level's members and the project's admins can see them, anywhere in Trackr. Search with")} <code>level = "Name"</code>.
      </p>
      <ErrorBanner error={error} />
      {!canEdit && <p className="muted small">{tr("Levels you may use here:")} {data.usable.map((l) => l.name).join(', ') || 'none'}.</p>}
      {canEdit && data.levels.length === 0 && <p className="muted">{tr("No levels yet: every issue is seen by everyone who sees the project.")}</p>}
      {canEdit && data.levels.map((l) => (
        <section key={l.id} className="settings-card level-card" aria-label={tr("Security level {0}", [l.name])}>
          <div className="section-head">
            <h2><Lock size={16} /> {l.name}</h2>
            <span className="muted small">{l.issueCount} {tr("issue")}{l.issueCount === 1 ? '' : 's'}</span>
            <span className="spacer" />
            <label className="checkbox small"><input type="checkbox" checked={l.isDefault}
              onChange={(e) => act(() => api.updateSecurityLevel(projectKey, l.id, { isDefault: e.target.checked }), e.target.checked ? tr("New issues start in {0}.", [l.name]) : null)} /> {tr("Default for new issues")}</label>
            <button className="icon-btn" aria-label={tr("Delete {0}", [l.name])} title={tr("Delete")} onClick={() => setDeleting({ ...l, moveTo: '' })}><Trash2 size={16} /></button>
          </div>
          {l.description && <p className="muted small">{l.description}</p>}
          <div className="level-members">
            {l.members.length === 0 && <span className="muted small">{tr("No members yet: only the project's admins see its issues.")}</span>}
            {l.members.map((m) => (
              <span key={`${m.kind}:${m.ref}`} className="chip small-chip level-member">
                {m.kind === 'group' && <GroupIcon kind={m.group.kind} size={13} />} {memberText(m)}
                <button type="button" className="chip-x" aria-label={tr("Remove {0} from {1}", [memberText(m), l.name])}
                  onClick={() => act(() => api.updateSecurityLevel(projectKey, l.id, { members: membersBody(l, l.members.filter((x) => x !== m)) }))}><X size={11} /></button>
              </span>
            ))}
          </div>
          <AddMember level={l} groups={groups} onAdd={(m) => act(() => api.updateSecurityLevel(projectKey, l.id, { members: [...membersBody(l, l.members), m] }))} />
        </section>
      ))}
      {canEdit && (
        <form className="settings-card add-level" onSubmit={async (e) => {
          e.preventDefault();
          if (await act(() => api.createSecurityLevel(projectKey, { ...adding, members: [{ kind: 'reporter' }] }), `${adding.name} added.`)) setAdding({ name: '', description: '' });
        }}>
          <h2>{tr("Add a level")}</h2>
          <div className="form-row-2">
            <label>{tr("Name")}<input value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder={tr("Security team")} maxLength={80} required /></label>
            <label>{tr("Description")}<input value={adding.description} onChange={(e) => setAdding({ ...adding, description: e.target.value })} placeholder={tr("Vulnerabilities until they're fixed")} maxLength={500} /></label>
          </div>
          <p className="muted small">{tr("It starts with the issue's reporter as a member, so people can still see what they reported; add who else belongs.")}</p>
          <div><button className="btn btn-primary" disabled={!adding.name.trim()}><Plus size={15} /> {tr("Add level")}</button></div>
        </form>
      )}
      {deleting && (
        <Modal title={tr("Delete {0}?", [deleting.name])} onClose={() => setDeleting(null)} width={480}
          footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={() => setDeleting(null)}>{tr("Cancel")}</button>
            <button className="btn btn-danger" onClick={async () => { if (await act(() => api.deleteSecurityLevel(projectKey, deleting.id, deleting.moveTo), `${deleting.name} deleted.`)) setDeleting(null); }}>{tr("Delete level")}</button></>}>
          <div className="form">
            {deleting.issueCount ? (
              <label>{tr("Its")} {deleting.issueCount} {tr("issue")}{deleting.issueCount === 1 ? '' : 's'} {tr("go to")}
                <Select value={deleting.moveTo} onChange={(e) => setDeleting({ ...deleting, moveTo: e.target.value })} aria-label={tr("Move its issues to")}>
                  <option value="">{tr("No level: everyone in the project sees them")}</option>
                  {data.levels.filter((x) => x.id !== deleting.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
              </label>
            ) : <p>{tr("No issue is in this level.")}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}

function AddMember({ level, groups, onAdd }) {
  const { users } = useApp();
  const [kind, setKind] = useState('');
  const [ref, setRef] = useState('');
  const has = (k, r) => level.members.some((m) => m.kind === k && m.ref === r);
  const choices = KIND_CHOICES.filter(([k]) => {
    const [kk, rr = ''] = k.split(':');
    return kk === 'user' || kk === 'group' || !has(kk, rr);
  });
  const submit = (e) => {
    e.preventDefault();
    const [k, r = ''] = kind.split(':');
    if ((k === 'user' || k === 'group') && !ref) return;
    onAdd({ kind: k, ref: k === 'user' || k === 'group' ? ref : r });
    setKind(''); setRef('');
  };
  return (
    <form className="add-member" onSubmit={submit}>
      <Select value={kind} onChange={(e) => { setKind(e.target.value); setRef(''); }} aria-label={tr("Add to {0}", [level.name])}>
        <option value="">{tr("Add a member…")}</option>
        {choices.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </Select>
      {kind === 'user' && (
        <Select value={ref} onChange={(e) => setRef(e.target.value)} searchable aria-label={tr("Person")}>
          <option value="">{tr("Choose a person…")}</option>
          {users.filter((u) => u.active !== false && !has('user', u.accountId)).map((u) => <option key={u.accountId} value={u.accountId}>{u.displayName}</option>)}
        </Select>
      )}
      {kind === 'group' && (
        <Select value={ref} onChange={(e) => setRef(e.target.value)} searchable aria-label={tr("Group")}>
          <option value="">{tr("Choose a group…")}</option>
          {groups.filter((g) => !has('group', g.id)).map((g) => <option key={g.id} value={g.id} icon={<GroupIcon kind={g.kind} />}>{g.name}</option>)}
        </Select>
      )}
      <button className="btn" disabled={!kind || ((kind === 'user' || kind === 'group') && !ref)}>{tr("Add")}</button>
    </form>
  );
}
