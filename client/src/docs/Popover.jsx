import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useMenuPosition } from '../components/Select.jsx';

/** A floating panel under an anchor (flips up when there's no room), closed by Escape or a click elsewhere. */
export default function Popover({ anchor, open, onClose, children, width = 260, maxHeight = 420, className = '', label }) {
  const menu = useRef(null);
  const pos = useMenuPosition(anchor, open, { minWidth: width, maxHeight, menu });
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!menu.current?.contains(e.target) && !anchor.current?.contains(e.target)) onClose(); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor.current?.focus?.(); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true); };
  }, [open, onClose, anchor]);
  if (!open || !pos) return null;
  return createPortal(
    <div ref={menu} role="dialog" aria-label={label} className={`labels-menu doc-popover ${className}`}
      style={{ position: 'fixed', ...pos, width: Math.max(width, 0), overflow: 'auto' }}>
      {children}
    </div>,
    document.body,
  );
}
