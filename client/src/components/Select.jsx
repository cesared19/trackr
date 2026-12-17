import { Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { tr } from '../i18n.js';

/** The text inside an <option>, for its label and for searching. */
const textOf = (node) => {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement(node)) return textOf(node.props.children);
  return '';
};

/** Flattens <option> and <optgroup> children (through fragments, arrays and conditionals) into a list. */
function readOptions(children, group, out = []) {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    if (c.type === Fragment) return readOptions(c.props.children, group, out);
    if (c.type === 'optgroup') { out.push({ heading: c.props.label }); return readOptions(c.props.children, c.props.label, out); }
    if (c.type === 'option') {
      const label = textOf(c.props.children);
      out.push({ value: String(c.props.value ?? label), label, icon: c.props.icon, hint: c.props.hint, disabled: !!c.props.disabled, group });
    }
  });
  return out;
}

/**
 * Trackr's dropdown, used in place of the browser's <select> so every list looks and works the same.
 * A drop-in: takes the same `value`, `onChange(e)` (read `e.target.value`) and <option>/<optgroup> children.
 * An <option> may carry `icon` (shown before its text) and `hint` (shown after it, dimmed).
 * Long lists get a search box; typing while the button is focused jumps to or searches for a match.
 */
/**
 * Where a floating menu goes under (or, without room, over) `anchor`: fixed position, so modals and tables don't clip it.
 * Follows the anchor on scroll and resize; scrolling inside `menu` itself doesn't move it.
 */
export function useMenuPosition(anchor, open, { minWidth = 180, maxHeight = 340, menu } = {}) {
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return undefined; }
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      const width = Math.min(Math.max(r.width, minWidth), window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setPos(below < 240 && r.top > below
        ? { left, width, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(maxHeight, r.top - 12) }
        : { left, width, top: r.bottom + 4, maxHeight: Math.min(maxHeight, below - 12) });
    };
    place();
    const onScroll = (e) => { if (!menu?.current?.contains(e.target)) place(); };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', onScroll, true); };
  }, [open, minWidth, maxHeight]); // eslint-disable-line react-hooks/exhaustive-deps
  return pos;
}

export default function Select({
  value, onChange, children, id, name, disabled, className = '', style, placeholder = 'Choose…',
  searchable, 'aria-label': ariaLabel, 'aria-invalid': ariaInvalid, autoFocus, menuWidth,
}) {
  const options = useMemo(() => readOptions(children), [children]);
  const choices = options.filter((o) => !o.heading);
  const current = choices.find((o) => o.value === String(value ?? ''));
  const canSearch = searchable ?? choices.length > 10;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const button = useRef(null);
  const menu = useRef(null);
  const listId = useId();

  const filter = (q) => {
    const t = q.trim().toLowerCase();
    return t ? options.filter((o) => !o.heading && `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(t)) : options;
  };
  const shown = useMemo(() => filter(query), [options, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickable = shown.map((o, i) => (o.heading || o.disabled ? -1 : i)).filter((i) => i >= 0);
  // Where the highlight starts: the chosen option, or the first match while searching
  const startAt = (q) => {
    const list = filter(q);
    const sel = q.trim() ? -1 : list.findIndex((o) => !o.heading && o.value === String(value ?? ''));
    return sel >= 0 ? sel : list.findIndex((o) => !o.heading && !o.disabled);
  };
  const search = (q) => { setQuery(q); setActive(startAt(q)); };

  const openMenu = (q = '') => {
    if (disabled) return;
    search(q);
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false); setQuery('');
    if (refocus) button.current?.focus();
  };
  const choose = (o) => {
    if (!o || o.disabled) return;
    close();
    if (o.value !== String(value ?? '')) {
      const target = { value: o.value, name };
      onChange?.({ target, currentTarget: target, preventDefault() {}, stopPropagation() {} });
    }
  };

  const pos = useMenuPosition(button, open, { minWidth: menuWidth ?? 180, menu });

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!menu.current?.contains(e.target) && !button.current?.contains(e.target)) close(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open && active >= 0) menu.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const move = (step) => {
    if (!pickable.length) return;
    const at = pickable.indexOf(active);
    const next = at < 0 ? (step > 0 ? 0 : pickable.length - 1) : Math.max(0, Math.min(pickable.length - 1, at + step));
    setActive(pickable[next]);
  };

  // Type-ahead on a short list without a search box: jump to the next option starting with the typed letters
  const typed = useRef({ text: '', at: 0 });
  const typeAhead = (ch) => {
    const now = Date.now();
    typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + ch.toLowerCase(), at: now };
    const t = typed.current.text;
    const hit = shown.findIndex((o) => !o.heading && !o.disabled && o.label.toLowerCase().startsWith(t));
    if (hit < 0) return;
    if (open) setActive(hit); else choose(shown[hit]);
  };

  const onKeyDown = (e) => {
    const k = e.key;
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') { e.preventDefault(); openMenu(); }
      else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (canSearch) openMenu(k); else typeAhead(k);
      }
      return;
    }
    if (k === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (k === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (k === 'Home') { e.preventDefault(); setActive(pickable[0] ?? -1); }
    else if (k === 'End') { e.preventDefault(); setActive(pickable.at(-1) ?? -1); }
    else if (k === 'PageDown') { e.preventDefault(); move(8); }
    else if (k === 'PageUp') { e.preventDefault(); move(-8); }
    else if (k === 'Enter' || (k === ' ' && !canSearch)) { e.preventDefault(); choose(shown[active]); }
    else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (k === 'Tab') close(false);
    else if (!canSearch && k.length === 1 && !e.metaKey && !e.ctrlKey) typeAhead(k);
  };

  return (
    <>
      <button ref={button} type="button" id={id} className={`select ${className}`} style={style} disabled={disabled} autoFocus={autoFocus}
        role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={ariaLabel}
        aria-invalid={ariaInvalid} aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        onClick={() => (open ? close() : openMenu())} onKeyDown={canSearch && open ? undefined : onKeyDown}>
        <span className="select-value">
          {current ? <>{current.icon && <span className="select-icon" aria-hidden="true">{current.icon}</span>}<span className="select-text">{current.label}</span></> : <span className="select-text muted">{placeholder}</span>}
        </span>
        <ChevronDown className="select-chevron" size={16} aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <div ref={menu} className="labels-menu select-menu" style={{ position: 'fixed', ...pos }}
          onMouseDown={(e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }}>
          {canSearch && (
            <div className="select-search">
              <Search size={15} aria-hidden="true" />
              <input autoFocus value={query} placeholder={tr("Search…")} aria-label={tr("Search the list")} aria-controls={listId} onKeyDown={onKeyDown}
                aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                onChange={(e) => search(e.target.value)} />
            </div>
          )}
          <div id={listId} role="listbox" aria-label={ariaLabel} className="select-list">
            {shown.length === 0 && <div className="menu-heading">{tr("No matches")}</div>}
            {shown.map((o, i) => (o.heading
              ? <div key={`h${i}`} className="menu-heading" role="presentation">{o.heading}</div>
              : (
                <div key={`${o.value}-${i}`} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={o.value === String(value ?? '')}
                  aria-disabled={o.disabled || undefined}
                  className={`menu-item${i === active ? ' active' : ''}${o.disabled ? ' disabled' : ''}${o.value === String(value ?? '') ? ' selected' : ''}`}
                  onMouseEnter={() => !o.disabled && setActive(i)} onClick={() => choose(o)}>
                  {o.icon && <span className="select-icon" aria-hidden="true">{o.icon}</span>}
                  <span className="select-text">{o.label}</span>
                  {o.hint && <span className="muted small select-hint">{o.hint}</span>}
                  {o.value === String(value ?? '') && <Check className="select-check" size={15} aria-hidden="true" />}
                </div>
              )))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
