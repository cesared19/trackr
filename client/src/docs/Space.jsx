import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ChevronDown, ChevronRight, FileText, Lock, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Trash2, House, Eye, EyeOff,
} from 'lucide-react';
import { docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { Dropdown, ErrorBanner, Spinner } from '../components/ui.jsx';
import { editPath, pagePath, spacePath } from './lib.js';
import { SpaceAccessBadge } from './SpaceAccess.jsx';
import { BarChart3, PenLine } from 'lucide-react';
import { CreatePageDialog } from './dialogs.jsx';
import { tr } from '../i18n.js';

const SpaceCtx = createContext(null);
export const useSpace = () => useContext(SpaceCtx);

export function SpaceIcon({ space, size = 28 }) {
  return (
    <span className="space-icon" style={{ width: size, height: size, fontSize: size * 0.55, background: space?.color || 'var(--primary-soft)', color: space?.color && !space?.icon ? '#fff' : 'var(--primary)' }} aria-hidden="true">
      {space?.icon || (space?.name ?? '?').slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Pages as a tree; `drafts` stay at the end of their level. */
function buildTree(rows) {
  const byParent = new Map();
  for (const r of rows) {
    const k = r.parentId ?? 'root';
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k).push(r);
  }
  const make = (k) => (byParent.get(k) ?? []).map((r) => ({ ...r, children: make(r.id) }));
  return make('root');
}

function useExpanded(spaceKey) {
  const storeKey = `trackr.docs.open.${spaceKey}`;
  const [open, setOpen] = useState(() => new Set(JSON.parse(localStorage.getItem(storeKey) ?? '[]')));
  useEffect(() => { setOpen(new Set(JSON.parse(localStorage.getItem(storeKey) ?? '[]'))); }, [storeKey]);
  const save = (s) => { setOpen(s); localStorage.setItem(storeKey, JSON.stringify([...s].slice(-300))); };
  return {
    has: (id) => open.has(id),
    toggle: (id) => { const s = new Set(open); if (s.has(id)) s.delete(id); else s.add(id); save(s); },
    add: (ids) => { if (ids.every((i) => open.has(i))) return; save(new Set([...open, ...ids])); },
  };
}

function TreeItem({ node, depth, current, expanded, onMove, onCreate, dragging, setDragging }) {
  const { space } = useSpace();
  const nav = useNavigate();
  const [zone, setZone] = useState(null);
  const isOpen = expanded.has(node.id);
  const hasKids = node.children.length > 0;
  const to = node.status === 'draft' ? editPath(space.key, node.id) : pagePath(space.key, node.id, node.title);
  const onDragOver = (e) => {
    if (!dragging || dragging === node.id) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    setZone(y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside');
  };
  return (
    <li role="treeitem" aria-expanded={hasKids ? isOpen : undefined} aria-selected={current === node.id}>
      <div className={`tree-row${current === node.id ? ' current' : ''}${zone ? ` drop-${zone}` : ''}${dragging === node.id ? ' dragging' : ''}`}
        style={{ paddingLeft: 4 + depth * 14 }}
        draggable={space.canEdit !== false && node.status !== 'draft'}
        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.id); setDragging(node.id); }}
        onDragEnd={() => { setDragging(null); setZone(null); }}
        onDragOver={onDragOver}
        onDragLeave={() => setZone(null)}
        onDrop={(e) => { e.preventDefault(); const z = zone; setZone(null); if (dragging && z) onMove(dragging, node, z); }}>
        <button type="button" className="tree-toggle" tabIndex={-1} aria-label={isOpen ? tr("Collapse") : tr("Expand")} style={{ visibility: hasKids ? 'visible' : 'hidden' }}
          onClick={() => expanded.toggle(node.id)}>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
        <Link to={to} className="tree-link" title={node.title || tr("Untitled")}>
          <span className="tree-icon" aria-hidden="true">{node.emoji || <FileText size={14} />}</span>
          <span className="ellipsis">{node.title || tr("Untitled")}</span>
          {node.status === 'draft' && <span className="tree-badge">{tr("Draft")}</span>}
          {node.restricted && <Lock size={12} className="muted" aria-label={tr("Restricted")} />}
        </Link>
        {node.status !== 'draft' && space.canEdit !== false && (
          <span className="tree-actions">
            <button type="button" className="icon-btn" aria-label={tr("Create a page under {0}", [node.title])} title={tr("Create child page")} onClick={() => onCreate(node.id)}><Plus size={14} /></button>
            <Dropdown align="right" trigger={({ toggle }) => <button type="button" className="icon-btn" aria-label={tr("More for {0}", [node.title])} onClick={toggle}><MoreHorizontal size={14} /></button>}>
              <button data-close className="menu-item" onClick={() => nav(editPath(space.key, node.id))}>{tr("Edit")}</button>
              <button data-close className="menu-item" onClick={() => onCreate(node.id)}>{tr("Create child page")}</button>
              <button data-close className="menu-item" onClick={() => nav(`/wiki/spaces/${space.key}/history/${node.id}`)}>{tr("Page history")}</button>
            </Dropdown>
          </span>
        )}
      </div>
      {hasKids && isOpen && (
        <ul role="group">
          {node.children.map((c) => (
            <TreeItem key={c.id} node={c} depth={depth + 1} current={current} expanded={expanded} onMove={onMove} onCreate={onCreate} dragging={dragging} setDragging={setDragging} />
          ))}
        </ul>
      )}
    </li>
  );
}

function PageTree({ rows, current }) {
  const { space, reloadTree } = useSpace();
  const { toast } = useApp();
  const [dragging, setDragging] = useState(null);
  const [creating, setCreating] = useState(null);
  const expanded = useExpanded(space.key);
  const tree = useMemo(() => buildTree(rows.filter((r) => String(r.id) !== String(space.homePageId)).map((r) => ({ ...r, parentId: String(r.parentId) === String(space.homePageId) ? null : r.parentId }))), [rows, space.homePageId]);
  // open the way to the current page
  useEffect(() => {
    if (!current) return;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const up = [];
    let p = byId.get(current)?.parentId;
    while (p && byId.has(p)) { up.push(p); p = byId.get(p).parentId; }
    if (up.length) expanded.add(up);
  }, [current, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const onMove = async (id, target, zone) => {
    const home = String(space.homePageId);
    const targetParent = target.parentId ?? home;
    const body = zone === 'inside' ? { parentId: target.id } : { parentId: targetParent, [zone === 'before' ? 'beforeId' : 'afterId']: target.id };
    try {
      await docsApi.movePage(id, body);
      if (zone === 'inside') expanded.add([target.id]);
      reloadTree();
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <>
      {tree.length ? (
        <ul className="page-tree" role="tree" aria-label={tr("Pages")}>
          {tree.map((n) => <TreeItem key={n.id} node={n} depth={0} current={current} expanded={expanded} onMove={onMove} onCreate={setCreating} dragging={dragging} setDragging={setDragging} />)}
        </ul>
      ) : <div className="muted small" style={{ padding: '4px 12px' }}>{tr("No pages yet.")}</div>}
      {dragging && (
        <div className="tree-drop-root" onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); docsApi.movePage(dragging, { parentId: space.homePageId }).then(reloadTree, (er) => toast(er.message, 'error')); }}>
          {tr("Drop here to move to the top level")}
        </div>
      )}
      {creating && <CreatePageDialog space={space} parentId={creating} onClose={() => setCreating(null)} />}
    </>
  );
}

/** A space: its sidebar (shortcuts and the page tree) and the page that's open. */
export function SpaceShell({ children }) {
  const { spaceKey } = useParams();
  const loc = useLocation();
  const [space, setSpace] = useState(null);
  const [tree, setTree] = useState([]);
  const [error, setError] = useState(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('trackr.docs.sidebar') === 'closed');
  const [creating, setCreating] = useState(false);
  const reloadSpace = useCallback(() => docsApi.space(spaceKey).then(setSpace).catch(setError), [spaceKey]);
  const reloadTree = useCallback(() => docsApi.tree(spaceKey).then(setTree).catch(() => {}), [spaceKey]);
  useEffect(() => { setSpace(null); setError(null); reloadSpace(); reloadTree(); }, [reloadSpace, reloadTree]);
  const current = /\/pages\/(?:edit-v2\/)?(\d+)/.exec(loc.pathname)?.[1] ?? /\/history\/(\d+)/.exec(loc.pathname)?.[1] ?? (loc.pathname.endsWith('/overview') ? space?.homePageId : null);
  const editing = loc.pathname.includes('/edit-v2/');
  const toggle = () => { setCollapsed((c) => { localStorage.setItem('trackr.docs.sidebar', c ? 'open' : 'closed'); return !c; }); };
  // on a phone the tree closes when a page is picked
  useEffect(() => { if (window.innerWidth < 900) setCollapsed(true); }, [loc.pathname]);
  const ctx = useMemo(() => ({ space, tree, reloadTree, reloadSpace, setSpace }), [space, tree, reloadTree, reloadSpace]);
  if (error) return <div className="page"><ErrorBanner error={error} /><Link to="/wiki">{tr("Back to Docs")}</Link></div>;
  if (!space) return <div className="page"><Spinner /></div>;
  const hidden = collapsed || editing;
  return (
    <SpaceCtx.Provider value={ctx}>
      <div className={`docs-space${hidden ? ' sidebar-hidden' : ''}`}>
        {!editing && (
          <aside className="docs-sidebar" aria-label={tr("{0} space", [space.name])} hidden={collapsed}>
            <div className="docs-sidebar-head">
              <SpaceIcon space={space} size={32} />
              <div className="grow ellipsis">
                <div className="sidebar-project-name ellipsis">{space.name}</div>
                <div className="muted small">{space.project ? <>{tr("Space ·")} <Link to={`/projects/${space.project.key}`}>{space.project.key}</Link></> : tr("Space")} <SpaceAccessBadge access={space.access} /></div>
                {space.canEdit === false && <div className="muted small" title={tr("You can read and comment here. A space admin can make you an editor.")}>{tr("Read and comment")}</div>}
              </div>
              <button type="button" className="icon-btn" onClick={toggle} aria-label={tr("Hide sidebar")} title={tr("Hide sidebar")}><PanelLeftClose size={17} /></button>
            </div>
            <NavLink to={spacePath(space.key)} className="side-link"><span className="side-icon"><House size={16} /></span>{tr("Overview")}</NavLink>
            <NavLink to={`/wiki/spaces/${space.key}/blog`} className="side-link"><span className="side-icon"><PenLine size={16} /></span>{tr("Blog")}{space.blogCount ? <span className="count">{space.blogCount}</span> : null}</NavLink>
            <NavLink to={`/wiki/spaces/${space.key}/analytics`} className="side-link"><span className="side-icon"><BarChart3 size={16} /></span>{tr("Analytics")}</NavLink>
            <NavLink to={`/wiki/search?space=${space.key}`} className="side-link"><span className="side-icon"><Search size={16} /></span>{tr("Search this space")}</NavLink>
            {space.canEdit !== false && <NavLink to={`/wiki/spaces/${space.key}/trash`} className="side-link"><span className="side-icon"><Trash2 size={16} /></span>{tr("Trash")}</NavLink>}
            {space.canAdmin && <NavLink to={`/wiki/spaces/${space.key}/settings`} className="side-link"><span className="side-icon"><Settings size={16} /></span>{tr("Space settings")}</NavLink>}
            <button type="button" className="side-link" onClick={() => docsApi.watchSpace(space.key, !space.watching).then(() => reloadSpace())}>
              <span className="side-icon">{space.watching ? <EyeOff size={16} /> : <Eye size={16} />}</span>{space.watching ? tr("Stop watching space") : tr("Watch space")}
            </button>
            <div className="sidebar-heading tree-heading">
              <span>{tr("Pages")}</span>
              {space.canEdit !== false && <button type="button" className="icon-btn" aria-label={tr("Create a page")} title={tr("Create a page")} onClick={() => setCreating(true)}><Plus size={15} /></button>}
            </div>
            <PageTree rows={tree} current={current} />
          </aside>
        )}
        <div className="docs-main">
          {hidden && !editing && (
            <button type="button" className="icon-btn docs-sidebar-open" onClick={toggle} aria-label={tr("Show sidebar")} title={tr("Show sidebar")}><PanelLeftOpen size={18} /></button>
          )}
          {children}
        </div>
      </div>
      {creating && <CreatePageDialog space={space} parentId={space.homePageId} onClose={() => setCreating(false)} />}
    </SpaceCtx.Provider>
  );
}
