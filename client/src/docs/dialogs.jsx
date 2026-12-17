import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen, ClipboardList, File, FileText, Map as MapIcon, Flag, LifeBuoy, ListChecks, Lock, Megaphone, RefreshCw, Rocket, Scale, Unlock, Users, Wrench,
} from 'lucide-react';
import { docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import { IssueSearch } from '../components/IssueFields.jsx';
import Select from '../components/Select.jsx';
import { SPACE_ACCESS } from './SpaceAccess.jsx';
import { editPath, pagePath } from './lib.js';
import { tr } from '../i18n.js';

const TEMPLATE_ICONS = { book: BookOpen, map: MapIcon, file: File, users: Users, clipboard: ClipboardList, scale: Scale, refresh: RefreshCw, wrench: Wrench, lifebuoy: LifeBuoy, flag: Flag, rocket: Rocket, megaphone: Megaphone, list: ListChecks };
export const TemplateIcon = ({ name, size = 18 }) => { const I = TEMPLATE_ICONS[name] ?? FileText; return <I size={size} aria-hidden="true" />; };

/** Pick a template, then open the new page (a draft until it's published) in the editor. */
export function CreatePageDialog({ space, parentId, onClose }) {
  const nav = useNavigate();
  const [list, setList] = useState(null);
  const [pick, setPick] = useState('blank');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { docsApi.templates(space.key).then(setList).catch(setError); }, [space.key]);
  const chosen = list?.find((t) => t.id === pick);
  const create = async () => {
    setBusy(true);
    try {
      const p = await docsApi.createPage({ spaceKey: space.key, parentId: parentId ?? space.homePageId, status: 'draft', templateId: pick === 'blank' ? undefined : pick });
      onClose();
      nav(editPath(space.key, p.id));
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Modal title={tr("Create a page")} onClose={onClose} width={860}
      footer={<><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" onClick={create} disabled={busy || !list}>{tr("Create")}</button></>}>
      <ErrorBanner error={error} />
      {!list ? <Spinner /> : (
        <div className="template-picker">
          <div className="template-list" role="listbox" aria-label={tr("Templates")}>
            {list.map((t) => (
              <button key={t.id} type="button" role="option" aria-selected={t.id === pick} className={`template-item${t.id === pick ? ' active' : ''}`}
                onClick={() => setPick(t.id)} onDoubleClick={create}>
                <span className="template-icon"><TemplateIcon name={t.icon} /></span>
                <span><strong>{t.name}</strong><span className="muted small block">{t.description || (t.builtin ? '' : tr("Saved in this space"))}</span></span>
              </button>
            ))}
          </div>
          <div className="template-preview" aria-label={tr("Preview")}>
            {chosen && (
              <>
                <h1 className="doc-title">{chosen.title || tr("Untitled")}</h1>
                {/* templates are cleaned on the server */}
                <div className="doc-content preview ProseMirror" dangerouslySetInnerHTML={{ __html: chosen.body }} />
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

const keyFrom = (name) => (name.normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).map((w, i, a) => (a.length > 1 ? w[0] : w.slice(0, 6))).join('') || 'DOCS').toUpperCase().replace(/^[^A-Z]+/, '').slice(0, 10);

export function CreateSpaceDialog({ onClose, project }) {
  const nav = useNavigate();
  const { projects } = useApp();
  const [f, setF] = useState({ name: project?.name ?? '', key: project?.key ?? '', keyTouched: !!project, description: '', projectKey: project?.key ?? '', icon: '', access: 'open' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const s = await docsApi.createSpace({ name: f.name, key: f.key, description: f.description, projectKey: f.projectKey || undefined, icon: f.icon, access: f.access });
      onClose();
      nav(`/wiki/spaces/${s.key}/overview`);
    } catch (err) { setError(err); setBusy(false); }
  };
  return (
    <Modal title={tr("Create a space")} onClose={onClose} width={520}>
      <form onSubmit={submit} className="form">
        <ErrorBanner error={error} />
        <label>{tr("Name")}<input className="input" autoFocus required value={f.name} onChange={(e) => setF((s) => ({ ...s, name: e.target.value, key: s.keyTouched ? s.key : keyFrom(e.target.value) }))} placeholder={tr("e.g. Engineering")} /></label>
        <label>{tr("Space key")}<input className="input" required value={f.key} maxLength={20} onChange={(e) => setF((s) => ({ ...s, key: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), keyTouched: true }))} aria-describedby="space-key-help" />
          <span id="space-key-help" className="muted small">{tr("Used in links, e.g. /wiki/spaces/")}{f.key || 'KEY'}{tr(". Letters and numbers.")}</span></label>
        <label>{tr("Description")}<textarea className="input" rows={2} value={f.description} onChange={set('description')} /></label>
        <label>{tr("Icon (an emoji, optional)")}<input className="input" value={f.icon} maxLength={4} onChange={set('icon')} placeholder="📘" style={{ width: 90 }} /></label>
        <label>{tr("Linked project")}
          <Select value={f.projectKey} onChange={set('projectKey')} aria-label={tr("Linked project")}>
            <option value="">{tr("None")}</option>
            {projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
          </Select>
          <span className="muted small">{tr("The project shows a link to this space, and the home page lists its open issues. The project's members get a role in the space too.")}</span>
        </label>
        <label>{tr("Who can see it")}
          <Select value={f.access} onChange={set('access')} aria-label={tr("Who can see it")}>
            {SPACE_ACCESS.map(([k, l, about]) => <option key={k} value={k} hint={about}>{l}</option>)}
          </Select>
          <span className="muted small">{SPACE_ACCESS.find(([k]) => k === f.access)?.[2]} {tr("You can add members in the space's settings.")}</span>
        </label>
        <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button>
          <button className="btn btn-primary" disabled={busy}>{tr("Create space")}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Choose a page in a space (and optionally the space): for moving and copying. */
function PagePicker({ spaceKey, value, onChange, exclude }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { setRows(null); docsApi.tree(spaceKey).then(setRows).catch(() => setRows([])); }, [spaceKey]);
  const ordered = useMemo(() => {
    if (!rows) return [];
    const kids = new Map();
    for (const r of rows) { const k = r.parentId ?? 'root'; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(r); }
    const out = [];
    const walk = (k, d) => (kids.get(k) ?? []).forEach((r) => { if (r.status === 'draft' || r.id === exclude) return; out.push({ ...r, depth: d }); walk(r.id, d + 1); });
    walk('root', 0);
    return out;
  }, [rows, exclude]);
  if (!rows) return <Spinner />;
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)} searchable aria-label={tr("Parent page")}>
      {ordered.map((r) => <option key={r.id} value={r.id}>{`${'  '.repeat(r.depth)}${r.emoji ? `${r.emoji} ` : ''}${r.title}`}</option>)}
    </Select>
  );
}

export function MoveCopyDialog({ page, mode, onClose, onDone }) {
  const nav = useNavigate();
  const [spaces, setSpaces] = useState([]);
  const [spaceKey, setSpaceKey] = useState(page.spaceKey);
  const [parentId, setParentId] = useState(page.parentId ?? '');
  const [title, setTitle] = useState(mode === 'copy' ? `Copy of ${page.title}` : page.title);
  const [opts, setOpts] = useState({ includeChildren: false, includeAttachments: true, includeLabels: true });
  const [error, setError] = useState(null);
  useEffect(() => { docsApi.spaces().then(setSpaces).catch(() => {}); }, []);
  const go = async () => {
    try {
      const target = spaceKey !== page.spaceKey && parentId === (page.parentId ?? '') ? spaces.find((s) => s.key === spaceKey)?.homePageId : parentId;
      const r = mode === 'copy'
        ? await docsApi.copyPage(page.id, { title, spaceKey, parentId: target || null, ...opts })
        : await docsApi.movePage(page.id, { spaceKey, parentId: target || null });
      onDone?.(r);
      onClose();
      nav(pagePath(r.spaceKey, r.id, r.title));
    } catch (e) { setError(e); }
  };
  return (
    <Modal title={mode === 'copy' ? tr("Copy page") : tr("Move page")} onClose={onClose} width={520}
      footer={<><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" onClick={go}>{mode === 'copy' ? tr("Copy") : tr("Move")}</button></>}>
      <div className="form">
        <ErrorBanner error={error} />
        {mode === 'copy' && <label>{tr("Title")}<input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>}
        <label>{tr("Space")}
          <Select value={spaceKey} onChange={(e) => { setSpaceKey(e.target.value); setParentId(''); }} aria-label={tr("Space")}>
            {spaces.map((s) => <option key={s.key} value={s.key}>{s.name} ({s.key})</option>)}
          </Select>
        </label>
        <label>{tr("Under page")}<PagePicker spaceKey={spaceKey} value={parentId} onChange={setParentId} exclude={mode === 'move' ? page.id : null} /></label>
        {mode === 'copy' && (
          <div className="checks">
            <label className="check"><input type="checkbox" checked={opts.includeChildren} onChange={(e) => setOpts((o) => ({ ...o, includeChildren: e.target.checked }))} /> {tr("Include child pages")}</label>
            <label className="check"><input type="checkbox" checked={opts.includeAttachments} onChange={(e) => setOpts((o) => ({ ...o, includeAttachments: e.target.checked }))} /> {tr("Include files")}</label>
            <label className="check"><input type="checkbox" checked={opts.includeLabels} onChange={(e) => setOpts((o) => ({ ...o, includeLabels: e.target.checked }))} /> {tr("Include labels")}</label>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function RestrictionsDialog({ page, onClose, onSaved }) {
  const { users, user } = useApp();
  const [mode, setMode] = useState(page.restrictions.view.length ? 'view' : page.restrictions.edit.length ? 'edit' : 'none');
  const [people, setPeople] = useState(() => [...new Set([...page.restrictions.view, ...page.restrictions.edit])]);
  const [error, setError] = useState(null);
  const ids = (list) => list.map(String);
  const save = async () => {
    const list = ids(people.includes(user.accountId) ? people : [user.accountId, ...people]);
    try {
      const r = await docsApi.setRestrictions(page.id, mode === 'none' ? { view: [], edit: [] } : mode === 'view' ? { view: list, edit: list } : { view: [], edit: list });
      onSaved?.(r);
      onClose();
    } catch (e) { setError(e); }
  };
  const add = (id) => id && !people.includes(id) && setPeople((p) => [...p, id]);
  return (
    <Modal title={tr("Restrictions")} onClose={onClose} width={560}
      footer={<><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" onClick={save}>{tr("Apply")}</button></>}>
      <div className="form">
        <ErrorBanner error={error} />
        {page.restrictions.inherited && <div className="banner">{tr("A page above this one is restricted, so only the people who can see that page can see this one.")}</div>}
        <div className="radio-cards" role="radiogroup" aria-label={tr("Who can see and edit")}>
          {[
            ['none', Unlock, tr("Anyone can view and edit"), tr("Everyone signed in to Trackr.")],
            ['edit', Lock, tr("Anyone can view, some can edit"), tr("Only the people below can change it.")],
            ['view', Lock, tr("Only specific people can view or edit"), tr("Hidden from everyone else, with its child pages.")],
          ].map(([id, Icon, title, hint]) => (
            <label key={id} className={`radio-card${mode === id ? ' active' : ''}`}>
              <input type="radio" name="restrict" checked={mode === id} onChange={() => setMode(id)} />
              <Icon size={18} /> <span><strong>{title}</strong><span className="muted small block">{hint}</span></span>
            </label>
          ))}
        </div>
        {mode !== 'none' && (
          <>
            <Select value="" onChange={(e) => add(e.target.value)} searchable placeholder={tr("Add a person")} aria-label={tr("Add a person")}>
              <option value="">{tr("Add a person…")}</option>
              {users.filter((u) => !people.includes(u.accountId)).map((u) => <option key={u.accountId} value={u.accountId} icon={<Avatar user={u} size={20} />}>{u.displayName}</option>)}
            </Select>
            <ul className="people-list">
              {[...new Set([user.accountId, ...people])].map((id) => {
                const u = users.find((x) => x.accountId === id);
                return (
                  <li key={id}><Avatar user={u} size={24} /> {u?.displayName ?? tr("Someone")} {id === user.accountId && <span className="muted small">{tr("(you)")}</span>}
                    {id !== user.accountId && <button type="button" className="btn btn-subtle" onClick={() => setPeople((p) => p.filter((x) => x !== id))}>{tr("Remove")}</button>}</li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}

export function IssuePickerDialog({ onPick, onClose }) {
  const [issue, setIssue] = useState(null);
  return (
    <Modal title={tr("Insert a Trackr issue")} onClose={onClose} width={520}
      footer={<><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" disabled={!issue} onClick={() => onPick(issue.key)}>{tr("Insert")}</button></>}>
      <p className="muted small" style={{ marginTop: 0 }}>{tr("The issue shows with its live status, and the page appears on the issue.")}</p>
      <IssueSearch value={issue} onChange={setIssue} placeholder={tr("Search by key or summary")} />
    </Modal>
  );
}

export function SaveTemplateDialog({ page, onClose }) {
  const { toast } = useApp();
  const [name, setName] = useState(page.title);
  const [description, setDescription] = useState('');
  const [error, setError] = useState(null);
  const save = async () => {
    try {
      await docsApi.saveTemplate({ spaceKey: page.spaceKey, name, description, title: '', fromPageId: page.id });
      toast(tr("Saved as a template for this space."), 'success');
      onClose();
    } catch (e) { setError(e); }
  };
  return (
    <Modal title={tr("Save as template")} onClose={onClose} width={480}
      footer={<><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" onClick={save}>{tr("Save")}</button></>}>
      <div className="form">
        <ErrorBanner error={error} />
        <label>{tr("Name")}<input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>{tr("Description")}<input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </div>
    </Modal>
  );
}
