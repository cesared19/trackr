// System settings → User types: which parts of Trackr each kind of person sees. People get a type in People; the
// web app and the apps then only load those parts. Admins always see everything.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Star, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import { tr } from '../i18n.js';

const plural = (n, one, many = `${one}s`) => `${n} ${tr(n === 1 ? one : many)}`; // the words are dictionary entries

export default function UserTypes() {
  const { toast, setUser, user } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // a type, or {} for a new one
  const [deleting, setDeleting] = useState(null);
  const load = useCallback(() => api.userTypes().then(setData).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const label = Object.fromEntries(data.features.map((f) => [f.key, tr(f.label)]));

  const makeDefault = async (t) => {
    try { await api.saveUserType(t.id, { isDefault: true }); toast(tr("{0} is now the default.", [t.name]), 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  };
  const remove = async () => {
    try { await api.deleteUserType(deleting.id); toast(tr("{0} deleted.", [deleting.name]), 'success'); setDeleting(null); load(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="user-types">
      <div className="ut-intro">
        <p className="muted">{tr("Choose what each kind of person sees. Trackr, on the web and in the apps, only loads those parts for them, so their menus stay short. Give people a type in")} <Link to="/people">{tr("People")}</Link>{tr("; people without one get the default. Admins always see everything.")}</p>
        <button className="btn btn-primary" onClick={() => setEditing({})}><Plus size={16} /> {tr("New user type")}</button>
      </div>
      <div className="ut-list">
        {data.types.map((t) => (
          <section key={t.id} className="settings-card ut-card">
            <div className="ut-head">
              <div>
                <h2>{tr(t.name)} {t.isDefault && <span className="lozenge lozenge-inprogress">{tr("Default")}</span>}</h2>
                {t.description && <p className="small muted">{tr(t.description)}</p>}
              </div>
              <span className="muted small nowrap">{plural(t.userCount, 'person', 'people')}</span>
            </div>
            <div className="ut-chips">
              {t.allFeatures
                ? <span className="ut-chip ut-chip-all">{tr("Everything, including parts added later")}</span>
                : t.effectiveFeatures.length
                  ? t.effectiveFeatures.map((k) => <span key={k} className="ut-chip">{label[k]}</span>)
                  : <span className="muted small">{tr("Nothing yet: they only see their profile.")}</span>}
            </div>
            <div className="ut-actions">
              <button className="btn" onClick={() => setEditing(t)}>{tr("Edit")}</button>
              {!t.isDefault && <button className="btn btn-subtle" onClick={() => makeDefault(t)}><Star size={15} /> {tr("Make default")}</button>}
              {!t.isDefault && <button className="btn btn-subtle" onClick={() => setDeleting(t)}><Trash2 size={15} /> {tr("Delete")}</button>}
            </div>
          </section>
        ))}
      </div>
      {editing && (
        <EditType type={editing} features={data.features} onClose={() => setEditing(null)}
          onSaved={(t) => {
            setEditing(null); toast(tr("{0} saved.", [t.name]), 'success'); load();
            // the admin's own menus don't change (admins see everything), but their type name might
            if (user.userType?.id === t.id) setUser({ ...user, userType: { id: t.id, name: t.name } });
          }} />
      )}
      {deleting && (
        <Modal title={tr("Delete {0}?", [deleting.name])} onClose={() => setDeleting(null)} width={440}
          footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={() => setDeleting(null)}>{tr("Cancel")}</button><button className="btn btn-danger" onClick={remove}>{tr("Delete")}</button></>}>
          <p>{deleting.userCount ? tr("{0} with this type will get the default type, {1}.", [plural(deleting.userCount, 'person', 'people'), data.types.find((t) => t.isDefault)?.name]) : tr("Nobody has this type.")}</p>
        </Modal>
      )}
    </div>
  );
}

function EditType({ type, features, onClose, onSaved }) {
  const isNew = !type.id;
  const [f, setF] = useState({ name: type.name ?? '', description: type.description ?? '', allFeatures: type.allFeatures ?? false, features: new Set(type.features ?? ['yourWork', 'projects']) });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const byKey = Object.fromEntries(features.map((x) => [x.key, x]));
  const groups = [...new Set(features.map((x) => x.group))];
  const toggle = (key) => {
    const next = new Set(f.features);
    if (next.has(key)) {
      next.delete(key);
      for (const x of features) if (x.requires === key) next.delete(x.key); // what needs it goes too
    } else {
      next.add(key);
      if (byKey[key].requires) next.add(byKey[key].requires); // and what it needs comes along
    }
    setF({ ...f, features: next });
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setError(null);
    const body = { name: f.name, description: f.description, allFeatures: f.allFeatures, features: [...f.features] };
    try { onSaved(isNew ? await api.createUserType(body) : await api.saveUserType(type.id, body)); } catch (err) {
      setErrors(err.fields ?? {}); if (!Object.keys(err.fields ?? {}).length) setError(err);
    } finally { setBusy(false); }
  };
  return (
    <Modal title={isNew ? tr("New user type") : tr("Edit {0}", [type.name])} onClose={onClose} width={620}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="ut-form" disabled={busy}>{tr("Save")}</button></>}>
      <form id="ut-form" className="form" onSubmit={save}>
        <ErrorBanner error={error} />
        <label>{tr("Name")} <input value={tr(f.name)} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={tr("e.g. Stakeholder, Tester, Support")} autoFocus required />
          {errors.name && <span className="sf-error">{errors.name}</span>}</label>
        <label>{tr("Description")} <input value={tr(f.description)} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={tr("Who it's for (optional)")} /></label>
        <label className="checkbox ut-all"><input type="checkbox" checked={f.allFeatures} onChange={(e) => setF({ ...f, allFeatures: e.target.checked })} />
          <span><strong>{tr("Everything")}</strong> <span className="muted small">{tr("including parts added in later versions of Trackr")}</span></span></label>
        {!f.allFeatures && groups.map((g) => (
          <fieldset key={g} className="ut-group">
            <legend>{tr(g)}</legend>
            {features.filter((x) => x.group === g).map((x) => (
              <label key={x.key} className={`checkbox ut-feature ${x.requires ? 'ut-sub' : ''}`}>
                <input type="checkbox" checked={f.features.has(x.key)} onChange={() => toggle(x.key)} />
                <span><strong>{tr(x.label)}</strong><span className="muted small">{tr(x.description)}{x.requires ? tr(" Needs {0}.", [byKey[x.requires].label]) : ''}</span></span>
              </label>
            ))}
          </fieldset>
        ))}
        {errors.features && <span className="sf-error">{errors.features}</span>}
      </form>
    </Modal>
  );
}
