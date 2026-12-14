import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Archive, BookOpen, FileText, Plus, RotateCcw, Search, Trash2 } from 'lucide-react';
import { docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Spinner, formatDate, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { DocContent, useDocEditor } from './DocEditor.jsx';
import { CreatePageDialog, CreateSpaceDialog, TemplateIcon } from './dialogs.jsx';
import { SpaceIcon, useSpace } from './Space.jsx';
import SpaceAccess, { SpaceAccessBadge } from './SpaceAccess.jsx';
import { diffText, editPath, htmlText, pagePath, spacePath } from './lib.js';

function PageRow({ p, showSpace = true, extra }) {
  const to = p.unpublished ? editPath(p.spaceKey, p.id) : p.draftUpdated ? editPath(p.spaceKey, p.id) : pagePath(p.spaceKey, p.id, p.title);
  return (
    <li className="doc-row">
      <span className="tree-icon" aria-hidden="true">{p.emoji || <FileText size={16} />}</span>
      <div className="grow">
        <Link to={to} className="doc-row-title">{p.title || 'Untitled'}</Link>
        <div className="muted small">{showSpace && <>{p.spaceName} · </>}{extra ?? <>Updated {timeAgo(p.updated)} by {p.updatedBy?.displayName}</>}</div>
      </div>
    </li>
  );
}

export function DocsHome() {
  const { user } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('recent');
  const [creating, setCreating] = useState(null);
  const [q, setQ] = useState('');
  const nav = useNavigate();
  useEffect(() => { docsApi.overview().then((d) => { setData(d); if (!d.recent.length) setTab('updated'); }).catch(setError); }, []);
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!data) return <div className="page"><Spinner /></div>;
  const lists = {
    recent: { label: 'Recently viewed', items: data.recent, empty: 'Pages you open show here.' },
    updated: { label: 'Recently updated', items: data.updated, empty: 'No pages yet.' },
    starred: { label: 'Starred', items: data.starred, empty: 'Star a page to keep it here.' },
    drafts: { label: 'Drafts', items: data.drafts, empty: 'Pages you haven\'t published, and unpublished changes, show here.' },
  };
  const current = lists[tab];
  return (
    <div className="page docs-home">
      <div className="page-head">
        <h1>Docs</h1>
        <div className="btn-row" style={{ marginTop: 0 }}>
          <form role="search" className="docs-search-box" onSubmit={(e) => { e.preventDefault(); nav(`/wiki/search?q=${encodeURIComponent(q)}`); }}>
            <Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages" aria-label="Search pages" />
          </form>
          {data.spaces.some((s) => s.canEdit) && <button className="btn" onClick={() => setCreating('page')}><Plus size={15} /> Page</button>}
          {!user.guest && <button className="btn btn-primary" onClick={() => setCreating('space')}><Plus size={15} /> Create space</button>}
        </div>
      </div>
      {!data.spaces.length ? (
        <div className="empty-state">
          <BookOpen size={36} />
          <h2>Write it down where the work happens</h2>
          <p className="muted">Spaces hold pages: specs, meeting notes, decisions, how-tos. Pages show live Trackr issues, and issues show the pages about them.</p>
          {user.guest ? <p className="muted">No spaces have been shared with you yet.</p> : <button className="btn btn-primary" onClick={() => setCreating('space')}>Create your first space</button>}
        </div>
      ) : (
        <div className="docs-home-grid">
          <section aria-label="Pages">
            <div className="tabs" role="tablist">
              {Object.entries(lists).map(([k, l]) => (
                <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
                  {l.label}{k !== 'recent' && k !== 'updated' && l.items.length ? <span className="count">{l.items.length}</span> : null}
                </button>
              ))}
            </div>
            {current.items.length ? (
              <ul className="doc-rows">
                {current.items.map((p) => (
                  <PageRow key={`${tab}${p.id}`} p={p} extra={tab === 'drafts' ? (p.unpublished ? <>Not published · edited {timeAgo(p.updated)}</> : <>Unpublished changes · {timeAgo(p.draftUpdated)}</>) : undefined} />
                ))}
              </ul>
            ) : <div className="empty">{current.empty}</div>}
          </section>
          <section aria-labelledby="spaces-h">
            <h2 id="spaces-h" className="section-title">Spaces</h2>
            <div className="space-cards">
              {data.spaces.map((s) => (
                <Link key={s.key} to={spacePath(s.key)} className="space-card">
                  <SpaceIcon space={s} size={36} />
                  <div className="grow">
                    <strong className="ellipsis block">{s.name} <SpaceAccessBadge access={s.access} /></strong>
                    <span className="muted small">{s.key} · {s.pageCount} page{s.pageCount === 1 ? '' : 's'}{s.project ? ` · ${s.project.key}` : ''}</span>
                  </div>
                </Link>
              ))}
            </div>
            <Link className="small" to="/wiki/spaces">All spaces, including archived</Link>
          </section>
        </div>
      )}
      {creating === 'space' && <CreateSpaceDialog onClose={() => setCreating(null)} />}
      {creating === 'page' && <PickSpaceThenCreate spaces={data.spaces.filter((s) => s.canEdit)} onClose={() => setCreating(null)} />}
    </div>
  );
}

function PickSpaceThenCreate({ spaces, onClose }) {
  const [key, setKey] = useState(spaces[0]?.key);
  const [go, setGo] = useState(false);
  const space = spaces.find((s) => s.key === key);
  if (go && space) return <CreatePageDialog space={space} parentId={space.homePageId} onClose={onClose} />;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 420 }} role="dialog" aria-label="Choose a space">
        <div className="modal-header"><h2>Which space?</h2></div>
        <div className="modal-body"><Select value={key} onChange={(e) => setKey(e.target.value)} aria-label="Space">{spaces.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</Select></div>
        <div className="modal-footer"><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => setGo(true)}>Next</button></div>
      </div>
    </div>
  );
}

export function AllSpaces() {
  const { user } = useApp();
  const [spaces, setSpaces] = useState(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => { docsApi.spaces(true).then(setSpaces).catch(() => setSpaces([])); }, []);
  if (!spaces) return <div className="page"><Spinner /></div>;
  return (
    <div className="page">
      <div className="page-head"><h1>Spaces</h1>{!user.guest && <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={15} /> Create space</button>}</div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Space</th><th>Key</th><th>Project</th><th>Pages</th><th>Updated</th></tr></thead>
          <tbody>
            {spaces.map((s) => (
              <tr key={s.key}>
                <td><Link to={spacePath(s.key)} className="row-link"><SpaceIcon space={s} size={22} /> {s.name}</Link> <SpaceAccessBadge access={s.access} /> {s.archived && <span className="label-chip">archived</span>}</td>
                <td>{s.key}</td><td>{s.project ? <Link to={`/projects/${s.project.key}`}>{s.project.key}</Link> : '—'}</td>
                <td>{s.pageCount}</td><td className="muted">{timeAgo(s.updated)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {creating && <CreateSpaceDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

const Snippet = ({ text }) => (
  <span className="muted small">{String(text ?? '').split(/(\u0002[^\u0003]*\u0003)/).map((s, i) => (s.startsWith('\u0002') ? <mark key={i}>{s.slice(1, -1)}</mark> : <Fragment key={i}>{s}</Fragment>))}</span>
);

export function DocsSearch() {
  const [params, setParams] = useSearchParams();
  const { users } = useApp();
  const [spaces, setSpaces] = useState([]);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  const f = { q: params.get('q') ?? '', space: params.get('space') ?? '', label: params.get('label') ?? '', author: params.get('author') ?? '', order: params.get('order') ?? '' };
  const set = (k, v) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  useEffect(() => { docsApi.spaces().then(setSpaces).catch(() => {}); }, []);
  useEffect(() => {
    setRes(null);
    docsApi.search({ ...f, limit: 50 }).then(setRes).catch(setError);
  }, [params.toString()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page">
      <h1>Search Docs</h1>
      <form role="search" className="docs-search-big" onSubmit={(e) => { e.preventDefault(); set('q', q.trim()); }}>
        <Search size={18} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles and text" aria-label="Search" />
        <button className="btn btn-primary">Search</button>
      </form>
      <div className="filters-row">
        <Select value={f.space} onChange={(e) => set('space', e.target.value)} aria-label="Space">
          <option value="">All spaces</option>
          {spaces.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </Select>
        <Select value={f.author} onChange={(e) => set('author', e.target.value)} aria-label="Contributor" searchable>
          <option value="">Anyone</option>
          {users.map((u) => <option key={u.accountId} value={u.accountId} icon={<Avatar user={u} size={20} />}>{u.displayName}</option>)}
        </Select>
        <Select value={f.order} onChange={(e) => set('order', e.target.value)} aria-label="Order">
          <option value="">Best match</option>
          <option value="updated">Recently updated</option>
          <option value="title">Title</option>
        </Select>
        {f.label && <span className="label-chip">label: {f.label} <button type="button" className="chip-x" aria-label="Remove label filter" onClick={() => set('label', '')}>×</button></span>}
      </div>
      <ErrorBanner error={error} />
      {!res ? <Spinner /> : (
        <>
          <p className="muted small">{res.total} page{res.total === 1 ? '' : 's'}</p>
          <ul className="doc-rows search-results">
            {res.results.map((p) => (
              <li key={p.id} className="doc-row">
                <span className="tree-icon" aria-hidden="true">{p.emoji || <FileText size={16} />}</span>
                <div className="grow">
                  <Link to={pagePath(p.spaceKey, p.id, p.title)} className="doc-row-title">{p.title}</Link>
                  <div className="muted small">{p.spaceName}{p.ancestors.length > 1 ? ` / ${p.ancestors.slice(1).map((a) => a.title).join(' / ')}` : ''} · {timeAgo(p.updated)}{p.labels.length ? ` · ${p.labels.join(', ')}` : ''}</div>
                  <Snippet text={p.excerpt} />
                </div>
              </li>
            ))}
          </ul>
          {!res.results.length && <div className="empty">No pages match. Try fewer words.</div>}
        </>
      )}
    </div>
  );
}

function VersionPreview({ body, pageId, spaceKey }) {
  const { editor, popups } = useDocEditor({ content: body, editable: false, context: { pageId, spaceKey } });
  return <><DocContent editor={editor} />{popups}</>;
}

export function PageHistory() {
  const { pageId } = useParams();
  const { space } = useSpace();
  const { toast } = useApp();
  const nav = useNavigate();
  const [page, setPage] = useState(null);
  const [versions, setVersions] = useState(null);
  const [pair, setPair] = useState([null, null]); // [older, newer]
  const [bodies, setBodies] = useState({});
  const [view, setView] = useState('diff');
  const [error, setError] = useState(null);
  useEffect(() => {
    Promise.all([docsApi.page(pageId, false), docsApi.versions(pageId)]).then(([p, v]) => {
      setPage(p); setVersions(v);
      setPair([v[1]?.number ?? v[0]?.number, v[0]?.number]);
    }).catch(setError);
  }, [pageId]);
  useEffect(() => {
    for (const n of pair) {
      if (n != null && !bodies[n]) docsApi.version(pageId, n).then((v) => setBodies((b) => ({ ...b, [n]: v }))).catch(() => {});
    }
  }, [pair, pageId]); // eslint-disable-line react-hooks/exhaustive-deps
  const diff = useMemo(() => {
    const [a, b] = pair.map((n) => bodies[n]);
    if (!a || !b) return null;
    return diffText(`${a.title}\n\n${htmlText(a.body)}`, `${b.title}\n\n${htmlText(b.body)}`);
  }, [pair, bodies]);
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!versions || !page) return <div className="page"><Spinner /></div>;
  const restore = async (n) => {
    if (!window.confirm(`Make version ${n} the current version? The current one stays in the history.`)) return;
    try { await docsApi.restoreVersion(pageId, n); toast(`Restored version ${n}.`, 'success'); nav(pagePath(space.key, pageId, page.title)); } catch (e) { toast(e.message, 'error'); }
  };
  const newer = bodies[pair[1]];
  return (
    <div className="page doc-history">
      <div className="page-head">
        <div>
          <div className="muted small"><Link to={pagePath(space.key, pageId, page.title)}>{page.title}</Link></div>
          <h1>Page history</h1>
        </div>
        <div className="tabs" role="tablist" style={{ margin: 0 }}>
          <button role="tab" aria-selected={view === 'diff'} className={view === 'diff' ? 'active' : ''} onClick={() => setView('diff')}>Compare</button>
          <button role="tab" aria-selected={view === 'page'} className={view === 'page' ? 'active' : ''} onClick={() => setView('page')}>View version</button>
        </div>
      </div>
      <div className="history-grid">
        <div className="table-wrap">
          <table className="table versions-table">
            <thead><tr><th>Version</th><th>By</th><th>Note</th><th aria-label="Compare" /></tr></thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.number} className={pair.includes(v.number) ? 'picked' : ''}>
                  <td className="nowrap"><strong>v{v.number}</strong>{v.current && <span className="label-chip">current</span>}<div className="muted small">{formatDate(v.when)} {new Date(v.when).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div></td>
                  <td className="nowrap"><Avatar user={v.by} size={20} /> {v.by?.displayName}</td>
                  <td>{v.message}{v.minorEdit && <span className="muted small"> (minor)</span>}</td>
                  <td className="nowrap">
                    <button type="button" className="btn btn-subtle" aria-pressed={pair[0] === v.number} onClick={() => setPair(([, b]) => (v.number < b ? [v.number, b] : [b, v.number]))}>From</button>
                    <button type="button" className="btn btn-subtle" aria-pressed={pair[1] === v.number} onClick={() => setPair(([a]) => (v.number > a ? [a, v.number] : [v.number, a]))}>To</button>
                    {!v.current && page.canEdit && <button type="button" className="btn btn-subtle" onClick={() => restore(v.number)}><RotateCcw size={14} /> Restore</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="history-view">
          {view === 'diff' ? (
            <>
              <div className="muted small" style={{ marginBottom: 8 }}>Changes from v{pair[0]} to v{pair[1]} · <span className="diff-add">added</span> <span className="diff-del">removed</span></div>
              {!diff ? <Spinner /> : (
                <pre className="diff-view">
                  {diff.map((d, i) => (d.op === '=' ? <span key={i}>{d.text}</span> : d.op === '+' ? <ins key={i} className="diff-add">{d.text}</ins> : <del key={i} className="diff-del">{d.text}</del>))}
                </pre>
              )}
            </>
          ) : newer ? (
            <article className="doc-article">
              <div className="muted small">Version {newer.number} · {newer.by?.displayName} · {timeAgo(newer.when)}</div>
              <h1 className="doc-title">{newer.title}</h1>
              <VersionPreview key={newer.number} body={newer.body} pageId={pageId} spaceKey={space.key} />
            </article>
          ) : <Spinner />}
        </div>
      </div>
    </div>
  );
}

export function SpaceTrash() {
  const { space, reloadTree } = useSpace();
  const { toast } = useApp();
  const [items, setItems] = useState(null);
  const load = () => docsApi.trash(space.key).then(setItems).catch(() => setItems([]));
  useEffect(() => { load(); }, [space.key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items) return <div className="page"><Spinner /></div>;
  return (
    <div className="page">
      <h1><Trash2 size={22} /> Trash</h1>
      <p className="muted">Pages moved to the trash, with their children. Restore one to put it back where it was.</p>
      {items.length ? (
        <ul className="doc-rows">
          {items.map((p) => (
            <li key={p.id} className="doc-row">
              <span className="tree-icon">{p.emoji || <FileText size={16} />}</span>
              <div className="grow"><strong>{p.title}</strong><div className="muted small">Deleted {timeAgo(p.trashed)} · last edited by {p.updatedBy?.displayName}</div></div>
              <button className="btn" onClick={async () => { try { await docsApi.restorePage(p.id); toast('Restored.', 'success'); load(); reloadTree(); } catch (e) { toast(e.message, 'error'); } }}><RotateCcw size={14} /> Restore</button>
              <button className="btn btn-subtle" onClick={async () => {
                if (!window.confirm(`Delete "${p.title}" for good? Its history and files go too.`)) return;
                try { await docsApi.purgePage(p.id); load(); } catch (e) { toast(e.message, 'error'); }
              }}>Delete for good</button>
            </li>
          ))}
        </ul>
      ) : <div className="empty">The trash is empty.</div>}
    </div>
  );
}

export function SpaceSettings() {
  const { space, setSpace, tree, reloadSpace } = useSpace();
  const { projects, toast } = useApp();
  const nav = useNavigate();
  const [f, setF] = useState({ name: space.name, description: space.description ?? '', icon: space.icon ?? '', color: space.color ?? '', projectKey: space.project?.key ?? '', homePageId: space.homePageId ?? '' });
  const [error, setError] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [confirm, setConfirm] = useState('');
  const loadTemplates = () => docsApi.templates(space.key).then((t) => setTemplates(t.filter((x) => !x.builtin)));
  useEffect(() => { loadTemplates(); }, [space.key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!space.canAdmin) return <div className="page"><div className="banner">Only the space's admins can change its settings.</div></div>;
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = async (e) => {
    e?.preventDefault();
    try {
      const s = await docsApi.updateSpace(space.key, { ...f, color: f.color || undefined, projectKey: f.projectKey || null, homePageId: f.homePageId || null });
      setSpace(s); setError(null); toast('Space settings saved.', 'success');
    } catch (err) { setError(err); }
  };
  return (
    <div className="page narrow">
      <h1>Space settings</h1>
      <form className="form card-flat" onSubmit={save}>
        <ErrorBanner error={error} />
        <label>Name<input value={f.name} onChange={set('name')} required /></label>
        <label>Description<textarea rows={3} value={f.description} onChange={set('description')} /></label>
        <div className="form-row-2">
          <label>Icon (emoji)<input value={f.icon} onChange={set('icon')} maxLength={4} placeholder="📘" /></label>
          <label>Colour<input type="color" value={f.color || '#ecebfd'} onChange={set('color')} aria-label="Colour" /></label>
        </div>
        <label>Linked project
          <Select value={f.projectKey} onChange={set('projectKey')} aria-label="Linked project">
            <option value="">None</option>
            {projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
          </Select>
        </label>
        <label>Home page
          <Select value={String(f.homePageId)} onChange={set('homePageId')} searchable aria-label="Home page">
            {tree.filter((p) => p.status === 'current').map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </Select>
        </label>
        <div className="btn-row"><button className="btn btn-primary">Save</button></div>
      </form>

      <h2 className="section-title" id="access">Access</h2>
      <div className="card-flat"><SpaceAccess space={space} onChange={reloadSpace} /></div>

      <h2 className="section-title">Templates saved in this space</h2>
      {templates.length ? (
        <ul className="doc-rows">
          {templates.map((t) => (
            <li key={t.id} className="doc-row"><span className="tree-icon"><TemplateIcon name={t.icon} size={16} /></span>
              <div className="grow"><strong>{t.name}</strong><div className="muted small">{t.description} {t.createdBy && `· by ${t.createdBy.displayName}`}</div></div>
              <button className="btn btn-subtle" onClick={async () => { await docsApi.deleteTemplate(t.id); loadTemplates(); }}>Delete</button>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">Use “Save as template” in a page's ••• menu to add one.</p>}

      <h2 className="section-title">Archive or delete</h2>
      <div className="card-flat">
        <p>{space.archived ? 'This space is archived: it\'s hidden from the Docs home page but still works.' : 'Archiving hides the space from the Docs home page. Pages keep working and searching.'}</p>
        <button className="btn" onClick={async () => { await docsApi.updateSpace(space.key, { archived: !space.archived }); reloadSpace(); }}><Archive size={15} /> {space.archived ? 'Restore from archive' : 'Archive space'}</button>
        <hr />
        <p>Deleting removes every page, version, comment and file in the space. Type <strong>{space.key}</strong> to confirm.</p>
        <div className="btn-row">
          <input value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Space key to confirm" style={{ width: 160 }} />
          <button className="btn btn-danger" disabled={confirm !== space.key} onClick={async () => { await docsApi.deleteSpace(space.key); toast('Space deleted.'); nav('/wiki'); }}>Delete space</button>
        </div>
      </div>
    </div>
  );
}

/** /wiki/pages/:id (links from issues and old bookmarks) → the page in its space. */
export function PageRedirect() {
  const { pageId } = useParams();
  const [to, setTo] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { docsApi.page(pageId, false).then((p) => setTo(p.status === 'draft' ? editPath(p.spaceKey, p.id) : pagePath(p.spaceKey, p.id, p.title))).catch(setError); }, [pageId]);
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  return to ? <Navigate to={to} replace /> : <div className="page"><Spinner /></div>;
}

