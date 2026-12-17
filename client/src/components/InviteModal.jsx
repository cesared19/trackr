import { useEffect, useState } from 'react';
import { Copy, Plus, X } from 'lucide-react';
import { api, docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal } from './ui.jsx';
import Select from './Select.jsx';
import ChipPicker from './ChipPicker.jsx';
import { tr, locale } from '../i18n.js';

const ROLES = [['viewer', tr("Viewer")], ['member', tr("Member")], ['admin', tr("Admin")]];
const SPACE_ROLES = [['viewer', tr("Viewer")], ['editor', tr("Editor")], ['admin', tr("Admin")]];

/**
 * Invite people by email, as members or guests, with what they'll get: roles in projects, groups and (admins) a user
 * type. A guest gets only that; a member also gets the open projects everyone works in. A project admin who isn't a
 * Trackr admin invites guests to the projects they run; a space admin, to the Docs spaces they run.
 */
export default function InviteModal({ onClose, onDone, project, space }) {
  const { user, projects, toast, can } = useApp();
  const isAdmin = user.role === 'admin';
  const mine = projects.filter((p) => isAdmin || p.myPermissions?.admin);
  const [f, setF] = useState({
    emails: '', kind: 'guest', message: '', userTypeId: '', groupIds: [],
    projects: project ? [{ key: project, role: 'member' }] : !space && mine.length === 1 ? [{ key: mine[0].key, role: 'member' }] : [],
    spaces: space ? [{ key: space, role: 'editor' }] : [],
  });
  const [mySpaces, setMySpaces] = useState([]);
  useEffect(() => { if (can('docs')) docsApi.spaces().then((l) => setMySpaces(l.filter((x) => x.canAdmin))).catch(() => {}); }, [can]);
  const setSpace = (i, patch) => setF({ ...f, spaces: f.spaces.map((p, n) => (n === i ? { ...p, ...patch } : p)) });
  const [types, setTypes] = useState([]);
  const [groups, setGroups] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!isAdmin) return;
    api.userTypes().then((d) => setTypes(d.types)).catch(() => {});
    api.groups().then((d) => setGroups(d.groups.filter((g) => !g.source))).catch(() => {});
  }, [isAdmin]);
  const setProject = (i, patch) => setF({ ...f, projects: f.projects.map((p, n) => (n === i ? { ...p, ...patch } : p)) });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.invite({ ...f, projects: f.projects.filter((p) => p.key), spaces: f.spaces.filter((p) => p.key), userTypeId: f.userTypeId || null });
      setResult(r);
      onDone?.();
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  if (result) {
    return (
      <Modal title={tr("Invitations sent")} onClose={onClose} width={560} footer={<><span className="spacer" /><button className="btn btn-primary" onClick={onClose}>{tr("Done")}</button></>}>
        <div className="form">
          <p>{result.sent.length === 1 ? tr("{0} was invited.", [result.sent[0].email]) : tr("{0} people were invited.", [result.sent.length])}
            {' '}{result.emailConfigured ? tr("They get an email with a link to join (valid for 7 days).") : tr("Email isn't set up on this server, so send them their link yourself.")}</p>
          {result.sent.some((s) => s.link) && (
            <div className="invite-links">
              {result.sent.map((s) => s.link && (
                <div key={s.id} className="copy-field">
                  <input readOnly value={s.link} aria-label={tr("Invitation link for {0}", [s.email])} onFocus={(e) => e.target.select()} />
                  <button type="button" className="btn" aria-label={tr("Copy the link for {0}", [s.email])} onClick={() => { navigator.clipboard?.writeText(s.link); toast(tr("Copied")); }}><Copy size={15} /></button>
                </div>
              ))}
              <p className="muted small">{tr("Each link lets one person make an account with the access above. Share it only with them.")}</p>
            </div>
          )}
          {result.skipped.length > 0 && (
            <div className="banner">{tr("Not invited:")} {result.skipped.map((s) => `${s.email} (${s.reason})`).join('; ')}.</div>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={tr("Invite people")} onClose={onClose} width={600}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="invite-form" disabled={busy}>{tr("Send invitations")}</button></>}>
      <form id="invite-form" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>{tr("Email addresses")}
          <textarea rows={2} value={f.emails} onChange={(e) => setF({ ...f, emails: e.target.value })} placeholder={tr("ana@partner.com, luis@partner.com")} required autoFocus />
          <span className="muted small">{tr("Separate several with commas or new lines.")}</span>
        </label>
        <fieldset className="share-choice">
          <legend>{tr("Invite them as")}</legend>
          <label className="radio"><input type="radio" name="kind" checked={f.kind === 'guest'} onChange={() => setF({ ...f, kind: 'guest' })} />
            <span><strong>{tr("Guests")}</strong> <span className="muted small">{tr("only see the projects, spaces and groups below; for people outside your organization")}</span></span></label>
          <label className="radio"><input type="radio" name="kind" checked={f.kind === 'member'} disabled={!isAdmin} onChange={() => setF({ ...f, kind: 'member' })} />
            <span><strong>{tr("Members")}</strong> <span className="muted small">{isAdmin ? tr("like everyone else: also every open project") : tr("only Trackr admins invite members")}</span></span></label>
        </fieldset>
        <div>
          <div className="small strong">{tr("Projects")}</div>
          {f.projects.map((p, i) => (
            <div key={i} className="invite-project">
              <Select value={p.key} onChange={(e) => setProject(i, { key: e.target.value })} aria-label={tr("Project")} searchable={mine.length > 6}>
                <option value="">{tr("Choose a project…")}</option>
                {mine.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
              </Select>
              <Select value={p.role} onChange={(e) => setProject(i, { role: e.target.value })} aria-label={tr("Role in {0}", [p.key || tr('the project')])}>
                {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
              <button type="button" className="icon-btn" aria-label={tr("Remove this project")} onClick={() => setF({ ...f, projects: f.projects.filter((_, n) => n !== i) })}><X size={16} /></button>
            </div>
          ))}
          <button type="button" className="link-btn small" onClick={() => setF({ ...f, projects: [...f.projects, { key: '', role: 'member' }] })}><Plus size={14} /> {tr("Add a project")}</button>
        </div>
        {(mySpaces.length > 0 || f.spaces.length > 0) && (
          <div>
            <div className="small strong">{tr("Docs spaces")}</div>
            {f.spaces.map((p, i) => (
              <div key={i} className="invite-project">
                <Select value={p.key} onChange={(e) => setSpace(i, { key: e.target.value })} aria-label={tr("Space")} searchable={mySpaces.length > 6}>
                  <option value="">{tr("Choose a space…")}</option>
                  {mySpaces.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
                </Select>
                <Select value={p.role} onChange={(e) => setSpace(i, { role: e.target.value })} aria-label={tr("Role in {0}", [p.key || tr('the space')])}>
                  {SPACE_ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
                <button type="button" className="icon-btn" aria-label={tr("Remove this space")} onClick={() => setF({ ...f, spaces: f.spaces.filter((_, n) => n !== i) })}><X size={16} /></button>
              </div>
            ))}
            <button type="button" className="link-btn small" onClick={() => setF({ ...f, spaces: [...f.spaces, { key: '', role: 'editor' }] })}><Plus size={14} /> {tr("Add a space")}</button>
          </div>
        )}
        {isAdmin && groups.length > 0 && (
          <label htmlFor="invite-groups">{tr("Groups")}
            <ChipPicker id="invite-groups" placeholder={tr("Add a team or group…")} value={f.groupIds} onChange={(v) => setF({ ...f, groupIds: v })}
              options={groups.map((g) => ({ value: g.id, label: g.path.length ? `${g.name} (${g.path.join(' › ')})` : g.name }))} />
          </label>
        )}
        {isAdmin && (
          <label>{tr("User type")}
            <Select value={f.userTypeId} onChange={(e) => setF({ ...f, userTypeId: e.target.value })} aria-label={tr("User type")}>
              <option value="">{f.kind === 'guest' ? tr("Guest (issues, boards and docs)") : tr("The default user type")}</option>
              {types.map((t) => <option key={t.id} value={t.id}>{tr(t.name)}</option>)}
            </Select>
            <span className="muted small">{tr("Which parts of Trackr they see; their projects and groups decide which work.")}</span>
          </label>
        )}
        <label>{tr("Message")} <span className="muted small">{tr("(optional, in the email)")}</span>
          <textarea rows={2} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} maxLength={1000} />
        </label>
      </form>
    </Modal>
  );
}

/** Pending invitations, for People (admins see all; others the ones they sent). */
export function PendingInvitations({ refresh, project, space }) {
  const { toast } = useApp();
  const [list, setList] = useState(null);
  const load = () => api.invitations().then((d) => setList(d.invitations.filter((i) => i.status !== 'accepted' && (!project || i.projects.some((p) => p.key === project)) && (!space || (i.spaces ?? []).some((p) => p.key === space))))).catch(() => setList([]));
  useEffect(() => { load(); }, [refresh]);
  if (!list?.length) return null;
  return (
    <section className="invitations">
      <h2>{tr("Invitations")}</h2>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>{tr("Email")}</th><th>{tr("As")}</th><th>{tr("Gives")}</th><th>{tr("Invited by")}</th><th>{tr("Status")}</th><th /></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td>{i.email}</td>
                <td>{i.kind === 'guest' ? <span className="signin-chip">{tr("Guest")}</span> : tr("Member")}</td>
                <td className="small">{[...i.projects.map((p) => `${p.key} (${p.role})`), ...(i.spaces ?? []).map((p) => `${p.name} space (${p.role})`), ...i.groups.map((g) => g.name)].join(', ') || '—'}</td>
                <td className="small">{i.invitedBy?.displayName}</td>
                <td className="small">{i.status === 'expired' ? <span className="danger-text">{tr("Expired")}</span> : tr("Until {0}", [new Date(i.expires).toLocaleDateString(locale())])}</td>
                <td className="nowrap">{i.canManage && (<>
                  <button className="link-btn" onClick={async () => {
                    const r = await api.resendInvitation(i.id);
                    if (r.link) { navigator.clipboard?.writeText(r.link); toast(tr("Sent again; the new link is copied"), 'success'); } else toast(tr("Sent again"), 'success');
                    load();
                  }}>{tr("Resend")}</button>{' · '}
                  <button className="link-btn danger" onClick={async () => { if (confirm(tr("Withdraw the invitation for {0}?", [i.email]))) { await api.withdrawInvitation(i.id); load(); } }}>{tr("Withdraw")}</button>
                </>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
