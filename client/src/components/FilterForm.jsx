import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal } from './ui.jsx';
import ChipPicker from './ChipPicker.jsx';
import { starredChanged } from './StarButton.jsx';
import { tr } from '../i18n.js';

/** A filter's sharing, in words: "Private", "Everyone", "WEB, Ada Lovelace"… */
export function sharingText(f) {
  const perms = f.sharePermissions ?? [];
  if (perms.some((p) => p.type === 'global')) return tr('Everyone');
  if (!perms.length) return tr('Private');
  return perms.map((p) => (p.type === 'project' ? (p.project ? tr('{0} project', [p.project.key]) : tr('A project')) : p.type === 'group' ? p.group?.name ?? tr('A group') : p.user?.displayName ?? tr('Someone'))).join(', ');
}

/** The star that keeps a filter in your sidebar's Starred. */
export function FilterStar({ filter, onChange }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const on = filter.favourite;
  return (
    <button type="button" className={`star-btn ${on ? 'on' : ''}`} disabled={busy} aria-pressed={on}
      aria-label={on ? tr("Unstar {0}", [filter.name]) : tr("Star {0}", [filter.name])} title={on ? tr("Starred: in your sidebar and Filters") : tr("Star to keep it in your sidebar")}
      onClick={async (e) => {
        e.stopPropagation();
        setBusy(true);
        try { onChange(await api.starFilter(filter.id, !on)); starredChanged(); } catch (err) { toast(err.message, 'error'); } finally { setBusy(false); }
      }}>
      <Star size={16} fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}

/**
 * Save a new filter (filter = null), "Save as" a copy (copyOf), or edit one you own: name, description, and who it's
 * shared with: just you, everyone, or chosen projects and people.
 */
export default function FilterForm({ filter, jql, copyOf, project, onClose, onSaved }) {
  const { projects, users, user } = useApp();
  const src = filter ?? copyOf;
  const perms = src?.sharePermissions ?? [];
  const [name, setName] = useState(copyOf ? `Copy of ${copyOf.name}` : filter?.name ?? '');
  const [description, setDescription] = useState(src?.description ?? '');
  // a new filter saved in a project belongs to it, and is shared with it unless you choose otherwise
  const inProject = project && !filter;
  const [mode, setMode] = useState(perms.some((p) => p.type === 'global') ? 'everyone' : perms.length || (inProject && !copyOf) ? 'some' : 'private');
  const [shareProjects, setShareProjects] = useState(inProject && !copyOf && !perms.length ? [project] : perms.filter((p) => p.type === 'project' && p.project).map((p) => p.project.key));
  const [sharePeople, setSharePeople] = useState(perms.filter((p) => p.type === 'user').map((p) => p.user.accountId));
  const [shareGroups, setShareGroups] = useState(perms.filter((p) => p.type === 'group' && p.group).map((p) => p.group.groupId));
  const [groups, setGroups] = useState([]);
  useEffect(() => { api.groups().then((d) => setGroups(d.groups)).catch(() => {}); }, []);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const sharePermissions = mode === 'everyone' ? [{ type: 'global' }] : mode === 'some'
      ? [...shareProjects.map((key) => ({ type: 'project', project: { key } })), ...shareGroups.map((groupId) => ({ type: 'group', group: { groupId } })),
        ...sharePeople.map((accountId) => ({ type: 'user', user: { accountId } }))]
      : [];
    const body = { name, description, sharePermissions, ...(filter ? {} : { jql, ...(project ? { project } : {}) }) };
    setBusy(true);
    try { onSaved(filter ? await api.updateFilter(filter.id, body) : await api.createFilter(body)); } catch (err) { setError(err); setBusy(false); }
  };
  const title = filter ? 'Edit filter' : copyOf ? 'Save as a new filter' : 'Save filter';
  return (
    <Modal title={title} onClose={onClose} width={520} footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="filter-form" disabled={busy}>{tr("Save")}</button></>}>
      <form id="filter-form" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>{tr("Name")} <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required maxLength={255} /></label>
        <label>{tr("Description")} <span className="muted small">{tr("(optional)")}</span>
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <fieldset className="share-choice">
          <legend>{tr("Shared with")}</legend>
          <label className="radio"><input type="radio" name="share" checked={mode === 'private'} onChange={() => setMode('private')} /> {tr("Only me")}</label>
          <label className="radio"><input type="radio" name="share" checked={mode === 'everyone'} onChange={() => setMode('everyone')} /> {tr("Everyone in Trackr")}</label>
          <label className="radio"><input type="radio" name="share" checked={mode === 'some'} onChange={() => setMode('some')} /> {tr("Projects, teams and people I choose")}</label>
          {mode === 'some' && (
            <div className="share-some">
              <label htmlFor="share-projects" className="small">{tr("Projects")} <span className="muted">{tr("(everyone who can see the project)")}</span></label>
              <ChipPicker id="share-projects" placeholder={tr("Add a project…")} value={shareProjects} onChange={setShareProjects}
                options={projects.map((p) => ({ value: p.key, label: `${p.name} (${p.key})` }))} />
              {groups.length > 0 && <>
                <label htmlFor="share-groups" className="small">{tr("Organizations, teams and groups")} <span className="muted">{tr("(everyone in them)")}</span></label>
                <ChipPicker id="share-groups" placeholder={tr("Add a team or group…")} value={shareGroups} onChange={setShareGroups}
                  options={groups.map((g) => ({ value: g.id, label: g.path.length ? `${g.name} (${g.path.join(' › ')})` : g.name }))} />
              </>}
              <label htmlFor="share-people" className="small">{tr("People")}</label>
              <ChipPicker id="share-people" placeholder={tr("Add a person…")} value={sharePeople} onChange={setSharePeople}
                options={users.filter((u) => u.accountId !== (src?.owner?.accountId ?? user.accountId) && u.active !== false).map((u) => ({ value: u.accountId, label: u.displayName }))} />
            </div>
          )}
        </fieldset>
        {!filter && <code className="small">{jql}</code>}
        {!filter && <p className="muted small">{tr("It will be starred, so it shows in your Filters menu.")}</p>}
      </form>
    </Modal>
  );
}
