import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useMenuPosition } from './Select.jsx';
import { tr, locale } from '../i18n.js';

const pad = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' for a local date. */
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d, n) => {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
};

/** The first day of the week where the browser is (Monday in most places, Sunday in the US and a few others). */
function firstDayOfWeek() {
  try {
    const loc = new Intl.Locale(navigator.language);
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    if (info?.firstDay) return info.firstDay % 7;
  } catch { /* older browsers */ }
  return /^(en-US|en-CA|ja|ko|zh-TW|he|pt-BR|es-MX|en-PH)/.test(navigator.language) ? 0 : 1;
}

/**
 * Trackr's date field, used in place of the browser's date input so it looks the same everywhere.
 * A drop-in: `value` is 'YYYY-MM-DD' (or 'YYYY-MM-DDTHH:mm' with `time`), `onChange(e)` gives `e.target.value` ('' when cleared).
 * Keyboard: arrows move a day or a week, Page Up / Down a month (with Shift, a year), Home / End the week, Enter picks.
 */
export default function DatePicker({
  value, onChange, id, name, disabled, time = false, clearable = true, min, max, placeholder,
  'aria-label': ariaLabel, 'aria-invalid': ariaInvalid, className = '',
}) {
  const day = parseDay(value);
  const timePart = time && /T(\d{2}:\d{2})/.exec(value ?? '')?.[1];
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(() => day ?? new Date());
  const [clock, setClock] = useState(timePart ?? '09:00');
  const button = useRef(null);
  const menu = useRef(null);
  const grid = useRef(null);
  const pos = useMenuPosition(button, open, { minWidth: 292, maxHeight: 420, menu });
  const weekStart = useMemo(firstDayOfWeek, []);
  const lang = locale(); // Trackr's language, in the browser's variant of it
  const minD = parseDay(min);
  const maxD = parseDay(max);
  const outOfRange = (d) => (minD && d < minD) || (maxD && d > maxD);

  const emit = (v) => {
    const target = { value: v, name };
    onChange?.({ target, currentTarget: target, preventDefault() {}, stopPropagation() {} });
  };
  const close = (refocus = true) => { setOpen(false); if (refocus) button.current?.focus(); };
  const openPicker = () => {
    if (disabled) return;
    setFocus(day ?? new Date());
    setClock(timePart ?? '09:00');
    setOpen(true);
  };
  const pick = (d) => {
    if (outOfRange(d)) return;
    emit(time ? `${isoDay(d)}T${/^\d{2}:\d{2}$/.test(clock) ? clock : '09:00'}` : isoDay(d));
    close();
  };

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!menu.current?.contains(e.target) && !button.current?.contains(e.target)) close(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // keep the keyboard on the highlighted day
  useEffect(() => {
    if (open && pos) grid.current?.querySelector('[data-focus="true"]')?.focus({ preventScroll: true });
  }, [open, pos, focus]);

  // six weeks starting on the week day before (or on) the 1st
  const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
  const start = addDays(first, -((first.getDay() - weekStart + 7) % 7));
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const weekdays = Array.from({ length: 7 }, (_, i) => addDays(start, i).toLocaleDateString(lang, { weekday: 'short' }));
  const today = isoDay(new Date());
  const label = day
    ? day.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' }) + (timePart ? `, ${timePart}` : '')
    : (placeholder ?? (time ? 'Choose a date and time' : 'Choose a date'));

  const onGridKey = (e) => {
    const k = e.key;
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (moves[k] != null) { e.preventDefault(); setFocus((f) => addDays(f, moves[k])); }
    else if (k === 'PageUp' || k === 'PageDown') { e.preventDefault(); setFocus((f) => addMonths(f, (k === 'PageUp' ? -1 : 1) * (e.shiftKey ? 12 : 1))); }
    else if (k === 'Home') { e.preventDefault(); setFocus((f) => addDays(f, -((f.getDay() - weekStart + 7) % 7))); }
    else if (k === 'End') { e.preventDefault(); setFocus((f) => addDays(f, 6 - ((f.getDay() - weekStart + 7) % 7))); }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); pick(focus); }
  };
  const onMenuKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };

  return (
    <>
      <span className={`datepicker ${className}`}>
        <button ref={button} type="button" id={id} className={`select date-button${day ? '' : ' empty'}`} disabled={disabled}
          aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel ? `${ariaLabel}: ${day ? label : 'none'}` : undefined} aria-invalid={ariaInvalid}
          onClick={() => (open ? close() : openPicker())}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || (e.key === 'Enter' && !open)) { e.preventDefault(); openPicker(); }
            else if ((e.key === 'Delete' || e.key === 'Backspace') && clearable && day) { e.preventDefault(); emit(''); }
          }}>
          <CalendarDays size={16} className="date-icon" aria-hidden="true" />
          <span className={`select-text${day ? '' : ' muted'}`}>{label}</span>
        </button>
        {clearable && day && !disabled && (
          <button type="button" className="date-clear" aria-label={tr("Clear {0}", [ariaLabel ?? tr('date')])} title={tr("Clear")} onClick={() => emit('')}><X size={14} /></button>
        )}
      </span>
      {open && pos && createPortal(
        <div ref={menu} className="labels-menu datepicker-menu" role="dialog" aria-label={ariaLabel ?? tr("Choose a date")}
          style={{ position: 'fixed', ...pos, width: 292 }} onKeyDown={onMenuKey}>
          <div className="dp-head">
            <button type="button" className="icon-btn" aria-label={tr("Previous month")} onClick={() => setFocus((f) => addMonths(f, -1))}><ChevronLeft size={18} /></button>
            <strong aria-live="polite">{focus.toLocaleDateString(lang, { month: 'long', year: 'numeric' })}</strong>
            <button type="button" className="icon-btn" aria-label={tr("Next month")} onClick={() => setFocus((f) => addMonths(f, 1))}><ChevronRight size={18} /></button>
          </div>
          <div className="dp-grid" role="grid" ref={grid} onKeyDown={onGridKey}>
            <div className="dp-row" role="row">{weekdays.map((w) => <span key={w} role="columnheader" className="dp-weekday">{w}</span>)}</div>
            {[0, 1, 2, 3, 4, 5].map((r) => (
              <div className="dp-row" role="row" key={r}>
                {days.slice(r * 7, r * 7 + 7).map((d) => {
                  const iso = isoDay(d);
                  const isFocus = iso === isoDay(focus);
                  const off = outOfRange(d);
                  return (
                    <button key={iso} type="button" role="gridcell" tabIndex={isFocus ? 0 : -1} data-focus={isFocus}
                      aria-selected={day ? iso === isoDay(day) : false} aria-disabled={off || undefined}
                      aria-label={d.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                      className={`dp-day${d.getMonth() !== focus.getMonth() ? ' other' : ''}${iso === today ? ' today' : ''}${(time ? isFocus : day && iso === isoDay(day)) ? ' chosen' : ''}${off ? ' off' : ''}`}
                      onClick={() => { setFocus(d); if (!time) pick(d); }}>
                      {d.getDate()}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {time && (
            <label className="dp-time">{tr("Time")}
              <input value={clock} onChange={(e) => setClock(e.target.value)} placeholder={tr("HH:MM")} inputMode="numeric" maxLength={5}
                aria-invalid={!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); pick(focus); } }} />
            </label>
          )}
          <div className="dp-foot">
            <button type="button" className="link-btn" onClick={() => { const t = new Date(); setFocus(t); if (time) setClock(`${pad(t.getHours())}:${pad(t.getMinutes())}`); else pick(t); }}>{time ? tr("Now") : tr("Today")}</button>
            {clearable && day && <button type="button" className="link-btn" onClick={() => { emit(''); close(); }}>{tr("Clear")}</button>}
            {time && <button type="button" className="btn btn-primary btn-sm dp-apply" disabled={!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)} onClick={() => pick(focus)}>{tr("Apply")}</button>}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
