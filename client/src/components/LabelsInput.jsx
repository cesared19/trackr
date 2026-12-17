import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../api.js';
import { tr } from '../i18n.js';

const cache = new Map();
/** Labels in use, the project's own first. Cached for a minute per project. */
function loadLabels(project) {
  const hit = cache.get(project);
  if (hit && Date.now() - hit.at < 60_000) return hit.promise;
  const promise = api.labels(project).then((r) => ({ values: r.values ?? [], inProject: r.inProject ?? 0 }))
    .catch(() => ({ values: [], inProject: 0 }));
  cache.set(project, { at: Date.now(), promise });
  return promise;
}
/** Call after saving labels so new ones show up in the next suggestions. */
export const forgetLabels = () => cache.clear();

// Jira labels can't contain spaces
const clean = (s) => s.trim().replace(/\s+/g, '_');

/**
 * Labels as chips, with suggestions from the project's existing labels as you type.
 * Enter, Tab, comma or space adds what you typed; Backspace on an empty field removes the last one.
 */
export default function LabelsInput({ value, onChange, project, autoFocus, onDone, id, placeholder = 'Add labels' }) {
  const [text, setText] = useState('');
  const [all, setAll] = useState({ values: [], inProject: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const box = useRef(null);
  const input = useRef(null);
  const listId = `${id ?? 'labels'}-list`;

  useEffect(() => { let live = true; loadLabels(project).then((r) => live && setAll(r)); return () => { live = false; }; }, [project]);

  const options = useMemo(() => {
    const q = text.trim().toLowerCase();
    const taken = new Set(value.map((v) => v.toLowerCase()));
    const list = all.values.map((v, i) => ({ v, here: i < all.inProject }))
      .filter((o) => !taken.has(o.v.toLowerCase()) && (!q || o.v.toLowerCase().includes(q)));
    // matches that start with what you typed come first, keeping the project's labels ahead
    if (q) list.sort((a, b) => (b.here - a.here) || (b.v.toLowerCase().startsWith(q) - a.v.toLowerCase().startsWith(q)));
    const out = list.slice(0, 50);
    const typed = clean(text);
    if (typed && !all.values.some((v) => v.toLowerCase() === typed.toLowerCase()) && !taken.has(typed.toLowerCase())) {
      out.push({ v: typed, create: true });
    }
    return out;
  }, [all, text, value]);

  useEffect(() => setActive(0), [text]);

  // fixed position, so modals that scroll don't clip the list
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      setPos(below < 200 && r.top > below
        ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(260, r.top - 12) }
        : { left: r.left, width: r.width, top: r.bottom + 4, maxHeight: Math.min(260, below - 12) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, value.length]);

  const withLabel = (label) => {
    const l = clean(label);
    return l && !value.some((v) => v.toLowerCase() === l.toLowerCase()) ? [...value, l] : value;
  };
  const add = (label) => {
    const next = withLabel(label);
    if (next !== value) onChange(next);
    setText('');
    input.current?.focus();
  };
  const remove = (l) => onChange(value.filter((v) => v !== l));

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (options.length) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (e.key === 'Enter') {
      e.preventDefault(); // don't submit the form
      if (open && options[active]) add(options[active].v);
      else if (text.trim()) add(text);
      else onDone?.(value);
    } else if ((e.key === ',' || e.key === ' ') && text.trim()) {
      e.preventDefault();
      add(text);
    } else if (e.key === 'Tab' && text.trim()) {
      e.preventDefault();
      add(open && options[active] ? options[active].v : text);
    } else if (e.key === 'Backspace' && !text && value.length) {
      remove(value[value.length - 1]);
    } else if (e.key === 'Escape') {
      if (open) { e.stopPropagation(); setOpen(false); } else onDone?.(value);
    }
  };

  // leaving the whole field adds what was typed and closes the list
  const onBlur = (e) => {
    if (box.current?.contains(e.relatedTarget)) return;
    setOpen(false);
    const next = withLabel(text);
    if (next !== value) onChange(next);
    setText('');
    onDone?.(next);
  };

  const firstOther = options.findIndex((o) => !o.here && !o.create);
  return (
    <div ref={box} className="labels-input" onClick={() => input.current?.focus()} onBlur={onBlur}>
      {value.map((l) => (
        <span key={l} className="label-chip">
          {l}
          <button type="button" aria-label={tr("Remove {0}", [l])} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); remove(l); }}><X size={12} /></button>
        </span>
      ))}
      <input ref={input} id={id} autoFocus={autoFocus} value={text} placeholder={value.length ? '' : placeholder}
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" autoComplete="off"
        aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
        onChange={(e) => { setText(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown} />
      {open && pos && options.length > 0 && (
        <div className="labels-menu" id={listId} role="listbox" style={{ position: 'fixed', ...pos }}>
          {options.map((o, i) => (
            <div key={o.create ? '+new' : o.v}>
              {i === 0 && all.inProject > 0 && o.here && <div className="menu-heading">{tr("In this project")}</div>}
              {i === firstOther && <div className="menu-heading">{firstOther === 0 ? tr("Labels") : tr("Other projects")}</div>}
              <button type="button" id={`${listId}-${i}`} role="option" aria-selected={i === active} tabIndex={-1}
                className={`menu-item${i === active ? ' active' : ''}`}
                onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => add(o.v)}>
                {o.create ? <>{tr("New label:")} <strong>{o.v}</strong></> : o.v}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
