import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { GoogleMark } from './Login.jsx';
import InviteModal, { PendingInvitations } from '../components/InviteModal.jsx';

export default function People() {
  const { user, setUser, toast, loadMeta } = useApp();
  const [people, setPeople] = useState(null);
  const [adding, setAdding] = useState(false);
  const [profile, setProfile] = useState(false);
  const [editing, setEditing] = useState(null);
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState(0);
  const isAdmin = user.role === 'admin';
  const load = () => api.allUsers().then(setPeople);
  // admins give each person a user type (which parts of Trackr they see)
  const [types, setTypes] = useState(null);
  useEffect(() => { load(); if (isAdmin) api.userTypes().then((d) => setTypes(d.types)).catch(() => setTypes([])); }, []);
  const defaultType = types?.find((t) => t.isDefault);

  const update = async (u, body) => {
    try { await api.updateUser(u.accountId, body); load(); loadMeta(); } catch (e) { toast(e.message, 'error'); }
  };

  if (!people) return <div className="page"><Spinner /></div>;
  const active = people.filter((p) => p.active).length;
  return (
    <div className="page">
      <div className="page-head">
        <h1>People</h1>
        <div className="head-actions">
          <Link className="btn" to="/profile">Edit my profile</Link>
          {isAdmin && <button className="btn" onClick={() => setAdding(true)}>Add people</button>}
          {isAdmin && <button className="btn btn-primary" onClick={() => setInviting(true)}>Invite people</button>}
        </div>
      </div>
      <p className="muted">{active} active user{active === 1 ? '' : 's'} · no seat limit</p>
      <table className="table">
        <thead><tr><th>Name</th><th>Email</th><th>Role</th>{isAdmin && types && <th>User type</th>}{isAdmin && <th>Signs in with</th>}<th>Status</th>{isAdmin && <th />}</tr></thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.accountId} className={p.active ? '' : 'inactive'}>
              <td><span className="cell-user"><Avatar user={p} size={28} /> {p.displayName}{p.accountId === user.accountId && <span className="muted"> (you)</span>}{p.guest && <span className="signin-chip guest-chip" title="Sees only the projects and groups they were given">Guest</span>}</span></td>
              <td>{imported(p) ? <span className="muted">Imported from Jira, no email yet</span> : p.emailAddress}</td>
              <td>{isAdmin && p.accountId !== user.accountId ? (
                <Select value={p.role} onChange={(e) => update(p, { role: e.target.value })}><option value="member">Member</option><option value="admin">Admin</option></Select>
              ) : (p.role === 'admin' ? 'Admin' : 'Member')}</td>
              {isAdmin && types && <td>{p.role === 'admin'
                ? <span className="muted small" title="Admins always see everything">Everything (admin)</span>
                : <Select value={p.userTypeId ?? ''} aria-label={`User type of ${p.displayName}`} onChange={(e) => update(p, { userTypeId: e.target.value || null })}>
                  <option value="">{defaultType ? `${defaultType.name} (default)` : 'Default'}</option>
                  {types.filter((t) => !t.isDefault).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>}</td>}
              {isAdmin && <td className="small">
                {(p.signIn ?? []).map((i) => (
                  <span key={i.provider} className="signin-chip" title={`${i.email ?? ''}${i.lastLogin ? ` · last ${new Date(i.lastLogin).toLocaleDateString()}` : ''}`}>
                    {i.provider === 'google' ? <GoogleMark size={12} /> : null}{i.provider === 'google' ? 'Google' : 'SSO'}
                    <button className="icon-btn" aria-label={`Unlink ${i.provider} from ${p.displayName}`} title="Unlink: they'll be linked again by email next time, if allowed"
                      onClick={async () => { if (confirm(`Unlink ${p.displayName}'s ${i.provider === 'google' ? 'Google' : 'single sign-on'} account?`)) { await api.unlinkIdentity(p.accountId, i.provider); load(); } }}>×</button>
                  </span>
                ))}
                {p.hasPassword && <span className="signin-chip">Password</span>}
                {p.provisioned && <span className="signin-chip" title="Created and kept up to date by your identity provider (SCIM)">Provisioned</span>}
                {!p.hasPassword && !(p.signIn ?? []).length && <span className="muted">—</span>}
              </td>}
              <td>{p.active ? <span className="lozenge lozenge-done">Active</span> : <span className="lozenge lozenge-todo">Deactivated</span>}</td>
              {isAdmin && <td className="nowrap">{p.accountId !== user.accountId && (<>
                <button className="link-btn" onClick={() => setEditing(p)}>Edit</button>{' · '}
                {imported(p) && !p.active
                  ? <button className="link-btn" onClick={() => setEditing(p)}>Invite</button>
                  : <button className="link-btn" onClick={() => update(p, { active: !p.active })}>{p.active ? 'Deactivate' : 'Reactivate'}</button>}
              </>)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {isAdmin && <PendingInvitations refresh={invited} />}
      {inviting && <InviteModal onClose={() => setInviting(false)} onDone={() => { setInvited((n) => n + 1); load(); }} />}
      {adding && <AddUser types={types} onClose={() => setAdding(false)} onDone={(u) => { setAdding(false); toast(`${u.displayName} added.`, 'success'); load(); loadMeta(); }} />}
      {editing && <EditPerson person={editing} onClose={() => setEditing(null)} onDone={(u) => { setEditing(null); toast(`${u.displayName} updated.`, 'success'); load(); loadMeta(); }} />}
      {profile && <Profile user={user} onClose={() => setProfile(false)} onDone={(u) => { setUser({ ...user, ...u }); setProfile(false); toast('Profile updated', 'success'); load(); loadMeta(); }} />}
    </div>
  );
}

function AddUser({ types, onClose, onDone }) {
  const [f, setF] = useState({ displayName: '', emailAddress: '', password: '', role: 'member', userTypeId: '' });
  const [error, setError] = useState(null);
  const submit = async (e) => { e.preventDefault(); try { onDone(await api.createUser(f)); } catch (err) { setError(err); } };
  return (
    <Modal title="Add people" onClose={onClose} width={480} footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="au">Add</button></>}>
      <form id="au" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>Full name <input autoFocus value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required /></label>
        <label>Email <input type="email" value={f.emailAddress} onChange={(e) => setF({ ...f, emailAddress: e.target.value })} required /></label>
        <label>Temporary password <input type="text" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></label>
        <label>Role <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="member">Member</option><option value="admin">Admin</option></Select></label>
        {types?.length > 0 && f.role !== 'admin' && (
          <label>User type <Select value={f.userTypeId} onChange={(e) => setF({ ...f, userTypeId: e.target.value })}>
            <option value="">{`${types.find((t) => t.isDefault)?.name ?? 'Default'} (default)`}</option>
            {types.filter((t) => !t.isDefault).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select><span className="muted small">What they see in Trackr. <Link to="/admin/user-types">Manage user types</Link></span></label>
        )}
      </form>
    </Modal>
  );
}

const imported = (p) => /@imported\.invalid$/i.test(p.emailAddress ?? '');

/** Admin: change someone's name, email or password. People imported from Jira get an email and password here to sign in. */
function EditPerson({ person, onClose, onDone }) {
  const wasImported = imported(person);
  const [f, setF] = useState({ displayName: person.displayName, emailAddress: wasImported ? '' : person.emailAddress, password: '', active: wasImported || person.active });
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (f.password && f.password.length < 8) return setError(new Error('Password must be at least 8 characters.'));
    if (wasImported && f.active && !f.password) return setError(new Error('Give them a temporary password so they can sign in.'));
    try {
      onDone(await api.updateUser(person.accountId, { displayName: f.displayName, ...(f.emailAddress ? { emailAddress: f.emailAddress } : {}), ...(f.password ? { password: f.password } : {}), active: f.active }));
    } catch (err) { setError(err); }
  };
  return (
    <Modal title={wasImported ? `Invite ${person.displayName}` : `Edit ${person.displayName}`} onClose={onClose} width={460} footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="ep">Save</button></>}>
      <form id="ep" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        {wasImported && <p className="muted small">{person.displayName} came over from Jira. Add their email and a temporary password, then share them so they can sign in. Their Jira issues and comments are already theirs.</p>}
        <label>Full name <input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required /></label>
        <label>Email <input type="email" value={f.emailAddress} onChange={(e) => setF({ ...f, emailAddress: e.target.value })} required={wasImported && f.active} /></label>
        <label>{wasImported ? 'Temporary password' : 'New password'} <input type="text" autoComplete="new-password" placeholder={wasImported ? 'At least 8 characters' : 'Leave blank to keep current'} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        <label className="checkbox"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Can sign in (active)</label>
      </form>
    </Modal>
  );
}

function Profile({ user, onClose, onDone }) {
  const [f, setF] = useState({ displayName: user.displayName, password: '' });
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (f.password && f.password.length < 8) return setError(new Error('Password must be at least 8 characters.'));
    try { onDone(await api.updateUser(user.accountId, { displayName: f.displayName, ...(f.password ? { password: f.password } : {}) })); } catch (err) { setError(err); }
  };
  return (
    <Modal title="Your profile" onClose={onClose} width={460} footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="pf">Save</button></>}>
      <form id="pf" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>Full name <input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required /></label>
        <label>New password <input type="password" autoComplete="new-password" placeholder="Leave blank to keep current" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
      </form>
    </Modal>
  );
}
