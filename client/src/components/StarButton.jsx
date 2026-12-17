import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { tr } from '../i18n.js';

/** Sent on window whenever something is starred or unstarred, so the sidebar's Starred list follows. */
export const STARRED_EVENT = 'trackr:starred';
export const starredChanged = (items) => window.dispatchEvent(new CustomEvent(STARRED_EVENT, { detail: items ? { items } : {} }));

/** Stars a project or a dashboard (kind and id as the starred API takes them): it then shows in the sidebar's Starred. */
export function StarButton({ kind, id, name, starred, onChange, size = 16 }) {
  const { toast } = useApp();
  const [on, setOn] = useState(!!starred);
  const [busy, setBusy] = useState(false);
  useEffect(() => setOn(!!starred), [starred]);
  return (
    <button type="button" className={`star-btn ${on ? 'on' : ''}`} disabled={busy} aria-pressed={on}
      aria-label={on ? tr("Unstar {0}", [name]) : tr("Star {0}", [name])} title={on ? tr("Starred: in your sidebar") : tr("Star to keep it in your sidebar")}
      onClick={async (e) => {
        e.stopPropagation(); e.preventDefault();
        setBusy(true);
        try {
          const r = await api.setStar(kind, id, !on);
          setOn(!on); onChange?.(!on); starredChanged(r.items);
        } catch (err) { toast(err.message, 'error'); } finally { setBusy(false); }
      }}>
      <Star size={size} fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}
