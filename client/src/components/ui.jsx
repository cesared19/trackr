import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useApp } from '../App.jsx';
import Select from './Select.jsx';
import { tr, trm, locale } from '../i18n.js';

export const ISSUE_TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
export const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
// The API speaks Jira's status categories (new / indeterminate / done); the UI styles them as todo / inprogress / done.
const CATEGORY_CLASS = { new: 'todo', indeterminate: 'inprogress', done: 'done' };
export const catKey = (status) => CATEGORY_CLASS[status?.statusCategory?.key] ?? 'todo';

export function Avatar({ user, size = 24, title }) {
  if (!user) {
    return (
      <span className="avatar avatar-empty" style={{ width: size, height: size }} title={title ?? tr("Unassigned")}>
        <svg viewBox="0 0 24 24" width={size * 0.7} height={size * 0.7}><circle cx="12" cy="9" r="4" fill="currentColor" /><path d="M4 21c1-4.5 4.5-6.5 8-6.5s7 2 8 6.5" fill="currentColor" /></svg>
      </span>
    );
  }
  const initials = user.displayName.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className="avatar" title={title ?? user.displayName}
      style={{ width: size, height: size, background: user.avatarColor, fontSize: Math.max(9, size * 0.4) }}>
      {user.avatarImage ? <img src={user.avatarImage} alt="" loading="lazy" draggable="false" /> : initials}
    </span>
  );
}

const TYPE_STYLE = {
  Epic: { bg: '#904ee2', path: 'M9.5 2.5 4 9.5h4l-1.5 5 5.5-7H8z' },
  Story: { bg: '#63ba3c', path: 'M5 3h6a1 1 0 0 1 1 1v9.2a.5.5 0 0 1-.8.4L8 11.5l-3.2 2.1a.5.5 0 0 1-.8-.4V4a1 1 0 0 1 1-1z' },
  Task: { bg: '#4bade8', path: 'M4.5 8.2 7 10.7l4.5-5.2' , stroke: true },
  Bug: { bg: '#e5493a', circle: true },
  Subtask: { bg: '#4bade8', path: 'M4.5 4.5h3v3h-3zM8.5 8.5h3v3h-3z', stroke: true },
};
export function IssueTypeIcon({ type, size = 16 }) {
  const s = TYPE_STYLE[type] ?? TYPE_STYLE.Task;
  return (
    <svg className="type-icon" width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={tr(type)}>
      <title>{tr(type)}</title>
      <rect width="16" height="16" rx="3" fill={s.bg} />
      {s.circle ? <circle cx="8" cy="8" r="3.5" fill="white" />
        : s.stroke ? <path d={s.path} fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        : <path d={s.path} fill="white" />}
    </svg>
  );
}

const PRIO = {
  Highest: { c: '#cd1317', d: 'M3 9.5 8 5l5 4.5M3 13 8 8.5l5 4.5' },
  High: { c: '#e9494a', d: 'M3 10.5 8 6l5 4.5' },
  Medium: { c: '#e97f33', d: 'M3 6.5h10M3 10h10' },
  Low: { c: '#2d8738', d: 'M3 6 8 10.5 13 6' },
  Lowest: { c: '#57a55a', d: 'M3 3 8 7.5 13 3M3 6.5 8 11l5-4.5' },
};
export function PriorityIcon({ priority, size = 16 }) {
  const p = PRIO[priority] ?? PRIO.Medium;
  return (
    <svg className="prio-icon" width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={tr("{0} priority", [tr(priority)])}>
      <title>{tr(priority)}</title>
      <path d={p.d} fill="none" stroke={p.c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function StatusLozenge({ status }) {
  if (!status) return null;
  return <span className={`lozenge lozenge-${catKey(status)}`}>{tr(status.name)}</span>;
}

export function EpicLozenge({ epic }) {
  if (!epic) return null;
  return <span className="lozenge lozenge-epic" title={`${epic.key} ${epic.fields.summary}`}>{epic.fields.summary}</span>;
}

export function Modal({ title, onClose, children, width = 640, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} role="dialog" aria-label={title}>
        {title && <div className="modal-header"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label={tr("Close")}><X size={18} /></button></div>}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

/** Small popover menu anchored to a trigger element. */
export function Dropdown({ trigger, children, align = 'left', className = '' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className={`dropdown ${className}`} ref={ref}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && <div className={`dropdown-menu align-${align}`} onClick={(e) => e.target.closest('[data-close]') && setOpen(false)}>{children}</div>}
    </div>
  );
}

/** `current` is the selected user's object, so a deactivated person (e.g. imported from Jira) still shows by name. */
/** `only` limits the choice to these people (say, those who can be assigned in a project); `current` still shows. */
export function UserSelect({ value, onChange, allowEmpty = true, emptyLabel = 'Unassigned', id, current, 'aria-label': ariaLabel, only }) {
  const { users: everyone } = useApp();
  const users = only ? everyone.filter((u) => only.has(u.accountId)) : everyone;
  const missing = value && !users.some((u) => u.accountId === value);
  return (
    <Select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} searchable={users.length > 6} aria-label={ariaLabel}>
      {allowEmpty && <option value="" icon={<Avatar user={null} size={20} />}>{emptyLabel}</option>}
      {missing && <option value={value} icon={<Avatar user={current} size={20} />}>{current?.displayName ?? tr("Someone")}</option>}
      {users.map((u) => <option key={u.accountId} value={u.accountId} icon={<Avatar user={u} size={20} />} hint={u.active === false ? 'deactivated' : undefined}>{u.displayName}</option>)}
    </Select>
  );
}

export function timeAgo(iso) {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return tr('just now');
  const rel = new Intl.RelativeTimeFormat(locale(), { numeric: 'always' }); // "2 days ago", "hace 2 días"
  if (s < 3600) return rel.format(-Math.floor(s / 60), 'minute');
  if (s < 86400) return rel.format(-Math.floor(s / 3600), 'hour');
  if (s < 86400 * 30) return rel.format(-Math.floor(s / 86400), 'day');
  return formatDate(iso);
}
export const formatDate = (iso) => (iso ? new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function Spinner() { return <div className="spinner" aria-label={tr("Loading")} />; }

export function ErrorBanner({ error }) {
  if (!error) return null;
  return <div className="banner banner-error">{trm(error.message ?? String(error))}</div>;
}
