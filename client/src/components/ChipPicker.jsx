import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { tr } from '../i18n.js';

/**
 * Pick several values from a list, shown as chips (components, versions, multi-select fields).
 * `options`: [{ value, label, hint }]. With `onCreate`, typing a new name offers to add it.
 */
export default function ChipPicker({ options, value, onChange, placeholder = 'Choose…', id, autoFocus, onDone, onCreate, createLabel = 'Add' }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const box = useRef(null);
  const input = useRef(null);
  const listId = `${id ?? 'chips'}-list`;
  const label = (v) => options.find((o) => o.value === v)?.label ?? v;

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    const list = options.filter((o) => !value.includes(o.value) && (!q || o.label.toLowerCase().includes(q)));
    if (onCreate && q && !options.some((o) => o.label.toLowerCase() === q)) list.push({ value: null, label: text.trim(), create: true });
    return list;
  }, [options, value, text, onCreate]);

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

  const pick = async (o) => {
    setText(''); setActive(0);
    if (o.create) {
      const v = await onCreate(o.label);
      if (v != null) onChange([...value, v]);
    } else onChange([...value, o.value]);
    input.current?.focus();
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); setOpen(true);
      if (shown.length) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && shown[active]) pick(shown[active]); else if (!text) onDone?.(value);
    } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
    else if (e.key === 'Escape') { if (open) { e.stopPropagation(); setOpen(false); } else onDone?.(value); }
  };
  const onBlur = (e) => {
    if (box.current?.contains(e.relatedTarget)) return;
    setOpen(false); setText('');
    onDone?.(value);
  };

  return (
    <div ref={box} className="labels-input" onClick={() => input.current?.focus()} onBlur={onBlur}>
      {value.map((v) => (
        <span key={v} className="label-chip">
          {label(v)}
          <button type="button" aria-label={tr("Remove {0}", [label(v)])} onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => { e.stopPropagation(); onChange(value.filter((x) => x !== v)); }}><X size={12} /></button>
        </span>
      ))}
      <input ref={input} id={id} autoFocus={autoFocus} value={text} placeholder={value.length ? '' : placeholder}
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" autoComplete="off"
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown} />
      {open && pos && (
        <div className="labels-menu" id={listId} role="listbox" style={{ position: 'fixed', ...pos }}>
          {shown.length === 0 && <div className="menu-heading">{options.length ? tr("Nothing else to add") : tr("Nothing to choose yet")}</div>}
          {shown.map((o, i) => (
            <button key={o.create ? '+new' : o.value} type="button" role="option" aria-selected={i === active} tabIndex={-1}
              className={`menu-item${i === active ? ' active' : ''}`}
              onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
              {o.create ? <>{createLabel}: <strong>{o.label}</strong></> : <>{o.label}{o.hint && <span className="muted small"> · {o.hint}</span>}</>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
