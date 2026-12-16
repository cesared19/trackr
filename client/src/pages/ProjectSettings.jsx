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
import ProjectNotifications from './ProjectNotifications.jsx';

const TABS = [['details', 'Details'], ['access', 'Access'], ['permissions', 'Permissions'], ['workflow', 'Workflow'], ['automation', 'Automation'], ['notifications', 'Notifications'], ['security', 'Security'], ['fields', 'Fields'], ['components', 'Components'], ['versions', 'Versions'], ['audit', 'Audit log']];
const TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
const typeLabel = (t) => (t === 'Subtask' ? 'Sub-task' : t);
const CUSTOM_TYPES = {
  text: 'Short text', paragraph: 'Paragraph', number: 'Number', date: 'Date',
  select: 'Dropdown (one choice)', multiselect: 'Dropdown (several choices)', user: 'Person', url: 'Web link',
};
const ABOUT = {
  priority: 'How urgent it is to work on.',
  severity: 'How bad the problem is for the people it affects. You choose the options.',
  labels: 'Free tags, suggested from the project as you type.',
  components: 'Parts of the product, from the Components tab.',
  fixVersions: 'The release the work ships in, from the Versions tab.',
  versions: 'Releases where the problem shows up.',
  storyPoints: 'Size estimate used by sprint reports and velocity.',
  environment: 'Device, browser, OS or setup where it happens.',
  startDate: 'When work is planned to start.',
  duedate: 'When it has to be done.',
  timetracking: 'Original and remaining estimate, and a work log.',
  resolution: "Why a done issue was closed: Done, Won't Do, Duplicate or Cannot Reproduce.",
  flagged: 'Mark an issue as blocked; flagged cards stand out on boards.',
  issuelinks: 'Blocks, is blocked by, duplicates, clones and relates to.',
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
      <h1>Project settings</h1>
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setParams(k === 'details' ? {} : { tab: k })}>{label}</button>
        ))}
      </div>
      {!canEdit && <div className="banner">Only this project's admins can change these settings.</div>}
      {tab === 'details' && <Details p={p} setP={setP} canEdit={canEdit} />}
      {tab === 'access' && <Access p={p} setP={setP} canEdit={canEdit} />}
      {tab === 'workflow' && <Workflow projectKey={p.key} canEdit={canEdit} />}
      {tab === 'security' && <SecurityLevels projectKey={p.key} canEdit={canEdit} />}
      {tab === 'permissions' && <PermissionScheme projectKey={p.key} />}
      {tab === 'automation' && (canEdit ? <Automation projectKey={p.key} /> : <p className="muted">Only the project's admins see its automation rules.</p>)}
      {tab === 'fields' && <Fields projectKey={p.key} canEdit={canEdit} />}
      {tab === 'components' && <Components projectKey={p.key} canEdit={canEdit} />}
      {tab === 'versions' && <Versions projectKey={p.key} canEdit={canEdit} />}
      {tab === 'notifications' && (canEdit ? <ProjectNotifications projectKey={p.key} /> : <p className="muted">Only the project's admins change who gets notified.</p>)}
      {tab === 'audit' && (canEdit ? <AuditLog projectKey={p.key} /> : <p className="muted">Only the project's admins see its audit log.</p>)}
    </div>
  );
}

const ACCESS = [
  ['open', 'Open', 'Everyone in Trackr can see the project and work on its issues.'],
  ['limited', 'Limited', 'Everyone can see the issues and comment; only members create and change them.'],
  ['private', 'Private', 'Only members see the project. To everyone else it doesn\'t exist.'],
];
const ROLES = [
  ['viewer', 'Viewer', 'sees the issues and comments'],
  ['member', 'Member', 'also creates and changes issues'],
  ['admin', 'Admin', 'also changes the settings and members'],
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
    if (level === 'private' && !confirm(`Make ${p.name} private? Only its members${data.members.length ? '' : ' (none yet besides the lead)'} and administrators will see it.`)) return;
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
      <h2>Who can see it</h2>
      <div className="access-levels" role="radiogroup" aria-label="Access">
        {ACCESS.map(([k, label, about]) => (
          <label key={k} className={`radio-card ${data.access === k ? 'active' : ''}`}>
            <input type="radio" name="access" value={k} checked={data.access === k} disabled={!canEdit} onChange={() => setLevel(k)} />
            <span><strong>{label}</strong><small>{about}</small></span>
          </label>
        ))}
      </div>
      <h2>Members</h2>
      <p className="muted small">
        {defaultRole ? `Everyone else counts as a ${defaultRole.toLowerCase()}. ` : 'Nobody else can see the project. '}
        {ROLES.map(([, l, what]) => `${l} ${what}`).join('; ')}. A group's role reaches everyone in it, including the teams and groups inside it. Someone in several gets the highest role. The project lead and Trackr administrators are always admins.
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
      )}
      {canEdit && (
        <p className="small"><button type="button" className="link-btn" onClick={() => setInviting(true)}>Invite someone by email</button>
          <span className="muted"> — a guest from outside, who will see only this project (and what else you give them).</span></p>
      )}
      {inviting && <InviteModal project={p.key} onClose={() => setInviting(false)} onDone={() => { setInvited((n) => n + 1); api.projectAccess(p.key).then(setData).catch(() => {}); }} />}
      <table className="table members-table">
        <thead><tr><th>Person or group</th><th>Role</th><th /></tr></thead>
        <tbody>
          {data.lead && <tr><td>{data.lead.displayName}</td><td>Admin <span className="muted small">(project lead)</span></td><td /></tr>}
          {data.members.filter((m) => m.accountId !== data.lead?.accountId).map((m) => (
            <tr key={m.accountId}>
              <td>{m.displayName}{m.accountId === user.accountId && <span className="muted small"> (you)</span>}</td>
              <td>{canEdit ? (
                <Select value={m.projectRole} onChange={(e) => act(() => api.setProjectMember(p.key, m.accountId, e.target.value), `${m.displayName} is now ${e.target.value === 'admin' ? 'an admin' : `a ${e.target.value}`}.`)} aria-label={`Role of ${m.displayName}`}>
                  {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              ) : ROLES.find(([k]) => k === m.projectRole)?.[1]}</td>
              <td>{canEdit && <button className="link-btn danger" onClick={() => act(() => api.removeProjectMember(p.key, m.accountId), `${m.displayName} removed.`)}>Remove</button>}</td>
            </tr>
          ))}
          {(data.groups ?? []).map((g) => (
            <tr key={`g${g.id}`}>
              <td><span className="cell-user"><GroupIcon kind={g.kind} /> <Link to={`/admin/groups?group=${g.id}`}>{g.name}</Link> <span className="muted small">{KIND[g.kind].label.toLowerCase()} · {g.memberCount} {g.memberCount === 1 ? 'person' : 'people'}</span></span></td>
              <td>{canEdit ? (
                <Select value={g.projectRole} onChange={(e) => act(() => api.setProjectGroup(p.key, g.id, e.target.value), `Everyone in ${g.name} is now ${roleWord(e.target.value)}.`)} aria-label={`Role of ${g.name}`}>
                  {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Select>
              ) : ROLES.find(([k]) => k === g.projectRole)?.[1]}</td>
              <td>{canEdit && <button className="link-btn danger" onClick={() => act(() => api.removeProjectGroup(p.key, g.id), `${g.name} removed.`)}>Remove</button>}</td>
            </tr>
          ))}
          {!data.members.length && !(data.groups ?? []).length && <tr><td colSpan={3} className="muted empty">No members yet.</td></tr>}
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
      await loadMeta(); toast('Project details saved', 'success'); setError(null);
    } catch (err) { setError(err); }
  };
  const del = async () => {
    if (prompt(`This permanently deletes ${p.name} and all ${p.issueCount} issues. Type the project key (${p.key}) to confirm.`) !== p.key) return;
    try { await api.deleteProject(p.key); await loadMeta(); toast('Project deleted'); nav('/projects'); } catch (err) { setError(err); }
  };
  return (
    <div className="narrow-col">
      <form className="form" onSubmit={save}>
        <ErrorBanner error={error} />
        <fieldset disabled={!canEdit}>
          <label>Name <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} required /></label>
          <label>Key <input value={p.key} disabled /><span className="muted small">Project keys can't be changed after creation.</span></label>
          <label>Board type
            <Select value={p.projectTypeKey} onChange={(e) => setP({ ...p, projectTypeKey: e.target.value })}>
              <option value="scrum">Scrum (backlog + sprints)</option><option value="kanban">Kanban (continuous flow)</option>
            </Select>
          </label>
          <label>Project lead <UserSelect value={p.lead?.accountId} current={p.lead} emptyLabel="No lead" onChange={(v) => setP({ ...p, lead: v ? { accountId: v } : null })} /></label>
          <label>Description <textarea rows={4} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></label>
          <button className="btn btn-primary">Save</button>
        </fieldset>
      </form>
      {user.role === 'admin' && (
        <div className="danger-zone">
          <h3>Delete project</h3>
          <p className="muted small">Removes the project, its board, sprints and all issues.</p>
          <button className="btn btn-danger" onClick={del}>Delete project</button>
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
      <button type="button" className={`chip small-chip${all ? ' on' : ''}`} disabled={disabled} aria-pressed={all} onClick={() => onChange(all ? ['Bug'] : null)}>All types</button>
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

const SCREEN_MODES = [['optional', 'Optional'], ['required', 'Required'], ['view', 'Issue only']];
const NO_REQUIRED = new Set(['priority', 'resolution', 'flagged', 'issuelinks']);
const EDIT_MODES = [['editable', 'Editable'], ['readonly', 'Read-only'], ['hidden', 'Hidden']];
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
      onSaved(m); setError(null); toast('Screens saved', 'success');
    } catch (e) { setError(e); }
  };
  return (
    <section className="settings-card" id="screens">
      <div className="section-head"><h2>Screens</h2>
        <div className="seg" role="tablist" aria-label="Screen">
          <button role="tab" aria-selected={screen === 'create'} className={screen === 'create' ? 'active' : ''} onClick={() => setScreen('create')}>Create screen</button>
          <button role="tab" aria-selected={screen === 'issue'} className={screen === 'issue' ? 'active' : ''} onClick={() => setScreen('issue')}>Issue screen</button>
        </div>
      </div>
      {screen === 'create' ? (
        <p className="muted small">What each issue type asks for when someone creates an issue, and what waits until the issue exists. <strong>Optional</strong>: on Create and on the issue. <strong>Required</strong>: must be filled in to create the issue, and can't be emptied later. <strong>Issue only</strong>: not on Create; set it on the issue (for example Fix versions, or a root cause found later). A dash means that issue type doesn't use the field (change that in the table above). The Jira API's create metadata and issue creation follow these screens too.</p>
      ) : (
        <p className="muted small">What can be changed once the issue exists. <strong>Editable</strong>: by anyone who can change the issue. <strong>Read-only</strong>: shown, but changed only through a workflow transition that asks for it (Project settings → Workflow → Rules), or by the project's admins. <strong>Hidden</strong>: not shown on the issue; transitions and admins can still set it. Create follows the Create screen. The API refuses edits these settings don't allow.</p>
      )}
      {dirty && <div className="banner small">Save or discard the field changes above first.</div>}
      <ErrorBanner error={error} />
      <div className="table-wrap"><table className="table screens-table">
        <thead><tr><th>Field</th>{TYPES.map((t) => <th key={t}><span className="cell-user"><IssueTypeIcon type={t} size={14} /> {typeLabel(t)}</span></th>)}{canEdit && <th className="muted small">Whole row</th>}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><strong>{r.name}</strong>{r.custom && <div className="muted small">project field</div>}</td>
              {TYPES.map((t) => {
                const m = draft[r.id][t];
                if (m === 'off') return <td key={t} className="muted" title={`${typeLabel(t)} doesn't use ${r.name}`}>—</td>;
                return (
                  <td key={t}>
                    <Select value={m} disabled={!canEdit} onChange={(e) => set(r.id, t, e.target.value)} aria-label={`${r.name} for ${typeLabel(t)}`}>
                      {MODES.filter(([k]) => k !== 'required' || !NO_REQUIRED.has(r.id)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </Select>
                  </td>
                );
              })}
              {canEdit && (
                <td>
                  <Select value="" onChange={(e) => e.target.value && setRow(r.id, e.target.value)} aria-label={`${r.name} for every issue type`}>
                    <option value="">Set all…</option>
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
          <button className="btn btn-primary" disabled={!changed} onClick={save}>Save screens</button>
          {changed && <button className="btn btn-subtle" onClick={() => setDrafts({ create: meta.screens, issue: meta.editScreens })}>Discard changes</button>}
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
      toast('Fields saved', 'success');
    } catch (e) { setError(e); }
  };
  const removeCustom = async (c) => {
    if (!confirm(`Delete the field "${c.name}"? Its values on every issue are deleted too.`)) return;
    try { await api.deleteCustomField(projectKey, c.id); fieldMetaChanged(projectKey); load(); } catch (e) { toast(e.message, 'error'); }
  };
  const toggleCustom = async (c) => {
    try { await api.updateCustomField(projectKey, c.id, { on: !c.on }); fieldMetaChanged(projectKey); load(); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="fields-settings">
      <p className="muted">Choose the fields this project uses and which issue types show them. Turning a field off hides it from the issue screens; values already saved are kept, so you can turn it back on. Summary, description, status, assignee, reporter, sprint and parent are always on. Which fields are required, and which wait until the issue exists, is set per issue type under <a href="#screens">Screens</a>.</p>
      <ErrorBanner error={error} />
      <section className="settings-card">
        <div className="table-wrap"><table className="table fields-table">
          <thead><tr><th>Field</th><th>Used</th><th>Issue types</th></tr></thead>
          <tbody>
            {draft.map((f) => (
              <tr key={f.id} className={f.on ? '' : 'off'}>
                <td>
                  <strong>{f.name}</strong>
                  <div className="muted small">{ABOUT[f.id]}</div>
                  {f.id === 'severity' && f.on && (
                    <OptionsEditor value={f.options} disabled={!canEdit} onChange={(options) => set('severity', { options })} label="Severity options" />
                  )}
                </td>
                <td><Switch checked={f.on} disabled={!canEdit} label={`Use ${f.name}`} onChange={(on) => set(f.id, { on })} /></td>
                <td><TypePicker value={f.types} disabled={!canEdit || !f.on} label={`Issue types for ${f.name}`} onChange={(types) => set(f.id, { types })} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
        {canEdit && (
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!dirty} onClick={save}>Save fields</button>
            {dirty && <button className="btn btn-subtle" onClick={() => setDraft(meta.fields)}>Discard changes</button>}
          </div>
        )}
      </section>

      <section className="settings-card">
        <div className="section-head">
          <h2>Project fields</h2>
          {canEdit && <button className="btn" onClick={() => setEditing({})}><Plus size={16} /> Add field</button>}
        </div>
        <p className="muted small">Fields this project needs that Trackr doesn't have, like "Steps to reproduce", "Customer" or "Team". They show on the issue screens, work in search (<code>"Field name" = value</code>) and in the Jira API as <code>customfield_…</code>.</p>
        {meta.custom.length === 0 ? <p className="muted">No project fields yet.</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Field</th><th>Type</th><th>Issue types</th><th>Used</th><th /></tr></thead>
            <tbody>{meta.custom.map((c) => (
              <tr key={c.id} className={c.on ? '' : 'off'}>
                <td><strong>{c.name}</strong>{c.required && <span className="req"> *</span>}
                  {c.options.length > 0 && <div className="muted small">{c.options.join(' · ')}</div>}
                  <div className="muted small"><code>{c.key}</code></div></td>
                <td>{CUSTOM_TYPES[c.type]}</td>
                <td>{c.types ? c.types.map(typeLabel).join(', ') : 'All'}</td>
                <td><Switch checked={c.on} disabled={!canEdit} label={`Use ${c.name}`} onChange={() => toggleCustom(c)} /></td>
                <td className="num">{canEdit && <>
                  <button className="icon-btn" title="Edit" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil size={16} /></button>
                  <button className="icon-btn" title="Delete" aria-label={`Delete ${c.name}`} onClick={() => removeCustom(c)}><Trash2 size={16} /></button>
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
              <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${o} up`}><ArrowUp size={15} /></button>
              <button type="button" className="icon-btn" disabled={i === value.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${o} down`}><ArrowDown size={15} /></button>
              <button type="button" className="icon-btn" disabled={value.length === 1} onClick={() => onChange(value.filter((x) => x !== o))} aria-label={`Remove ${o}`}><X size={15} /></button>
            </>}
          </li>
        ))}
      </ol>
      {!disabled && (
        <div className="options-add">
          <input value={text} placeholder="Add an option" aria-label={`New option for ${label}`} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <button type="button" className="btn" onClick={add} disabled={!text.trim()}>Add</button>
        </div>
      )}
      <span className="muted small">Listed from most to least severe.</span>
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
    <Modal title={field ? `Edit ${field.name}` : 'Add a project field'} onClose={onClose} width={560} footer={<>
      <span className="spacer" />
      <button className="btn btn-subtle" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="custom-field" disabled={busy || !f.name.trim() || (hasOptions && !f.options.length)}>{field ? 'Save' : 'Add field'}</button>
    </>}>
      <form id="custom-field" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>Name <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Steps to reproduce" maxLength={80} /></label>
        <label>Type
          <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {Object.entries(CUSTOM_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          {field && field.type !== f.type && <span className="muted small">Values already saved that don't fit the new type stay as they are until someone edits them.</span>}
        </label>
        {hasOptions && (
          <div className="form-field"><span className="field-title">Options</span>
            <OptionsEditor value={f.options} onChange={(options) => setF({ ...f, options })} label="Options" />
          </div>
        )}
        <div className="form-field"><span className="field-title">Show on</span>
          <TypePicker value={f.types} onChange={(types) => setF({ ...f, types })} label="Issue types" />
        </div>
        <label className="checkbox"><input type="checkbox" checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} /> Required when creating an issue</label>
      </form>
    </Modal>
  );
}

function Components({ projectKey, canEdit }) {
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
    if (!confirm(`Delete the component "${c.name}"?${c.issueCount ? ` It's on ${c.issueCount} issue${c.issueCount === 1 ? '' : 's'}; they keep their other components.` : ''}`)) return;
    try { await api.deleteComponent(c.id); fieldMetaChanged(projectKey); load(); } catch (err) { toast(err.message, 'error'); }
  };
  if (!items) return error ? <ErrorBanner error={error} /> : <Spinner />;
  return (
    <section className="settings-card">
      <div className="section-head">
        <h2>Components</h2>
        {canEdit && <button className="btn" onClick={() => setForm({ name: '', description: '' })}><Plus size={16} /> Add component</button>}
      </div>
      <p className="muted small">Parts of the product, like "Checkout", "API" or "iOS app". Issues can have several.</p>
      {items.length === 0 ? <p className="muted">No components yet.</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Name</th><th>Description</th><th>Lead</th><th className="num">Issues</th><th /></tr></thead>
          <tbody>{items.map((c) => (
            <tr key={c.id}>
              <td><strong>{c.name}</strong></td>
              <td className="muted">{c.description}</td>
              <td><LeadName id={c.leadAccountId} /></td>
              <td className="num"><Link to={`/issues?jql=${encodeURIComponent(`project = ${projectKey} AND component = "${c.name}"`)}`}>{c.issueCount}</Link></td>
              <td className="num">{canEdit && <>
                <button className="icon-btn" title="Edit" aria-label={`Edit ${c.name}`} onClick={() => setForm({ ...c })}><Pencil size={16} /></button>
                <button className="icon-btn" title="Delete" aria-label={`Delete ${c.name}`} onClick={() => del(c)}><Trash2 size={16} /></button>
              </>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {form && (
        <Modal title={form.id ? `Edit ${form.name}` : 'Add a component'} onClose={() => { setForm(null); setError(null); }} width={520} footer={<>
          <span className="spacer" />
          <button className="btn btn-subtle" onClick={() => { setForm(null); setError(null); }}>Cancel</button>
          <button className="btn btn-primary" form="component-form" disabled={!form.name.trim()}>{form.id ? 'Save' : 'Add'}</button>
        </>}>
          <form id="component-form" className="form" onSubmit={save}>
            <ErrorBanner error={error} />
            <label>Name <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Description <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label>Lead <UserSelect value={form.leadAccountId} emptyLabel="No lead" onChange={(v) => setForm({ ...form, leadAccountId: v })} /></label>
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

function Versions({ projectKey, canEdit }) {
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
    if (!confirm(`Delete version "${v.name}"?${n ? ` It's on ${n} issue${n === 1 ? '' : 's'}; it will be removed from them.` : ''}`)) return;
    try { await api.deleteVersion(v.id); fieldMetaChanged(projectKey); load(); } catch (err) { toast(err.message, 'error'); }
  };
  if (!items) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const list = items.filter((v) => showArchived || !v.archived);
  return (
    <section className="settings-card">
      <div className="section-head">
        <h2>Versions</h2>
        {canEdit && <button className="btn" onClick={() => setForm({ name: '', description: '', startDate: '', releaseDate: '' })}><Plus size={16} /> Add version</button>}
      </div>
      <p className="muted small">Releases the project ships. Use them as <b>Fix versions</b> (where the work ships) and <b>Affects versions</b> (where a bug shows up). Released and archived versions stay on their issues.</p>
      {items.some((v) => v.archived) && <label className="checkbox small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>}
      {list.length === 0 ? <p className="muted">No versions yet.</p> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Version</th><th>Status</th><th>Start</th><th>Release</th><th className="num">Fixed</th><th className="num">Affected</th><th /></tr></thead>
          <tbody>{list.map((v) => {
            const late = !v.released && v.releaseDate && v.releaseDate < new Date().toISOString().slice(0, 10);
            return (
              <tr key={v.id}>
                <td><strong>{v.name}</strong>{v.description && <div className="muted small">{v.description}</div>}</td>
                <td>{v.archived ? <span className="lozenge lozenge-todo">Archived</span> : v.released ? <span className="lozenge lozenge-done">Released</span> : <span className={`lozenge ${late ? 'lozenge-late' : 'lozenge-inprogress'}`}>{late ? 'Overdue' : 'Unreleased'}</span>}</td>
                <td>{v.startDate ? formatDate(v.startDate) : <span className="muted">—</span>}</td>
                <td>{v.releaseDate ? formatDate(v.releaseDate) : <span className="muted">—</span>}</td>
                <td className="num"><Link to={`/issues?jql=${encodeURIComponent(`project = ${projectKey} AND fixVersion = "${v.name}"`)}`}>{v.issuesFixedCount}</Link></td>
                <td className="num"><Link to={`/issues?jql=${encodeURIComponent(`project = ${projectKey} AND affectedVersion = "${v.name}"`)}`}>{v.issuesAffectedCount}</Link></td>
                <td className="num nowrap">{canEdit && <>
                  {!v.archived && <button className="btn btn-subtle btn-sm" onClick={() => patch(v, { released: !v.released, ...(!v.released && !v.releaseDate ? { releaseDate: new Date().toISOString().slice(0, 10) } : {}) })}>{v.released ? 'Unrelease' : 'Release'}</button>}
                  <button className="btn btn-subtle btn-sm" onClick={() => patch(v, { archived: !v.archived })}>{v.archived ? 'Restore' : 'Archive'}</button>
                  <button className="icon-btn" title="Edit" aria-label={`Edit ${v.name}`} onClick={() => setForm({ ...v, startDate: v.startDate ?? '', releaseDate: v.releaseDate ?? '' })}><Pencil size={16} /></button>
                  <button className="icon-btn" title="Delete" aria-label={`Delete ${v.name}`} onClick={() => del(v)}><Trash2 size={16} /></button>
                </>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {form && (
        <Modal title={form.id ? `Edit ${form.name}` : 'Add a version'} onClose={() => { setForm(null); setError(null); }} width={520} footer={<>
          <span className="spacer" />
          <button className="btn btn-subtle" onClick={() => { setForm(null); setError(null); }}>Cancel</button>
          <button className="btn btn-primary" form="version-form" disabled={!form.name.trim()}>{form.id ? 'Save' : 'Add'}</button>
        </>}>
          <form id="version-form" className="form" onSubmit={save}>
            <ErrorBanner error={error} />
            <label>Name <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="2.4.0" /></label>
            <div className="form-row-2">
              <label>Start date <DatePicker value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></label>
              <label>Release date <DatePicker value={form.releaseDate} onChange={(e) => setForm({ ...form, releaseDate: e.target.value })} /></label>
            </div>
            <label>Description <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          </form>
        </Modal>
      )}
    </section>
  );
}
