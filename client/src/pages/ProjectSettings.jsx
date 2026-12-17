import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, Spinner, UserSelect, formatDate, IssueTypeIcon } from '../components/ui.jsx';
import { fieldMetaChanged } from '../fieldsMeta.js';
import Select from '../components/Select.jsx';
import DatePicker from '../components/DatePicker.jsx';
import { GroupIcon, KIND, flatTree, groupTree } from './Groups.jsx';
import InviteModal, { PendingInvitations } from '../components/InviteModal.jsx';
import Workflow from './Workflow.jsx';
import SecurityLevels from './SecurityLevels.jsx';
import PermissionScheme from './PermissionScheme.jsx';
import Automation from './Automation.jsx';
import AuditLog from './AuditLog.jsx';
import { ProjectFeatures } from './ProjectPages.jsx';
import ProjectNotifications from './ProjectNotifications.jsx';
import { tr } from '../i18n.js';

const TABS = [['details', tr("Details")], ['features', tr("Features")], ['access', tr("Access")], ['permissions', tr("Permissions")], ['workflow', tr("Workflow")], ['automation', tr("Automation")], ['notifications', tr("Notifications")], ['security', tr("Security")], ['fields', tr("Fields")], ['components', tr("Components")], ['versions', tr("Versions")], ['audit', tr("Audit log")]];
const TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
const typeLabel = (t) => (t === 'Subtask' ? tr("Sub-task") : tr(t));
const CUSTOM_TYPES = {
  text: tr("Short text"), paragraph: tr("Paragraph"), number: tr("Number"), date: tr("Date"),
  select: tr("Dropdown (one choice)"), multiselect: tr("Dropdown (several choices)"), user: tr("Person"), url: tr("Web link"),
};
const ABOUT = {
  priority: tr("How urgent it is to work on."),
  severity: tr("How bad the problem is for the people it affects. You choose the options."),
  labels: tr("Free tags, suggested from the project as you type."),
  components: tr("Parts of the product, from the Components tab."),
  fixVersions: tr("The release the work ships in, from the Versions tab."),
  versions: tr("Releases where the problem shows up."),
  storyPoints: tr("Size estimate used by sprint reports and velocity."),
  environment: tr("Device, browser, OS or setup where it happens."),
  startDate: tr("When work is planned to start."),
  duedate: tr("When it has to be done."),
  timetracking: tr("Original and remaining estimate, and a work log."),
  resolution: tr("Why a done issue was closed: Done, Won't Do, Duplicate or Cannot Reproduce."),
  flagged: tr("Mark an issue as blocked; flagged cards stand out on boards."),
  issuelinks: tr("Blocks, is blocked by, duplicates, clones and relates to."),
};

export default function ProjectSettings() {
  const { projectKey } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'details';
  const { user } = useApp();
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api.project(projectKey).then(setP).catch(setError); }, [projectKey]);
  if (error && !p) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!p) return <div className="page"><Spinner /></div>;
  // project admins: the lead, members with the admin role, and site admins
  const canEdit = p.myPermissions?.admin ?? (user.role === 'admin' || p.lead?.accountId === user.accountId);

  return (
    <div className="page project-settings">
      <h1>{tr("Project settings")}</h1>
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setParams(k === 'details' ? {} : { tab: k })}>{label}</button>
        ))}
      </div>
      {!canEdit && <div className="banner">{tr("Only this project's admins can change these settings.")}</div>}
      {tab === 'details' && <Details p={p} setP={setP} canEdit={canEdit} />}
      {tab === 'access' && <Access p={p} setP={setP} canEdit={canEdit} />}
      {tab === 'workflow' && <Workflow projectKey={p.key} canEdit={canEdit} />}
      {tab === 'security' && <SecurityLevels projectKey={p.key} canEdit={canEdit} />}
      {tab === 'permissions' && <PermissionScheme projectKey={p.key} />}
      {tab === 'automation' && (canEdit ? <Automation projectKey={p.key} /> : <p className="muted">{tr("Only the project's admins see its automation rules.")}</p>)}
      {tab === 'fields' && <Fields projectKey={p.key} canEdit={canEdit} />}
      {tab === 'components' && <Components projectKey={p.key} canEdit={canEdit} />}
      {tab === 'versions' && <Versions projectKey={p.key} canEdit={canEdit} />}
      {tab === 'notifications' && (canEdit ? <ProjectNotifications projectKey={p.key} /> : <p className="muted">{tr("Only the project's admins change who gets notified.")}</p>)}
      {tab === 'features' && <ProjectFeatures projectKey={p.key} />}
      {tab === 'audit' && (canEdit ? <AuditLog projectKey={p.key} /> : <p className="muted">{tr("Only the project's admins see its audit log.")}</p>)}
    </div>
  );
}

const ACCESS = [
  ['open', tr("Open"), tr("Everyone in Trackr can see the project and work on its issues.")],
  ['limited', tr("Limited"), tr("Everyone can see the issues and comment; only members create and change them.")],
  ['private', tr("Private"), tr("Only members see the project. To everyone else it doesn't exist.")],
];
const ROLES = [
  ['viewer', tr("Viewer"), tr("sees the issues and comments")],
  ['member', tr("Member"), tr("also creates and changes issues")],
  ['admin', tr("Admin"), tr("also changes the settings and members")],
];

/** Who can see and change the project: an access level, and members with a role. */
function Access({ p, setP, canEdit }) {
  const { users, toast, loadMeta, user } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState({ who: '', role: 'member' }); // who: u:<accountId> or g:<groupId>
  const [allGroups, setAllGroups] = useState([]);
  const [inviting, setInviting] = useState(false);
  const [invited, setInvited] = useState(0);
  useEffect(() => { api.groups().then((d) => setAllGroups(flatTree(groupTree(d.groups)))).catch(() => {}); }, []);
  useEffect(() => { api.projectAccess(p.key).then(setData).catch(setError); }, [p.key]);
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const act = async (fn, msg) => {
    try { const d = await fn(); setData(d); setError(null); if (msg) toast(msg, 'success'); return d; } catch (e) { setError(e); return null; }
  };
  const setLevel = async (level) => {
    if (level === data.access) return;
    if (level === 'private' && !confirm(tr("Make {0} private? Only its members{1} and administrators will see it.", [p.name, data.members.length ? '' : ' (none yet besides the lead)']))) return;
    const d = await act(() => api.setProjectAccess(p.key, level), `${p.name} is now ${level}.`);
    if (d) { setP({ ...p, access: d.access }); loadMeta(); }
  };
  const memberIds = new Set([...data.members.map((m) => m.accountId), data.lead?.accountId]);
  const candidates = users.filter((u) => !memberIds.has(u.accountId) && u.active !== false);
  const groupIds = new Set((data.groups ?? []).map((g) => g.id));
  const groupCandidates = allGroups.filter((g) => !groupIds.has(g.id));
  const roleWord = (r) => (r === 'admin' ? 'an admin' : `a ${r}`);
  const defaultRole = { open: 'Member', limited: 'Viewer', private: null }[data.access];
  return (
    <div className="narrow-col access-tab">
      <ErrorBanner error={error} />
      <h2>{tr("Who can see it")}</h2>
      <div className="access-levels" role="radiogroup" aria-label={tr("Access")}>
        {ACCESS.map(([k, label, about]) => (
          <label key={k} className={`radio-card ${data.access === k ? 'active' : ''}`}>
            <input type="radio" name="access" value={k} checked={data.access === k} disabled={!canEdit} onChange={() => setLevel(k)} />
            <span><strong>{label}</strong><small>{about}</small></span>
          </label>
        ))}
      </div>
      <h2>{tr("Members")}</h2>
      <p className="muted small">
        {defaultRole ? tr("Everyone else counts as a {0}. ", [defaultRole.toLowerCase()]) : tr("Nobody else can see the project. ")}
        {ROLES.map(([, l, what]) => `${l} ${what}`).join('; ')}{tr(". The project lead is always an admin.")}
      </p>
      {canEdit && (
        <form className="add-member" onSubmit={async (e) => {
          e.preventDefault();
          if (!adding.who) return;
          const [t, id] = adding.who.split(':');
          const name = t === 'g' ? allGroups.find((g) => g.id === id)?.name : users.find((u) => u.accountId === id)?.displayName;
          const done = await act(() => (t === 'g' ? api.setProjectGroup(p.key, id, adding.role) : api.setProjectMember(p.key, id, adding.role)), `${name} added as ${roleWord(adding.role)}.`);
          if (done) setAdding({ who: '', role: adding.role });
        }}>
          <Select value={adding.who} onChange={(e) => setAdding({ ...adding, who: e.target.value })} searchable aria-label={tr("Person or group to add")}>
            <option value="">{tr("Add a person or group…")}</option>
            {groupCandidates.length > 0 && (
              <optgroup label={tr("Organizations, teams and groups")}>
                {groupCandidates.map((g) => <option key={g.id} value={`g:${g.id}`} icon={<GroupIcon kind={g.kind} />} hint={`${g.memberCount} ${g.memberCount === 1 ? 'person' : 'people'}`}>{g.name}</option>)}
              </optgroup>
            )}
            <optgroup label={tr("People")}>
              {candidates.map((u) => <option key={u.accountId} value={`u:${u.accountId}`}>{u.displayName}</option>)}
            </optgroup>
          </Select>
          <Select value={adding.role} onChange={(e) => setAdding({ ...adding, role: e.target.value })} aria-label={tr("Role for the new member")}>
            {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
          <button className="btn btn-primary" disabled={!adding.who}>{tr("Add")}</button>
        </form>
      )}
      {canEdit && (
        <p className="small"><button type="button" className="link-btn" onClick={() => setInviting(true)}>{tr("Invite someone by email")}</button>
          <span className="muted"> {tr("— a guest from outside, who will see only this project (and what else you give them).")}</span></p>
      )}
      {inviting && <InviteModal project={p.key} onClose={() => setInviting(false)} onDone={() => { setInvited((n) => n + 1); api.projectAccess(p.key).then(setData).catch(() => {}); }} />}
      <table className="table members-table">
        <thead><tr><th>{tr("Person or group")}</th><th>{tr("Role")}</th><th /></tr></thead>
        <tbody>
          {data.lead && <tr><td>{data.lead.displayName}</td><td>{tr("Admin")} <span className="muted small">{tr("(project lead)")}</span></td><td /></tr>}
          {data.members.filter((m) => m.accountId !== data.lead?.accountId).map((m) => (
            <tr key={m.accountId}>
              <td>{m.displayName}{m.accountId === user.accountId && <span className="muted small"> {tr("(you)")}</span>}</td>
              <td>{canEdit ? (
                <Select value={m.projectRole} onChange={(e) => act(() => api.setProjectMember(p.key, m.accountId, e.target.value), `${m.displayName} is now ${e.target.value === 'admin' ? 'an admin' : `a ${e.target.value}`}.`)} aria-label={tr("Role of {0}", [m.displayName])}>
                  {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              ) : ROLES.find(([k]) => k === m.projectRole)?.[1]}</td>
              <td>{canEdit && <button className="link-btn danger" onClick={() => act(() => api.removeProjectMember(p.key, m.accountId), `${m.displayName} removed.`)}>{tr("Remove")}</button>}</td>
            </tr>
          ))}
          {(data.groups ?? []).map((g) => (
            <tr key={`g${g.id}`}>
              <td><span className="cell-user"><GroupIcon kind={g.kind} /> <Link to={`/admin/groups?group=${g.id}`}>{g.name}</Link> <span className="muted small">{KIND[g.kind].label.toLowerCase()} · {g.memberCount} {g.memberCount === 1 ? 'person' : 'people'}</span></span></td>
              <td>{canEdit ? (
                <Select value={g.projectRole} onChange={(e) => act(() => api.setProjectGroup(p.key, g.id, e.target.value), tr("Everyone in {0} is now {1}.", [g.name, roleWord(e.target.value)]))} aria-label={tr("Role of {0}", [g.name])}>
                  {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              ) : ROLES.find(([k]) => k === g.projectRole)?.[1]}</td>
              <td>{canEdit && <button className="link-btn danger" onClick={() => act(() => api.removeProjectGroup(p.key, g.id), `${g.name} removed.`)}>{tr("Remove")}</button>}</td>
            </tr>
          ))}
          {!data.members.length && !(data.groups ?? []).length && <tr><td colSpan={3} className="muted empty">{tr("No members yet.")}</td></tr>}
        </tbody>
      </table>
      {canEdit && <PendingInvitations project={p.key} refresh={invited} />}
    </div>
  );
}

function Details({ p, setP, canEdit }) {
  const { user, loadMeta, toast } = useApp();
  const nav = useNavigate();
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.updateProject(p.key, { name: p.name, description: p.description, leadAccountId: p.lead?.accountId ?? null, projectTypeKey: p.projectTypeKey });
      await loadMeta(); toast(tr("Project details saved"), 'success'); setError(null);
    } catch (err) { setError(err); }
  };
  const del = async () => {
    if (prompt(tr("This permanently deletes {0} and all {1} issues. Type the project key ({2}) to confirm.", [p.name, p.issueCount, p.key])) !== p.key) return;
    try { await api.deleteProject(p.key); await loadMeta(); toast(tr("Project deleted")); nav('/projects'); } catch (err) { setError(err); }
  };
  return (
    <div className="narrow-col">
      <form className="form" onSubmit={save}>
        <ErrorBanner error={error} />
        <fieldset disabled={!canEdit}>
          <label>{tr("Name")} <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} required /></label>
          <label>{tr("Key")} <input value={p.key} disabled /><span className="muted small">{tr("Project keys can't be changed after creation.")}</span></label>
          <label>{tr("Board type")}
            <Select value={p.projectTypeKey} onChange={(e) => setP({ ...p, projectTypeKey: e.target.value })}>
              <option value="scrum">{tr("Scrum (backlog + sprints)")}</option><option value="kanban">{tr("Kanban (continuous flow)")}</option>
            </Select>
          </label>
          <label>{tr("Project lead")} <UserSelect value={p.lead?.accountId} current={p.lead} emptyLabel="No lead" onChange={(v) => setP({ ...p, lead: v ? { accountId: v } : null })} /></label>
          <label>{tr("Description")} <textarea rows={4} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></label>
          <button className="btn btn-primary">{tr("Save")}</button>
        </fieldset>
      </form>
      {user.role === 'admin' && (
        <div className="danger-zone">
          <h3>{tr("Delete project")}</h3>
          <p className="muted small">{tr("Removes the project, its board, sprints and all issues.")}</p>
          <button className="btn btn-danger" onClick={del}>{tr("Delete project")}</button>
        </div>
      )}
    </div>
  );
}

/** Which issue types use a field: All, or a chosen set. */
function TypePicker({ value, onChange, disabled, label }) {
  const all = value == null;
  const toggle = (t) => {
    const cur = all ? [...TYPES] : value;
    const next = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t];
    onChange(next.length === TYPES.length ? null : next);
  };
  return (
    <div className="type-picker" role="group" aria-label={label}>
      <button type="button" className={`chip small-chip${all ? ' on' : ''}`} disabled={disabled} aria-pressed={all} onClick={() => onChange(all ? ['Bug'] : null)}>{tr("All types")}</button>
      {TYPES.map((t) => {
        const on = all || value.includes(t);
        return (
          <button key={t} type="button" className={`chip small-chip${on && !all ? ' on' : ''}`} disabled={disabled} aria-pressed={on}
            title={typeLabel(t)} onClick={() => toggle(t)}>
            <IssueTypeIcon type={t} size={14} /> <span className="type-name">{typeLabel(t)}</span>
          </button>
        );
      })}
    </div>
  );
}

const SCREEN_MODES = [['optional', tr("Optional")], ['required', tr("Required")], ['view', tr("Issue only")]];
const NO_REQUIRED = new Set(['priority', 'resolution', 'flagged', 'issuelinks']);
const EDIT_MODES = [['editable', tr("Editable")], ['readonly', tr("Read-only")], ['hidden', tr("Hidden")]];
/**
 * Fields → Screens: for each field and issue type, whether it's on the Create screen (optional or required) or only
 * on the issue, to fill in later. Required fields can't be emptied afterwards; the server checks both.
 */
function Screens({ meta, projectKey, canEdit, dirty, onSaved }) {
  const { toast } = useApp();
  // two screens: Create (what a new issue asks for) and the issue itself (what can be changed afterwards)
  const [screen, setScreen] = useState('create');
  const source = screen === 'create' ? meta.screens : meta.editScreens;
  const [drafts, setDrafts] = useState({ create: meta.screens, issue: meta.editScreens });
  const [error, setError] = useState(null);
  useEffect(() => setDrafts({ create: meta.screens, issue: meta.editScreens }), [meta]);
  const draft = drafts[screen];
  const setDraft = (fn) => setDrafts((d) => ({ ...d, [screen]: fn(d[screen]) }));
  if (!draft) return null;
  const MODES = screen === 'create' ? SCREEN_MODES : EDIT_MODES;
  const rows = [
    ...(meta.alwaysOn ?? []).map((f) => ({ id: f.id, name: f.name })),
    ...meta.fields.filter((f) => f.on).map((f) => ({ id: f.id, name: f.name })),
    ...meta.custom.filter((c) => c.on).map((c) => ({ id: c.key, name: c.name, custom: true })),
  ].filter((r) => draft[r.id]);
  const changed = JSON.stringify(drafts.create) !== JSON.stringify(meta.screens) || JSON.stringify(drafts.issue) !== JSON.stringify(meta.editScreens);
  void source;
  const set = (id, type, mode) => setDraft((d) => ({ ...d, [id]: { ...d[id], [type]: mode } }));
  const setRow = (id, mode) => setDraft((d) => ({ ...d, [id]: Object.fromEntries(Object.entries(d[id]).map(([t, m]) => [t, m === 'off' ? m : mode])) }));
  const save = async () => {
    try {
      const m = await api.saveScreens(projectKey, drafts.create, drafts.issue);
      onSaved(m); setError(null); toast(tr("Screens saved"), 'success');
    } catch (e) { setError(e); }
  };
  return (
    <section className="settings-card" id="screens">
      <div className="section-head"><h2>{tr("Screens")}</h2>
        <div className="seg" role="tablist" aria-label={tr("Screen")}>
          <button role="tab" aria-selected={screen === 'create'} className={screen === 'create' ? 'active' : ''} onClick={() => setScreen('create')}>{tr("Create screen")}</button>
          <button role="tab" aria-selected={screen === 'issue'} className={screen === 'issue' ? 'active' : ''} onClick={() => setScreen('issue')}>{tr("Issue screen")}</button>
        </div>
      </div>
      {screen === 'create' ? (
        <p className="muted small"><strong>{tr("Optional")}</strong>{tr(": on Create and on the issue.")} <strong>{tr("Required")}</strong>{tr(": needed to create it.")} <strong>{tr("Issue only")}</strong>{tr(": set once the issue exists. A dash: the type doesn't use the field.")}</p>
      ) : (
        <p className="muted small"><strong>{tr("Editable")}</strong>{tr(": by anyone who can change the issue.")} <strong>{tr("Read-only")}</strong>{tr(": only through a workflow transition, or by admins.")} <strong>{tr("Hidden")}</strong>{tr(": not shown on the issue.")}</p>
      )}
      {dirty && <div className="banner small">{tr("Save or discard the field changes above first.")}</div>}
      <ErrorBanner error={error} />
      <div className="table-wrap"><table className="table screens-table">
        <thead><tr><th>{tr("Field")}</th>{TYPES.map((t) => <th key={t}><span className="cell-user"><IssueTypeIcon type={t} size={14} /> {typeLabel(t)}</span></th>)}{canEdit && <th className="muted small">{tr("Whole row")}</th>}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><strong>{r.custom ? r.name : tr(r.name)}</strong>{r.custom && <div className="muted small">{tr("project field")}</div>}</td>
              {TYPES.map((t) => {
                const m = draft[r.id][t];
                if (m === 'off') return <td key={t} className="muted" title={tr("{0} doesn't use {1}", [typeLabel(t), r.name])}>—</td>;
                return (
                  <td key={t}>
                    <Select value={m} disabled={!canEdit} onChange={(e) => set(r.id, t, e.target.value)} aria-label={tr("{0} for {1}", [r.name, typeLabel(t)])}>
                      {MODES.filter(([k]) => k !== 'required' || !NO_REQUIRED.has(r.id)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </Select>
                  </td>
                );
              })}
              {canEdit && (
                <td>
                  <Select value="" onChange={(e) => e.target.value && setRow(r.id, e.target.value)} aria-label={tr("{0} for every issue type", [r.name])}>
                    <option value="">{tr("Set all…")}</option>
                    {MODES.filter(([k]) => k !== 'required' || !NO_REQUIRED.has(r.id)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </Select>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table></div>
      {canEdit && (
        <div className="btn-row">
          <button className="btn btn-primary" disabled={!changed} onClick={save}>{tr("Save screens")}</button>
          {changed && <button className="btn btn-subtle" onClick={() => setDrafts({ create: meta.screens, issue: meta.editScreens })}>{tr("Discard changes")}</button>}
        </div>
      )}
    </section>
  );
}

function Fields({ projectKey, canEdit }) {
  const { toast } = useApp();
  const [meta, setMeta] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // custom field being added or edited
  const load = useCallback(() => api.fieldConfig(projectKey).then((m) => { setMeta(m); setDraft(m.fields); }).catch(setError), [projectKey]);
  useEffect(() => { load(); }, [load]);
  if (!draft) return error ? <ErrorBanner error={error} /> : <Spinner />;

  const dirty = JSON.stringify(draft) !== JSON.stringify(meta.fields);
  const set = (id, patch) => setDraft(draft.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const save = async () => {
    try {
      const m = await api.saveFieldConfig(projectKey, draft);
      setMeta(m); setDraft(m.fields); setError(null);
      fieldMetaChanged(projectKey);
      toast(tr("Fields saved"), 'success');
    } catch (e) { setError(e); }
  };
  const removeCustom = async (c) => {
    if (!confirm(tr("Delete the field \"{0}\"? Its values on every issue are deleted too.", [c.name]))) return;
    try { await api.deleteCustomField(projectKey, c.id); fieldMetaChanged(projectKey); load(); } catch (e) { toast(e.message, 'error'); }
  };
  const toggleCustom = async (c) => {
    try { await api.updateCustomField(projectKey, c.id, { on: !c.on }); fieldMetaChanged(projectKey); load(); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="fields-settings">
      <p className="muted">{tr("The fields this project uses, and which issue types show them. Turning one off keeps its saved values. Required fields are set under")} <a href="#screens">{tr("Screens")}</a>.</p>
      <ErrorBanner error={error} />
      <section className="settings-card">
        <div className="table-wrap"><table className="table fields-table">
          <thead><tr><th>{tr("Field")}</th><th>{tr("Used")}</th><th>{tr("Issue types")}</th></tr></thead>
          <tbody>
            {draft.map((f) => (
              <tr key={f.id} className={f.on ? '' : 'off'}>
                <td>
                  <strong>{tr(f.name)}</strong>
                  <div className="muted small">{ABOUT[f.id]}</div>
                  {f.id === 'severity' && f.on && (
                    <OptionsEditor value={f.options} disabled={!canEdit} onChange={(options) => set('severity', { options })} label={tr("Severity options")} />
                  )}
                </td>
                <td><Switch checked={f.on} disabled={!canEdit} label={tr("Use {0}", [f.name])} onChange={(on) => set(f.id, { on })} /></td>
                <td><TypePicker value={f.types} disabled={!canEdit || !f.on} label={tr("Issue types for {0}", [f.name])} onChange={(types) => set(f.id, { types })} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {canEdit && (
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!dirty} onClick={save}>{tr("Save fields")}</button>
            {dirty && <button className="btn btn-subtle" onClick={() => setDraft(meta.fields)}>{tr("Discard changes")}</button>}
          </div>
        )}
      </section>

      <section className="settings-card">
        <div className="section-head">
          <h2>{tr("Project fields")}</h2>
          {canEdit && <button className="btn" onClick={() => setEditing({})}><Plus size={16} /> {tr("Add field")}</button>}
        </div>
        <p className="muted small">{tr("Fields Trackr doesn't have, like \"Customer\" or \"Team\". Search them with")} <code>"Field name" = value</code>.</p>
        {meta.custom.length === 0 ? <p className="muted">{tr("No project fields yet.")}</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{tr("Field")}</th><th>{tr("Type")}</th><th>{tr("Issue types")}</th><th>{tr("Used")}</th><th /></tr></thead>
            <tbody>{meta.custom.map((c) => (
              <tr key={c.id} className={c.on ? '' : 'off'}>
                <td><strong>{c.name}</strong>{c.required && <span className="req"> *</span>}
                  {c.options.length > 0 && <div className="muted small">{c.options.join(' · ')}</div>}
                  <div className="muted small"><code>{c.key}</code></div></td>
                <td>{CUSTOM_TYPES[c.type]}</td>
                <td>{c.types ? c.types.map(typeLabel).join(', ') : tr("All")}</td>
                <td><Switch checked={c.on} disabled={!canEdit} label={tr("Use {0}", [c.name])} onChange={() => toggleCustom(c)} /></td>
                <td className="num">{canEdit && <>
                  <button className="icon-btn" title={tr("Edit")} aria-label={tr("Edit {0}", [c.name])} onClick={() => setEditing(c)}><Pencil size={16} /></button>
                  <button className="icon-btn" title={tr("Delete")} aria-label={tr("Delete {0}", [c.name])} onClick={() => removeCustom(c)}><Trash2 size={16} /></button>
                </>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <Screens meta={meta} projectKey={projectKey} canEdit={canEdit && !dirty} dirty={dirty} onSaved={(m) => { setMeta(m); setDraft(m.fields); fieldMetaChanged(projectKey); }} />
      {editing && <CustomFieldForm projectKey={projectKey} field={editing.id ? editing : null} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); fieldMetaChanged(projectKey); load(); }} />}
    </div>
  );
}

function Switch({ checked, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      className={`switch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)}><span /></button>
  );
}

function OptionsEditor({ value, onChange, disabled, label }) {
  const [text, setText] = useState('');
  const add = () => {
    const v = text.trim();
    if (v && !value.some((o) => o.toLowerCase() === v.toLowerCase())) onChange([...value, v]);
    setText('');
  };
  const move = (i, d) => { const n = [...value]; [n[i], n[i + d]] = [n[i + d], n[i]]; onChange(n); };
  return (
    <div className="options-editor" aria-label={label}>
      <ol>
        {value.map((o, i) => (
          <li key={o}>
            <span>{o}</span>
            {!disabled && <>
              <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={tr("Move {0} up", [o])}><ArrowUp size={15} /></button>
              <button type="button" className="icon-btn" disabled={i === value.length - 1} onClick={() => move(i, 1)} aria-label={tr("Move {0} down", [o])}><ArrowDown size={15} /></button>
              <button type="button" className="icon-btn" disabled={value.length === 1} onClick={() => onChange(value.filter((x) => x !== o))} aria-label={tr("Remove {0}", [o])}><X size={15} /></button>
            </>}
          </li>
        ))}
      </ol>
      {!disabled && (
        <div className="options-add">
          <input value={text} placeholder={tr("Add an option")} aria-label={tr("New option for {0}", [label])} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <button type="button" className="btn" onClick={add} disabled={!text.trim()}>{tr("Add")}</button>
        </div>
      )}
      <span className="muted small">{tr("Listed from most to least severe.")}</span>
    </div>
  );
}

function CustomFieldForm({ projectKey, field, onClose, onSaved }) {
  const [f, setF] = useState(field ? { ...field } : { name: '', type: 'text', options: [], types: null, required: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const hasOptions = f.type === 'select' || f.type === 'multiselect';
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const body = { name: f.name, type: f.type, options: hasOptions ? f.options : [], types: f.types, required: f.required };
      if (field) await api.updateCustomField(projectKey, field.id, body); else await api.createCustomField(projectKey, body);
      onSaved();
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <Modal title={field ? tr("Edit {0}", [field.name]) : tr("Add a project field")} onClose={onClose} width={560} footer={<>
      <span className="spacer" />
      <button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button>
      <button className="btn btn-primary" form="custom-field" disabled={busy || !f.name.trim() || (hasOptions && !f.options.length)}>{field ? tr("Save") : tr("Add field")}</button>
    </>}>
      <form id="custom-field" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>{tr("Name")} <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tr("Steps to reproduce")} maxLength={80} /></label>
        <label>{tr("Type")}
          <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {Object.entries(CUSTOM_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          {field && field.type !== f.type && <span className="muted small">{tr("Values already saved that don't fit the new type stay as they are until someone edits them.")}</span>}
        </label>
        {hasOptions && (
          <div className="form-field"><span className="field-title">{tr("Options")}</span>
            <OptionsEditor value={f.options} onChange={(options) => setF({ ...f, options })} label={tr("Options")} />
          </div>
        )}
        <div className="form-field"><span className="field-title">{tr("Show on")}</span>
          <TypePicker value={f.types} onChange={(types) => setF({ ...f, types })} label={tr("Issue types")} />
        </div>
        <label className="checkbox"><input type="checkbox" checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} /> {tr("Required when creating an issue")}</label>
      </form>
    </Modal>
  );
}

export function Components({ projectKey, canEdit }) {
  const { toast } = useApp();
  const [items, setItems] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.components(projectKey).then(setItems).catch(setError), [projectKey]);
  useEffect(() => { load(); }, [load]);
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { name: form.name, description: form.description, leadAccountId: form.leadAccountId ?? null };
      if (form.id) await api.updateComponent(form.id, body); else await api.createComponent({ ...body, project: projectKey });
      setForm(null); setError(null); fieldMetaChanged(projectKey); load();
    } catch (err) { setError(err); }
  };
  const del = async (c) => {
    if (!confirm(tr("Delete the component \"{0}\"?{1}", [c.name, c.issueCount ? ` It's on ${c.issueCount} issue${c.issueCount === 1 ? '' : 's'}; they keep their other components.` : '']))) return;
    try { await api.deleteComponent(c.id); fieldMetaChanged(projectKey); load(); } catch (err) { toast(err.message, 'error'); }
  };
  if (!items) return error ? <ErrorBanner error={error} /> : <Spinner />;
  return (
    <section className="settings-card">
      <div className="section-head">
        <h2>{tr("Components")}</h2>
        {canEdit && <button className="btn" onClick={() => setForm({ name: '', description: '' })}><Plus size={16} /> {tr("Add component")}</button>}
      </div>
      <p className="muted small">{tr("Parts of the product, like \"Checkout\", \"API\" or \"iOS app\". Issues can have several.")}</p>
      {items.length === 0 ? <p className="muted">{tr("No components yet.")}</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{tr("Name")}</th><th>{tr("Description")}</th><th>{tr("Lead")}</th><th className="num">{tr("Issues")}</th><th /></tr></thead>
          <tbody>{items.map((c) => (
            <tr key={c.id}>
              <td><strong>{c.name}</strong></td>
              <td className="muted">{c.description}</td>
              <td><LeadName id={c.leadAccountId} /></td>
              <td className="num"><Link to={`/issues?jql=${encodeURIComponent(`project = ${projectKey} AND component = "${c.name}"`)}`}>{c.issueCount}</Link></td>
              <td className="num">{canEdit && <>
                <button className="icon-btn" title={tr("Edit")} aria-label={tr("Edit {0}", [c.name])} onClick={() => setForm({ ...c })}><Pencil size={16} /></button>
                <button className="icon-btn" title={tr("Delete")} aria-label={tr("Delete {0}", [c.name])} onClick={() => del(c)}><Trash2 size={16} /></button>
              </>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {form && (
        <Modal title={form.id ? tr("Edit {0}", [form.name]) : tr("Add a component")} onClose={() => { setForm(null); setError(null); }} width={520} footer={<>
          <span className="spacer" />
          <button className="btn btn-subtle" onClick={() => { setForm(null); setError(null); }}>{tr("Cancel")}</button>
          <button className="btn btn-primary" form="component-form" disabled={!form.name.trim()}>{form.id ? tr("Save") : tr("Add")}</button>
        </>}>
          <form id="component-form" className="form" onSubmit={save}>
            <ErrorBanner error={error} />
            <label>{tr("Name")} <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>{tr("Description")} <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label>{tr("Lead")} <UserSelect value={form.leadAccountId} emptyLabel="No lead" onChange={(v) => setForm({ ...form, leadAccountId: v })} /></label>
          </form>
        </Modal>
      )}
    </section>
  );
}

function LeadName({ id }) {
  const { users } = useApp();
  const u = users.find((x) => x.accountId === id);
  return u ? u.displayName : <span className="muted">—</span>;
}

export function Versions({ projectKey, canEdit }) {
  const { toast } = useApp();
  const [items, setItems] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const load = useCallback(() => api.versions(projectKey).then(setItems).catch(setError), [projectKey]);
  useEffect(() => { load(); }, [load]);
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { name: form.name, description: form.description, startDate: form.startDate || null, releaseDate: form.releaseDate || null };
      if (form.id) await api.updateVersion(form.id, body); else await api.createVersion({ ...body, project: projectKey });
      setForm(null); setError(null); fieldMetaChanged(projectKey); load();
    } catch (err) { setError(err); }
  };
  const patch = async (v, b) => { try { await api.updateVersion(v.id, b); fieldMetaChanged(projectKey); load(); } catch (err) { toast(err.message, 'error'); } };
  const del = async (v) => {
    const n = v.issuesFixedCount + v.issuesAffectedCount;
    if (!confirm(tr("Delete version \"{0}\"?{1}", [v.name, n ? ` It's on ${n} issue${n === 1 ? '' : 's'}; it will be removed from them.` : '']))) return;
    try { await api.deleteVersion(v.id); fieldMetaChanged(projectKey); load(); } catch (err) { toast(err.message, 'error'); }
  };
  if (!items) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const list = items.filter((v) => showArchived || !v.archived);
  return (
    <section className="settings-card">
      <div className="section-head">
        <h2>{tr("Versions")}</h2>
        {canEdit && <button className="btn" onClick={() => setForm({ name: '', description: '', startDate: '', releaseDate: '' })}><Plus size={16} /> {tr("Add version")}</button>}
      </div>
      <p className="muted small">{tr("Releases the project ships. Use them as")} <b>{tr("Fix versions")}</b> {tr("(where the work ships) and")} <b>{tr("Affects versions")}</b> {tr("(where a bug shows up). Released and archived versions stay on their issues.")}</p>
      {items.some((v) => v.archived) && <label className="checkbox small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> {tr("Show archived")}</label>}
      {list.length === 0 ? <p className="muted">{tr("No versions yet.")}</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{tr("Version")}</th><th>{tr("Status")}</th><th>{tr("Start")}</th><th>{tr("Release")}</th><th className="num">{tr("Fixed")}</th><th className="num">{tr("Affected")}</th><th /></tr></thead>
          <tbody>{list.map((v) => {
            const late = !v.released && v.releaseDate && v.releaseDate < new Date().toISOString().slice(0, 10);
            return (
              <tr key={v.id}>
                <td><strong>{v.name}</strong>{v.description && <div className="muted small">{v.description}</div>}</td>
                <td>{v.archived ? <span className="lozenge lozenge-todo">{tr("Archived")}</span> : v.released ? <span className="lozenge lozenge-done">{tr("Released")}</span> : <span className={`lozenge ${late ? 'lozenge-late' : 'lozenge-inprogress'}`}>{late ? tr("Overdue") : tr("Unreleased")}</span>}</td>
                <td>{v.startDate ? formatDate(v.startDate) : <span className="muted">—</span>}</td>
                <td>{v.releaseDate ? formatDate(v.releaseDate) : <span className="muted">—</span>}</td>
                <td className="num"><Link to={`/issues?jql=${encodeURIComponent(`project = ${projectKey} AND fixVersion = "${v.name}"`)}`}>{v.issuesFixedCount}</Link></td>
                <td className="num"><Link to={`/issues?jql=${encodeURIComponent(`project = ${projectKey} AND affectedVersion = "${v.name}"`)}`}>{v.issuesAffectedCount}</Link></td>
                <td className="num nowrap">{canEdit && <>
                  {!v.archived && <button className="btn btn-subtle btn-sm" onClick={() => patch(v, { released: !v.released, ...(!v.released && !v.releaseDate ? { releaseDate: new Date().toISOString().slice(0, 10) } : {}) })}>{v.released ? tr("Unrelease") : tr("Release")}</button>}
                  <button className="btn btn-subtle btn-sm" onClick={() => patch(v, { archived: !v.archived })}>{v.archived ? tr("Restore") : tr("Archive")}</button>
                  <button className="icon-btn" title={tr("Edit")} aria-label={tr("Edit {0}", [v.name])} onClick={() => setForm({ ...v, startDate: v.startDate ?? '', releaseDate: v.releaseDate ?? '' })}><Pencil size={16} /></button>
                  <button className="icon-btn" title={tr("Delete")} aria-label={tr("Delete {0}", [v.name])} onClick={() => del(v)}><Trash2 size={16} /></button>
                </>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {form && (
        <Modal title={form.id ? tr("Edit {0}", [form.name]) : tr("Add a version")} onClose={() => { setForm(null); setError(null); }} width={520} footer={<>
          <span className="spacer" />
          <button className="btn btn-subtle" onClick={() => { setForm(null); setError(null); }}>{tr("Cancel")}</button>
          <button className="btn btn-primary" form="version-form" disabled={!form.name.trim()}>{form.id ? tr("Save") : tr("Add")}</button>
        </>}>
          <form id="version-form" className="form" onSubmit={save}>
            <ErrorBanner error={error} />
            <label>{tr("Name")} <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="2.4.0" /></label>
            <div className="form-row-2">
              <label>{tr("Start date")} <DatePicker value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></label>
              <label>{tr("Release date")} <DatePicker value={form.releaseDate} onChange={(e) => setForm({ ...form, releaseDate: e.target.value })} /></label>
            </div>
            <label>{tr("Description")} <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          </form>
        </Modal>
      )}
    </section>
  );
}
