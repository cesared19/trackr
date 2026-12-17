// Editors for the fields a project can turn on: severity, components, versions, time tracking, links, its own fields.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Clock, Link2, Trash2, X } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import ChipPicker from './ChipPicker.jsx';
import { Avatar, ErrorBanner, IssueTypeIcon, Modal, PriorityIcon, StatusLozenge, UserSelect, catKey, formatDate, timeAgo } from './ui.jsx';
import { validDuration } from '../fieldsMeta.js';
import Select from './Select.jsx';
import DatePicker from './DatePicker.jsx';
import { tr } from '../i18n.js';

export const LINK_CHOICES = [
  { get label() { return tr('blocks'); }, type: 'Blocks', out: true },
  { get label() { return tr('is blocked by'); }, type: 'Blocks', out: false },
  { get label() { return tr('relates to'); }, type: 'Relates', out: true },
  { get label() { return tr('duplicates'); }, type: 'Duplicate', out: true },
  { get label() { return tr('is duplicated by'); }, type: 'Duplicate', out: false },
  { get label() { return tr('clones'); }, type: 'Cloners', out: true },
  { get label() { return tr('is cloned by'); }, type: 'Cloners', out: false },
];

const SEVERITY_TONE = ['sev-1', 'sev-2', 'sev-3', 'sev-4', 'sev-5'];
/** A severity shown as a coloured dot: the first option is the most severe. */
const toneOf = (value, options) => {
  const i = Math.max(0, options.indexOf(value));
  return SEVERITY_TONE[Math.min(Math.round((i / Math.max(1, options.length - 1)) * 4), 4)];
};
export function SeverityBadge({ value, options }) {
  if (!value) return null;
  return <span className={`severity ${toneOf(value, options)}`}><span className="dot" aria-hidden />{value}</span>;
}
/** Just the dot, for lists. */
export function SevDot({ value, options }) {
  return <span className={`severity ${toneOf(value, options)}`} aria-hidden><span className="dot" /></span>;
}

export function SeveritySelect({ value, options, onChange, id, ...rest }) {
  return (
    <Select id={id} {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{tr("None")}</option>
      {value && !options.includes(value) && <option value={value} icon={<SevDot value={value} options={options} />}>{value}</option>}
      {options.map((o) => <option key={o} icon={<SevDot value={o} options={options} />}>{o}</option>)}
    </Select>
  );
}

/** Components or versions: chips that open a picker. Saves when you leave it. */
export function NamedListField({ items, options, onSave, emptyText = 'None', placeholder, link }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState([]);
  const start = () => { setDraft(items.map((x) => x.id)); setEditing(true); };
  if (!editing) {
    return (
      <div className="inline-view" tabIndex={0} onClick={start} onKeyDown={(e) => e.key === 'Enter' && start()}>
        {items.length ? items.map((x) => (
          link ? <Link key={x.id} className="label-chip" to={link(x)} onClick={(e) => e.stopPropagation()}>{tr(x.name)}</Link>
            : <span key={x.id} className="label-chip">{tr(x.name)}</span>
        )) : <span className="muted">{emptyText}</span>}
      </div>
    );
  }
  const done = (final) => {
    setEditing(false);
    if (final.join() !== items.map((x) => x.id).join()) onSave(final.map((id) => ({ id })));
  };
  return <ChipPicker autoFocus options={options} value={draft} onChange={setDraft} onDone={done} placeholder={placeholder} />;
}

export const componentOptions = (meta) => (meta?.components ?? []).map((c) => ({ value: c.id, label: c.name }));
export const versionOptions = (meta, current = []) => (meta?.versions ?? [])
  .filter((v) => !v.archived || current.includes(v.id))
  .map((v) => ({ value: v.id, label: v.name, hint: v.released ? 'released' : v.releaseDate ? tr("due {0}", [formatDate(v.releaseDate)]) : '' }));

// ---------- time tracking ----------
export function TimeTracking({ issue, onChanged }) {
  const t = issue.fields.timetracking ?? {};
  const [logging, setLogging] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const spent = t.timeSpentSeconds ?? 0;
  const left = t.remainingEstimateSeconds ?? 0;
  const total = Math.max(spent + left, t.originalEstimateSeconds ?? 0, 1);
  const none = !spent && t.originalEstimateSeconds == null && t.remainingEstimateSeconds == null;
  return (
    <div className="timetracking">
      {none ? <span className="muted">{tr("No time logged")}</span> : (
        <>
          <div className="tt-bar" role="img" aria-label={tr("{0} logged, {1} remaining", [t.timeSpent ?? '0m', t.remainingEstimate ?? tr('nothing')])}>
            <span className="tt-spent" style={{ width: `${(spent / total) * 100}%` }} />
            {spent > (t.originalEstimateSeconds ?? Infinity) && <span className="tt-over" />}
          </div>
          <div className="tt-legend small">
            <span><b>{t.timeSpent ?? '0m'}</b> {tr("logged")}</span>
            <span><b>{t.remainingEstimate ?? '—'}</b> {tr("remaining")}</span>
          </div>
          {t.originalEstimate && <div className="muted small">{tr("Original estimate")} {t.originalEstimate}</div>}
        </>
      )}
      <div className="btn-row">
        <button className="btn btn-subtle btn-sm" onClick={() => setLogging(true)}><Clock size={14} /> {tr("Log work")}</button>
        <button className="btn btn-subtle btn-sm" onClick={() => setEstimating(true)}>{tr("Estimate")}</button>
      </div>
      {logging && <LogWork issue={issue} onClose={() => setLogging(false)} onSaved={() => { setLogging(false); onChanged(); }} />}
      {estimating && <Estimates issue={issue} onClose={() => setEstimating(false)} onSaved={() => { setEstimating(false); onChanged(); }} />}
    </div>
  );
}

/** Now as 'YYYY-MM-DDTHH:mm' in local time (toISOString would give UTC). */
const localNow = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function LogWork({ issue, onClose, onSaved }) {
  const [f, setF] = useState({ timeSpent: '', started: localNow(), comment: '' });
  const [error, setError] = useState(null);
  const ok = f.timeSpent.trim() && validDuration(f.timeSpent);
  const submit = async (e) => {
    e.preventDefault();
    try { await api.addWorklog(issue.key, { timeSpent: f.timeSpent, started: new Date(f.started).toISOString(), comment: f.comment }); onSaved(); } catch (err) { setError(err); }
  };
  return (
    <Modal title={tr("Log work on {0}", [issue.key])} onClose={onClose} width={480} footer={<>
      <span className="spacer" />
      <button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button>
      <button className="btn btn-primary" form="log-work" disabled={!ok}>{tr("Log")}</button>
    </>}>
      <form id="log-work" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <div className="form-row-2">
          <label>{tr("Time spent")} <input autoFocus value={f.timeSpent} placeholder="2h 30m" onChange={(e) => setF({ ...f, timeSpent: e.target.value })} aria-invalid={!validDuration(f.timeSpent)} /></label>
          <label>{tr("Date started")} <DatePicker time value={f.started} onChange={(e) => setF({ ...f, started: e.target.value })} /></label>
        </div>
        <span className="muted small">{tr("Use w, d, h and m: 1w = 5d, 1d = 8h. The remaining estimate goes down by the time you log.")}</span>
        <label>{tr("What you worked on")} <textarea rows={3} value={f.comment} onChange={(e) => setF({ ...f, comment: e.target.value })} /></label>
      </form>
    </Modal>
  );
}

function Estimates({ issue, onClose, onSaved }) {
  const t = issue.fields.timetracking ?? {};
  const [f, setF] = useState({ originalEstimate: t.originalEstimate ?? '', remainingEstimate: t.remainingEstimate ?? '' });
  const [error, setError] = useState(null);
  const ok = validDuration(f.originalEstimate) && validDuration(f.remainingEstimate);
  const submit = async (e) => {
    e.preventDefault();
    const tt = {};
    if (f.originalEstimate !== (t.originalEstimate ?? '')) tt.originalEstimate = f.originalEstimate || null;
    if (f.remainingEstimate !== (t.remainingEstimate ?? '')) tt.remainingEstimate = f.remainingEstimate || null;
    try { if (Object.keys(tt).length) await api.updateIssue(issue.key, { timetracking: tt }); onSaved(); } catch (err) { setError(err); }
  };
  return (
    <Modal title={tr("Estimate")} onClose={onClose} width={440} footer={<>
      <span className="spacer" />
      <button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button>
      <button className="btn btn-primary" form="estimates" disabled={!ok}>{tr("Save")}</button>
    </>}>
      <form id="estimates" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <div className="form-row-2">
          <label>{tr("Original estimate")} <input autoFocus value={f.originalEstimate} placeholder="3d" onChange={(e) => setF({ ...f, originalEstimate: e.target.value })} aria-invalid={!validDuration(f.originalEstimate)} /></label>
          <label>{tr("Remaining")} <input value={f.remainingEstimate} placeholder="2d 4h" onChange={(e) => setF({ ...f, remainingEstimate: e.target.value })} aria-invalid={!validDuration(f.remainingEstimate)} /></label>
        </div>
        <span className="muted small">{tr("Use w, d, h and m: 1w = 5d, 1d = 8h. Leave empty to clear.")}</span>
      </form>
    </Modal>
  );
}

export function WorkLog({ issueKey, updated }) {
  const { user, toast } = useApp();
  const [items, setItems] = useState(null);
  const load = useCallback(() => api.worklogs(issueKey).then((r) => setItems(r.worklogs)).catch(() => setItems([])), [issueKey]);
  useEffect(() => { load(); }, [load, updated]);
  if (!items) return null;
  if (!items.length) return <p className="muted">{tr("No work logged yet. Use")} <b>{tr("Log work")}</b> {tr("under Time tracking.")}</p>;
  const remove = async (w) => {
    if (!confirm(tr("Delete {0} logged by {1}?", [w.timeSpent, w.author?.displayName ?? tr('someone')]))) return;
    try { await api.deleteWorklog(issueKey, w.id); load(); window.dispatchEvent(new Event('trackr:issue-changed')); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="history">
      {[...items].reverse().map((w) => (
        <div key={w.id} className="history-row">
          <Avatar user={w.author} size={24} />
          <div className="grow">
            <strong>{w.author?.displayName ?? tr("Someone")}</strong> {tr("logged")} <strong>{w.timeSpent}</strong> <span className="muted small" title={w.started}>{formatDate(w.started)}</span>
            {w.comment && <div className="small">{w.comment}</div>}
          </div>
          {(w.author?.accountId === user.accountId || user.role === 'admin') && (
            <button className="icon-btn" aria-label={tr("Delete this work")} title={tr("Delete")} onClick={() => remove(w)}><Trash2 size={15} /></button>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------- linked issues ----------
export function LinkedIssues({ issue, onChanged, adding, setAdding }) {
  const { toast } = useApp();
  const links = issue.fields.issuelinks ?? [];
  const groups = new Map();
  for (const l of links) {
    const label = l.outwardIssue ? l.type.outward : l.type.inward;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(l);
  }
  const remove = async (l) => {
    try { await api.deleteIssueLink(l.id); onChanged(); } catch (e) { toast(e.message, 'error'); }
  };
  if (!links.length && !adding) return null;
  return (
    <section className="linked-issues">
      <div className="section-head">
        <h3>{tr("Linked issues")}</h3>
        {!adding && <button className="btn btn-subtle" onClick={() => setAdding(true)} title={tr("Link an issue")}>＋</button>}
      </div>
      {adding && <AddLink issue={issue} onDone={(changed) => { setAdding(false); if (changed) onChanged(); }} />}
      {[...groups].map(([label, list]) => (
        <div key={label} className="link-group">
          <div className="muted small link-label">{tr(label)}</div>
          <div className="child-list">
            {list.map((l) => {
              const o = l.outwardIssue ?? l.inwardIssue;
              return (
                <div key={l.id} className="child-row">
                  <IssueTypeIcon type={o.fields.issuetype.name} />
                  <Link to={`/browse/${o.key}`} className={`issue-key ${catKey(o.fields.status) === 'done' ? 'done' : ''}`}>{o.key}</Link>
                  <Link to={`/browse/${o.key}`} className="grow summary-link">{o.fields.summary}</Link>
                  <PriorityIcon priority={o.fields.priority?.name} />
                  <StatusLozenge status={o.fields.status} />
                  <button className="icon-btn" aria-label={tr("Remove link to {0}", [o.key])} title={tr("Remove link")} onClick={() => remove(l)}><X size={15} /></button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}

function AddLink({ issue, onDone }) {
  const [choice, setChoice] = useState(0);
  const [target, setTarget] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!target) return;
    const c = LINK_CHOICES[choice];
    setBusy(true);
    try {
      // Jira: inwardIssue <outward> outwardIssue, e.g. inward blocks outward
      if (c.out) await api.addIssueLink(c.type, issue.key, target.key); else await api.addIssueLink(c.type, target.key, issue.key);
      onDone(true);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <form className="add-link" onSubmit={submit}>
      <ErrorBanner error={error} />
      <div className="add-link-row">
        <Select aria-label={tr("Link type")} value={choice} onChange={(e) => setChoice(Number(e.target.value))}>
          {LINK_CHOICES.map((c, i) => <option key={c.label} value={i}>{c.label}</option>)}
        </Select>
        <IssueSearch exclude={issue.key} value={target} onChange={setTarget} />
      </div>
      <div className="btn-row">
        <button className="btn btn-primary" disabled={!target || busy}>{tr("Link")}</button>
        <button type="button" className="btn btn-subtle" onClick={() => onDone(false)}>{tr("Cancel")}</button>
      </div>
    </form>
  );
}

/** Find an issue by key or summary. */
export function IssueSearch({ value, onChange, exclude, autoFocus = true, placeholder = 'Search by key or summary' }) {
  const [text, setText] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const timer = useRef(null);
  const input = useRef(null);
  const skip = [].concat(exclude ?? []);
  useEffect(() => {
    clearTimeout(timer.current);
    if (!text.trim()) { setResults([]); return undefined; }
    timer.current = setTimeout(() => {
      api.issuePicker(text.trim()).then((r) => setResults((r.sections?.[0]?.issues ?? []).filter((i) => !skip.includes(i.key)).slice(0, 8))).catch(() => setResults([]));
    }, 150);
    return () => clearTimeout(timer.current);
  }, [text, skip.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = open && results.length > 0;
  // Floats over the page like the other menus, so a modal or panel doesn't cut it off
  useLayoutEffect(() => {
    if (!shown) return undefined;
    const place = () => {
      const r = input.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      const width = Math.max(r.width, 320);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setPos(below < 220 && r.top > below
        ? { left, width, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(320, r.top - 12) }
        : { left, width, top: r.bottom + 4, maxHeight: Math.min(320, below - 12) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [shown]);
  const pick = (r) => { onChange(r); setText(''); setResults([]); };
  if (value) {
    return (
      <div className="picked-issue">
        <strong>{value.key}</strong> <span className="grow">{value.summary}</span>
        <button type="button" className="icon-btn" aria-label={tr("Choose another issue")} onClick={() => { onChange(null); setText(''); }}><X size={15} /></button>
      </div>
    );
  }
  return (
    <div className="issue-search">
      <input ref={input} autoFocus={autoFocus} value={text} placeholder={placeholder} aria-label={tr("Issue to link")} role="combobox" aria-expanded={shown} autoComplete="off"
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === 'Enter' && (results[active] || text)) { e.preventDefault(); if (results[active]) pick(results[active]); }
          if (e.key === 'Escape' && shown) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        }} />
      {shown && pos && createPortal(
        <div className="labels-menu issue-search-menu" role="listbox" style={{ position: 'fixed', ...pos }}>
          {results.map((r, i) => (
            <button key={r.key} type="button" role="option" aria-selected={i === active} className={`menu-item${i === active ? ' active' : ''}`}
              onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => pick(r)}>
              <strong>{r.key}</strong> <span className="ellipsis">{r.summary}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

// ---------- a project's own fields ----------
export function customDisplay(field, v, users) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return null;
  switch (field.type) {
    case 'multiselect': return v.map((x) => <span key={x} className="label-chip">{x}</span>);
    case 'user': return <span className="field-inline"><Avatar user={v} size={20} /> {v.displayName}</span>;
    case 'date': return formatDate(v);
    case 'url': return <a href={v} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{v.replace(/^https?:\/\//, '')}</a>;
    case 'number': return String(v);
    default: return String(v);
  }
}

/** Edits one project field on an issue (all types but paragraph, which lives in the main column). */
export function CustomFieldEditor({ field, value, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const start = () => { setDraft(field.type === 'multiselect' ? (value ?? []) : field.type === 'user' ? value?.accountId ?? null : value ?? ''); setEditing(true); };
  if (field.type === 'select') {
    return (
      <Select value={value ?? ''} aria-label={field.name} onChange={(e) => onSave(e.target.value || null)}>
        <option value="">{tr("None")}</option>
        {value && !field.options.includes(value) && <option>{value}</option>}
        {field.options.map((o) => <option key={o}>{o}</option>)}
      </Select>
    );
  }
  if (field.type === 'user') return <UserSelect value={value?.accountId} current={value} emptyLabel="None" onChange={(v) => onSave(v)} />;
  if (!editing) {
    return (
      <div className="inline-view" tabIndex={0} onClick={start} onKeyDown={(e) => e.key === 'Enter' && start()}>
        {customDisplay(field, value) ?? <span className="muted">{tr("None")}</span>}
      </div>
    );
  }
  if (field.type === 'multiselect') {
    return <ChipPicker autoFocus options={field.options.map((o) => ({ value: o, label: o }))} value={draft} onChange={setDraft}
      onDone={(final) => { setEditing(false); if (JSON.stringify(final) !== JSON.stringify(value ?? [])) onSave(final); }} />;
  }
  const commit = () => { setEditing(false); if (String(draft ?? '') !== String(value ?? '')) onSave(draft === '' ? null : draft); };
  return (
    <input className="inline-edit" autoFocus type={{ number: 'number', date: 'date', url: 'url' }[field.type] ?? 'text'} value={draft ?? ''}
      placeholder={field.type === 'url' ? 'https://' : ''} aria-label={field.name}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }} />
  );
}

/** Inputs for a project field in the Create issue form. */
export function CustomFieldInput({ field, value, onChange, id }) {
  switch (field.type) {
    case 'paragraph': return <textarea id={id} rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'number': return <input id={id} type="number" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'date': return <DatePicker id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'url': return <input id={id} type="url" placeholder="https://" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'select': return (
      <Select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{tr("None")}</option>
        {field.options.map((o) => <option key={o}>{o}</option>)}
      </Select>
    );
    case 'multiselect': return <ChipPicker id={id} options={field.options.map((o) => ({ value: o, label: o }))} value={value ?? []} onChange={onChange} />;
    case 'user': return <UserSelect id={id} value={value} emptyLabel="None" onChange={onChange} />;
    default: return <input id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }
}

export { timeAgo, Link2 };
