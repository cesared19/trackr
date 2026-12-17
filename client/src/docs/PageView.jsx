import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  Copy, Download, Eye, EyeOff, FileText, Heart, History, Lock, MessageSquare, MoreHorizontal, Paperclip, Pencil, Printer,
  Star, Tag, Ticket, Trash2, Upload, X, Link2, FolderInput, LayoutTemplate, CircleCheck, RotateCcw,
} from 'lucide-react';
import { api, docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, Dropdown, ErrorBanner, Spinner, timeAgo, formatDate } from '../components/ui.jsx';
import { IssueSearch } from '../components/IssueFields.jsx';
import { human, ext } from '../components/Attachments.jsx';
import { DocContent, useDocEditor } from './DocEditor.jsx';
import { showInlineComments } from './nodes.jsx';
import { MoveCopyDialog, RestrictionsDialog, SaveTemplateDialog } from './dialogs.jsx';
import { useSpace } from './Space.jsx';
import { PageAnalyticsDialog } from './Analytics.jsx';
import { BarChart3 } from 'lucide-react';
import { starredChanged } from '../components/StarButton.jsx';
import {
  downloadText, editPath, exportHtml, fileSafe, findQuote, forgetBlobs, htmlToMarkdown, pagePath, spacePath,
} from './lib.js';
import { tr, locale } from '../i18n.js';

async function downloadFile(url, filename) {
  const blob = await api.attachmentBlob(url);
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Comment text with @email mentions shown as names. */
function CommentText({ text }) {
  const { users } = useApp();
  const parts = String(text).split(/(@[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g);
  return (
    <div className="comment-text">
      {parts.map((p, i) => {
        const u = p.startsWith('@') && users.find((x) => x.emailAddress === p.slice(1));
        return u ? <span key={i} className="mention">@{u.displayName}</span> : <span key={i}>{p}</span>;
      })}
    </div>
  );
}

function Composer({ onSubmit, placeholder = 'Add a comment… (@email to mention)', initial = '', onCancel, autoFocus, submitLabel = 'Save' }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(!!initial || autoFocus);
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { await onSubmit(text.trim()); setText(''); setOpen(!!onCancel); } finally { setBusy(false); }
  };
  return (
    <div className="composer">
      <textarea rows={open ? 3 : 1} value={text} placeholder={placeholder} aria-label={tr("Comment")} autoFocus={autoFocus}
        onFocus={() => setOpen(true)} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } if (e.key === 'Escape' && onCancel) { e.stopPropagation(); onCancel(); } }} />
      {open && (
        <div className="btn-row">
          <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={send}>{submitLabel}</button>
          <button type="button" className="btn btn-subtle" onClick={() => { setText(''); setOpen(false); onCancel?.(); }}>{tr("Cancel")}</button>
        </div>
      )}
    </div>
  );
}

function CommentItem({ c, replies = [], onReply, reload, page }) {
  const { user, toast } = useApp();
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const mine = c.author?.accountId === user.accountId;
  return (
    <div className="doc-comment" id={`comment-${c.id}`}>
      <Avatar user={c.author} size={30} />
      <div className="grow">
        <div className="comment-head"><strong>{c.author?.displayName ?? tr("Someone")}</strong> <span className="muted small" title={new Date(c.created).toLocaleString(locale())}>{timeAgo(c.created)}{c.updated !== c.created ? tr(" · edited") : ''}</span></div>
        {editing
          ? <Composer initial={c.body} autoFocus onCancel={() => setEditing(false)} onSubmit={async (t) => { await docsApi.editComment(c.id, t); setEditing(false); reload(); }} />
          : <CommentText text={c.body} />}
        {!editing && (
          <div className="comment-actions">
            {onReply && <button type="button" className="link-btn" onClick={() => setReplying(true)}>{tr("Reply")}</button>}
            {mine && <button type="button" className="link-btn" onClick={() => setEditing(true)}>{tr("Edit")}</button>}
            {(mine || user.role === 'admin') && <button type="button" className="link-btn" onClick={async () => {
              if (!window.confirm(tr("Delete this comment?"))) return;
              try { await docsApi.deleteComment(c.id); reload(); } catch (e) { toast(e.message, 'error'); }
            }}>{tr("Delete")}</button>}
            <button type="button" className="link-btn" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}${pagePath(page.spaceKey, page.id, page.title)}#comment-${c.id}`).then(() => toast(tr("Link copied.")))}>{tr("Copy link")}</button>
          </div>
        )}
        {replies.map((r) => <CommentItem key={r.id} c={r} reload={reload} page={page} />)}
        {replying && <Composer autoFocus placeholder={tr("Reply…")} submitLabel="Reply" onCancel={() => setReplying(false)} onSubmit={async (t) => { await onReply(t); setReplying(false); }} />}
      </div>
    </div>
  );
}

function InlineThread({ thread, replies, page, reload, onClose, style }) {
  const { toast } = useApp();
  return (
    <div className="inline-thread" style={style} role="dialog" aria-label={tr("Comments on this text")}>
      <div className="inline-thread-head">
        <span className="muted small ellipsis">“{thread.inline.quote}”</span>
        {!thread.inline.resolved
          ? <button type="button" className="btn btn-subtle" onClick={async () => { await docsApi.resolveComment(thread.id, true); toast(tr("Resolved.")); reload(); onClose(); }}><CircleCheck size={15} /> {tr("Resolve")}</button>
          : <button type="button" className="btn btn-subtle" onClick={async () => { await docsApi.resolveComment(thread.id, false); reload(); }}><RotateCcw size={15} /> {tr("Reopen")}</button>}
        <button type="button" className="icon-btn" aria-label={tr("Close")} onClick={onClose}><X size={15} /></button>
      </div>
      <CommentItem c={thread} replies={replies} reload={reload} page={page} onReply={async (t) => { await docsApi.addComment(page.id, { body: t, parentId: thread.id }); reload(); }} />
    </div>
  );
}

function LabelsRow({ page, onChange }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const save = async (labels) => onChange(await docsApi.setLabels(page.id, labels));
  return (
    <div className="doc-labels" aria-label={tr("Labels")}>
      <Tag size={14} className="muted" aria-hidden="true" />
      {page.labels.map((l) => (
        <span key={l} className="label-chip">
          <Link to={`/wiki/search?label=${encodeURIComponent(l)}`}>{l}</Link>
          {page.canEdit && <button type="button" className="chip-x" aria-label={tr("Remove label {0}", [l])} onClick={() => save(page.labels.filter((x) => x !== l))}><X size={11} /></button>}
        </span>
      ))}
      {page.canEdit && (adding ? (
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) save([...page.labels, text.trim()]); setText(''); }} className="inline-form">
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim()) save([...page.labels, text.trim()]); setText(''); setAdding(false); }}
            placeholder={tr("Add a label")} aria-label={tr("New label")} onKeyDown={(e) => e.key === 'Escape' && setAdding(false)} />
        </form>
      ) : <button type="button" className="link-btn" onClick={() => setAdding(true)}>{page.labels.length ? tr("Edit") : tr("Add labels")}</button>)}
    </div>
  );
}

function FilesSection({ page, files, reload }) {
  const { toast } = useApp();
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const upload = async (list) => {
    if (!list?.length) return;
    try { await docsApi.upload(page.id, list); forgetBlobs(`/rest/docs/1.0/pages/${page.id}/`); reload(); toast((list.length === 1 ? tr('File uploaded.') : tr('Files uploaded.')), 'success'); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <section className={`doc-section${over ? ' drag-over' : ''}`} aria-labelledby="files-h"
      onDragOver={(e) => { if (page.canEdit && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); upload([...e.dataTransfer.files]); }}>
      <div className="doc-section-head">
        <h2 id="files-h"><Paperclip size={16} /> {tr("Files")} <span className="count">{files.length}</span></h2>
        {page.canEdit && <button type="button" className="btn btn-subtle" onClick={() => input.current.click()}><Upload size={15} /> {tr("Upload")}</button>}
        <input ref={input} type="file" multiple hidden onChange={(e) => { const l = [...e.target.files]; e.target.value = ''; upload(l); }} />
      </div>
      {files.length ? (
        <ul className="doc-files">
          {files.map((a) => (
            <li key={a.id} id={`attachment-${a.filename}`}>
              <span className="file-badge">{ext(a.filename)}</span>
              <span className="grow ellipsis"><button type="button" className="link-btn" onClick={() => downloadFile(a.download, a.filename)}>{a.filename}</button>
                <span className="muted small block">{human(a.fileSize)} · v{a.version} · {a.author?.displayName} · {timeAgo(a.updated)}</span></span>
              <button type="button" className="icon-btn" aria-label={tr("Download {0}", [a.filename])} onClick={() => downloadFile(a.download, a.filename)}><Download size={15} /></button>
              {page.canEdit && <button type="button" className="icon-btn" aria-label={tr("Delete {0}", [a.filename])} onClick={async () => { if (window.confirm(tr("Delete {0}?", [a.filename]))) { await docsApi.deleteAttachment(a.id); reload(); } }}><Trash2 size={15} /></button>}
            </li>
          ))}
        </ul>
      ) : <div className="muted small">{page.canEdit ? tr("Drop files here or upload them. Images can also be pasted into the page while editing.") : tr("No files.")}</div>}
    </section>
  );
}

const RELATION = { mention: tr("Mentioned"), created: tr("Created from this page"), link: tr("Linked") };
function IssuesSection({ page, issues, reload }) {
  const [adding, setAdding] = useState(false);
  const { toast } = useApp();
  return (
    <section className="doc-section" aria-labelledby="issues-h">
      <div className="doc-section-head">
        <h2 id="issues-h"><Ticket size={16} /> {tr("Trackr issues")} <span className="count">{issues.length}</span></h2>
        {page.canEdit && <button type="button" className="btn btn-subtle" onClick={() => setAdding((a) => !a)}><Link2 size={15} /> {tr("Link an issue")}</button>}
      </div>
      {adding && <div style={{ marginBottom: 8 }}><IssueSearch value={null} onChange={async (i) => { if (!i) return; try { await docsApi.linkIssue(page.id, i.key); setAdding(false); reload(); } catch (e) { toast(e.message, 'error'); } }} /></div>}
      {issues.length ? (
        <ul className="doc-issues">
          {issues.map((i) => (
            <li key={i.key}>
              <Link to={`/browse/${i.key}`}><strong>{i.key}</strong></Link> <span className="grow ellipsis">{i.summary}</span>
              <span className="muted small">{i.relation.map((r) => RELATION[r]).join(', ')}</span>
              {page.canEdit && i.relation.some((r) => r !== 'mention') && <button type="button" className="icon-btn" aria-label={tr("Unlink {0}", [i.key])} onClick={() => docsApi.unlinkIssue(page.id, i.key).then(reload)}><X size={14} /></button>}
            </li>
          ))}
        </ul>
      ) : <div className="muted small">{tr("Issues mentioned on this page, created from it or linked to it show here, and the page shows on each issue.")}</div>}
    </section>
  );
}

/** The menu that appears over selected text: comment on it, or make an issue from it. */
function SelectionMenu({ sel, onComment, onIssue }) {
  if (!sel) return null;
  return (
    <div className="selection-menu" style={{ top: sel.top, left: sel.left }} role="toolbar" aria-label={tr("Selected text")}>
      <button type="button" className="btn btn-subtle" onMouseDown={(e) => e.preventDefault()} onClick={onComment}><MessageSquare size={15} /> {tr("Comment")}</button>
      {onIssue && <button type="button" className="btn btn-subtle" onMouseDown={(e) => e.preventDefault()} onClick={onIssue}><Ticket size={15} /> {tr("Create issue")}</button>}
    </div>
  );
}

function PageBody({ page, comments, activeId, setActive, onSelection, onSaved }) {
  const { toast } = useApp();
  const { editor, popups } = useDocEditor({
    content: page.body, editable: false, context: { pageId: page.id, spaceKey: page.spaceKey },
    onTaskToggle: (node, checked) => {
      if (!page.canEdit) return false;
      // a read-only editor only reports the click: change the item, then save it as a minor edit
      let at = null;
      editor.state.doc.descendants((n, pos) => { if (at === null && n === node) at = pos; return at === null; });
      if (at === null) return false;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, checked }));
      setTimeout(() => docsApi.updatePage(page.id, { body: editor.getHTML(), baseVersion: page.version, minorEdit: true, message: 'Updated an action item' })
        .then(onSaved, (e) => toast(e.status === 409 ? tr("Someone changed the page; reload it to tick items.") : e.message, 'error')), 0);
      return true;
    },
  });
  useEffect(() => { showInlineComments(editor, comments, activeId); }, [editor, comments, activeId]);
  const wrap = useRef(null);
  useEffect(() => {
    // a link to an anchor on the page, e.g. a comment, after the page has loaded
    if (window.location.hash) setTimeout(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'center' }), 300);
  }, []);
  const onMouseUp = () => {
    setTimeout(() => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || !wrap.current?.contains(s.anchorNode) || !wrap.current.contains(s.focusNode)) { onSelection(null); return; }
      const range = s.getRangeAt(0);
      let from, to;
      try { from = editor.view.posAtDOM(range.startContainer, range.startOffset); to = editor.view.posAtDOM(range.endContainer, range.endOffset); } catch { onSelection(null); return; }
      const $from = editor.state.doc.resolve(from);
      if (!$from.parent.isTextblock) { onSelection(null); return; }
      to = Math.min(to, $from.end());
      const quote = editor.state.doc.textBetween(from, to, ' ').trim();
      if (!quote) { onSelection(null); return; }
      // trimmed quote: find where it starts
      const hits = findQuote(editor.state.doc, quote);
      const index = Math.max(0, hits.findIndex((h) => h.from >= from));
      const r = range.getBoundingClientRect();
      const box = wrap.current.getBoundingClientRect();
      onSelection({ quote: quote.slice(0, 1000), index, text: s.toString(), top: r.top - box.top - 44, left: Math.max(0, r.left - box.left + r.width / 2 - 110), bottom: r.bottom - box.top });
    }, 0);
  };
  const onClick = (e) => {
    const mark = e.target.closest('.inline-comment');
    if (mark) {
      const r = mark.getBoundingClientRect();
      const box = wrap.current.getBoundingClientRect();
      setActive({ id: mark.dataset.commentId, top: r.bottom - box.top + 8 });
      return;
    }
    const a = e.target.closest('a[href^="/rest/docs/1.0/"]');
    if (a) { e.preventDefault(); downloadFile(a.getAttribute('href'), decodeURIComponent(a.getAttribute('href').split('/files/')[1]?.split('?')[0] ?? 'file')); }
  };
  return (
    <div ref={wrap} className="doc-body-wrap" onMouseUp={onMouseUp} onClick={onClick}>
      <DocContent editor={editor} />
      {popups}
    </div>
  );
}

export default function PageView({ home }) {
  const params = useParams();
  const { space, reloadTree } = useSpace();
  const { user, toast, openCreate } = useApp();
  const nav = useNavigate();
  const id = home ? space.homePageId : params.pageId;
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const [comments, setComments] = useState([]);
  const [files, setFiles] = useState([]);
  const [issues, setIssues] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [sel, setSel] = useState(null);
  const [composer, setComposer] = useState(null); // new inline comment { quote, index, top }
  const [active, setActive] = useState(null); // open inline thread { id, top }
  const [showResolved, setShowResolved] = useState(false);
  const load = useCallback(() => {
    if (!id) return;
    docsApi.page(id).then((p) => { setPage(p); setError(null); document.title = `${p.title} · ${p.spaceName} · Trackr`; }).catch(setError);
  }, [id]);
  const loadComments = useCallback(() => id && docsApi.comments(id).then(setComments).catch(() => {}), [id]);
  const loadFiles = useCallback(() => id && docsApi.attachments(id).then(setFiles).catch(() => {}), [id]);
  const loadIssues = useCallback(() => id && docsApi.pageIssues(id).then(setIssues).catch(() => {}), [id]);
  useEffect(() => {
    setPage(null); setSel(null); setActive(null); setComposer(null);
    load(); loadComments(); loadFiles(); loadIssues();
    return () => { document.title = 'Trackr'; };
  }, [load, loadComments, loadFiles, loadIssues]);
  const threads = useMemo(() => {
    const top = comments.filter((c) => !c.parentId);
    const replies = (c) => comments.filter((r) => r.parentId === c.id);
    return { page: top.filter((c) => !c.inline).map((c) => ({ c, replies: replies(c) })), inline: top.filter((c) => c.inline).map((c) => ({ c, replies: replies(c) })) };
  }, [comments]);

  if (!id) return <div className="page"><div className="empty-state">{tr("This space has no home page.")} <Link to={`/wiki/spaces/${space.key}/settings`}>{tr("Choose one")}</Link>.</div></div>;
  if (error) return <div className="page"><ErrorBanner error={error} /><Link to={spacePath(space.key)}>{tr("Go to the space overview")}</Link></div>;
  if (!page) return <div className="page"><Spinner /></div>;
  if (page.status === 'draft') return <Navigate to={editPath(space.key, page.id)} replace />;
  if (page.spaceKey !== space.key) return <Navigate to={pagePath(page.spaceKey, page.id, page.title)} replace />;

  const link = `${window.location.origin}${pagePath(page.spaceKey, page.id, page.title)}`;
  const toggle = async (what) => {
    try {
      if (what === 'star') { await docsApi.star(page.id, !page.starred); setPage((p) => ({ ...p, starred: !p.starred })); starredChanged(); }
      if (what === 'watch') { await docsApi.watch(page.id, !page.watching); setPage((p) => ({ ...p, watching: !p.watching })); toast(page.watching ? tr("You'll no longer get emails about this page.") : tr("You'll get an email when this page changes or gets comments.")); }
      if (what === 'like') { const likes = await docsApi.like(page.id, !page.likes.mine); setPage((p) => ({ ...p, likes })); }
    } catch (e) { toast(e.message, 'error'); }
  };
  const bodyHtml = () => document.querySelector('.doc-body-wrap .ProseMirror')?.innerHTML ?? page.body;
  const exportAs = (kind) => {
    const name = fileSafe(page.title);
    if (kind === 'md') downloadText(`${name}.md`, `# ${page.title}\n\n${htmlToMarkdown(page.body)}`, 'text/markdown');
    if (kind === 'html') downloadText(`${name}.html`, exportHtml(page, page.body), 'text/html');
    if (kind === 'word') downloadText(`${name}.doc`, exportHtml(page, bodyHtml()).replace('<html>', '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">'), 'application/msword');
    if (kind === 'pdf') window.print();
  };
  const del = async () => {
    if (!window.confirm(tr("Move \"{0}\"{1} to the trash?", [page.title, page.childCount ? ` and its ${page.childCount} child page${page.childCount === 1 ? '' : 's'}` : '']))) return;
    try { await docsApi.deletePage(page.id); reloadTree(); toast(tr("Moved to the trash."), 'success'); nav(page.parentId ? pagePath(space.key, page.parentId) : spacePath(space.key)); } catch (e) { toast(e.message, 'error'); }
  };
  const activeThread = active && threads.inline.find((t) => t.c.id === active.id);
  const unresolved = threads.inline.filter((t) => !t.c.inline.resolved);
  const resolved = threads.inline.filter((t) => t.c.inline.resolved);
  const restricted = page.restrictions.view.length || page.restrictions.edit.length || page.restrictions.inherited;

  return (
    <div className={`doc-page${page.fullWidth ? ' full-width' : ''}`}>
      <div className="doc-topbar">
        <nav className="breadcrumbs ellipsis" aria-label={tr("Breadcrumbs")}>
          <Link to={spacePath(space.key)}>{space.name}</Link>
          {page.type === 'blogpost' && <span> / <Link to={`/wiki/spaces/${space.key}/blog`}>{tr("Blog")}</Link></span>}
          {page.ancestors.filter((a) => a.id !== space.homePageId).map((a) => <span key={a.id}> / <Link to={pagePath(space.key, a.id, a.title)}>{a.title}</Link></span>)}
        </nav>
        <div className="doc-actions">
          {restricted ? <button type="button" className="icon-btn" title={tr("Restricted")} aria-label={tr("Restrictions")} onClick={() => setDialog('restrict')}><Lock size={17} /></button> : null}
          {page.canEdit && <Link className="btn btn-primary" to={editPath(space.key, page.id)}><Pencil size={15} /> {page.liveEditors?.length ? tr("Join editing") : tr("Edit")}</Link>}
          <button type="button" className={`icon-btn${page.starred ? ' on' : ''}`} aria-pressed={page.starred} aria-label={page.starred ? tr("Unstar") : tr("Star")} title={page.starred ? tr("Starred") : tr("Star")} onClick={() => toggle('star')}><Star size={17} fill={page.starred ? 'currentColor' : 'none'} /></button>
          <button type="button" className="icon-btn" aria-pressed={page.watching} aria-label={page.watching ? tr("Stop watching") : tr("Watch")} title={page.watching ? tr("Watching: you get emails about changes") : tr("Watch")} onClick={() => toggle('watch')}>{page.watching ? <Eye size={17} /> : <EyeOff size={17} />}</button>
          <button type="button" className="icon-btn" aria-label={tr("Copy link")} title={tr("Copy link")} onClick={() => navigator.clipboard?.writeText(link).then(() => toast(tr("Link copied.")))}><Link2 size={17} /></button>
          <Dropdown align="right" trigger={({ toggle: t }) => <button type="button" className="icon-btn" aria-label={tr("More actions")} onClick={t}><MoreHorizontal size={18} /></button>}>
            <Link data-close className="menu-item" to={`/wiki/spaces/${space.key}/history/${page.id}`}><History size={15} /> {tr("Page history")}</Link>
            <button data-close className="menu-item" onClick={() => setDialog('analytics')}><BarChart3 size={15} /> {tr("Analytics")}</button>
            {page.canEdit && <button data-close className="menu-item" onClick={() => setDialog('restrict')}><Lock size={15} /> {tr("Restrictions")}</button>}
            <button data-close className="menu-item" onClick={() => setDialog('copy')}><Copy size={15} /> {tr("Copy")}</button>
            {page.canEdit && !home && page.type !== 'blogpost' && <button data-close className="menu-item" onClick={() => setDialog('move')}><FolderInput size={15} /> {tr("Move")}</button>}
            <button data-close className="menu-item" onClick={() => setDialog('template')}><LayoutTemplate size={15} /> {tr("Save as template")}</button>
            {page.canEdit && <button data-close className="menu-item" onClick={async () => { await docsApi.updatePage(page.id, { fullWidth: !page.fullWidth }); load(); }}><FileText size={15} /> {page.fullWidth ? tr("Fixed width") : tr("Full width")}</button>}
            <div className="menu-sep" />
            <div className="menu-heading">{tr("Export")}</div>
            <button data-close className="menu-item" onClick={() => exportAs('pdf')}><Printer size={15} /> {tr("Print or save as PDF")}</button>
            <button data-close className="menu-item" onClick={() => exportAs('word')}><Download size={15} /> {tr("Word document")}</button>
            <button data-close className="menu-item" onClick={() => exportAs('html')}><Download size={15} /> {tr("HTML")}</button>
            <button data-close className="menu-item" onClick={() => exportAs('md')}><Download size={15} /> {tr("Markdown")}</button>
            {page.canEdit && !home && <><div className="menu-sep" /><button data-close className="menu-item danger" onClick={del}><Trash2 size={15} /> {tr("Move to trash")}</button></>}
          </Dropdown>
        </div>
      </div>

      {page.liveEditors?.length > 0 && (
        <div className="banner doc-banner" role="status">
          {page.liveEditors.map((u) => u.displayName).join(', ')} {page.liveEditors.length === 1 ? 'is' : 'are'} {tr("editing this page right now.")}
          {page.canEdit && <Link to={editPath(space.key, page.id)}> {tr("Join them")}</Link>}
        </div>
      )}
      <article className="doc-article">
        <h1 className="doc-title">{page.emoji && <span className="doc-emoji" aria-hidden="true">{page.emoji}</span>}{page.title}</h1>
        <div className="doc-byline">
          <Avatar user={page.createdBy} size={24} />
          <span>{tr("Owned by")} <strong>{page.createdBy?.displayName ?? 'someone'}</strong></span>
          <span className="muted">{tr("· Last updated")} {timeAgo(page.updated)} {tr("by")} {page.updatedBy?.displayName ?? 'someone'}</span>
          <Link className="muted" to={`/wiki/spaces/${space.key}/history/${page.id}`}>· v{page.version}</Link>
          <span className="muted">· {page.views} {tr("view")}{page.views === 1 ? '' : 's'}</span>
          {unresolved.length > 0 && <span className="muted">· {unresolved.length} {tr("open inline comment")}{unresolved.length === 1 ? '' : 's'}</span>}
        </div>

        <div className="doc-body-host">
          <PageBody key={page.id} page={page} comments={comments} activeId={active?.id} onSaved={(p) => setPage((x) => ({ ...x, ...p }))}
            setActive={(a) => { setActive(a); setSel(null); setComposer(null); }}
            onSelection={(s) => { setSel(s); if (s) setActive(null); }} />
          <SelectionMenu sel={sel && !composer ? sel : null}
            onComment={() => { setComposer(sel); setSel(null); window.getSelection()?.removeAllRanges(); }}
            onIssue={openCreate && (() => {
              const s = sel;
              setSel(null);
              openCreate({
                project: space.project?.key, summary: s.text.replace(/\s+/g, ' ').trim().slice(0, 250),
                description: tr("From the Docs page \"{0}\": {1}", [page.title, link]),
                onCreated: (key) => docsApi.linkIssue(page.id, key, 'created').then(loadIssues).catch(() => {}),
              });
            })} />
          {composer && (
            <div className="inline-thread" style={{ top: composer.bottom + 8 }} role="dialog" aria-label={tr("Comment on the selected text")}>
              <div className="inline-thread-head"><span className="muted small ellipsis">“{composer.quote}”</span></div>
              <Composer autoFocus submitLabel="Comment" onCancel={() => setComposer(null)} onSubmit={async (t) => {
                const c = await docsApi.addComment(page.id, { body: t, quote: composer.quote, quoteIndex: composer.index });
                setComposer(null);
                await loadComments();
                setActive({ id: c.id, top: composer.bottom + 8 });
              }} />
            </div>
          )}
          {activeThread && (
            <InlineThread thread={activeThread.c} replies={activeThread.replies} page={page} reload={loadComments} onClose={() => setActive(null)} style={{ top: active.top }} />
          )}
        </div>

        <div className="doc-reactions">
          <button type="button" className={`btn btn-subtle${page.likes.mine ? ' liked' : ''}`} aria-pressed={page.likes.mine} onClick={() => toggle('like')}
            title={page.likes.people.map((p) => p?.displayName).join(', ')}>
            <Heart size={15} fill={page.likes.mine ? 'currentColor' : 'none'} /> {page.likes.mine ? tr("Liked") : tr("Like")}{page.likes.count ? ` · ${page.likes.count}` : ''}
          </button>
          {page.likes.count > 0 && <span className="muted small">{page.likes.people.slice(0, 3).map((p) => (p?.accountId === user.accountId ? 'You' : p?.displayName)).join(', ')}{page.likes.count > 3 ? tr(" and {0} more", [page.likes.count - 3]) : ''} {tr("like this")}</span>}
        </div>
        <LabelsRow page={page} onChange={(labels) => setPage((p) => ({ ...p, labels }))} />
      </article>

      <div className="doc-after">
        <IssuesSection page={page} issues={issues} reload={loadIssues} />
        <FilesSection page={page} files={files} reload={loadFiles} />
        {threads.inline.length > 0 && (
          <section className="doc-section" aria-labelledby="inline-h">
            <div className="doc-section-head">
              <h2 id="inline-h"><MessageSquare size={16} /> {tr("Comments on text")} <span className="count">{unresolved.length}</span></h2>
              {resolved.length > 0 && <button type="button" className="btn btn-subtle" onClick={() => setShowResolved((s) => !s)}>{showResolved ? tr("Hide") : tr("Show")} {resolved.length} {tr("resolved")}</button>}
            </div>
            <ul className="inline-list">
              {[...unresolved, ...(showResolved ? resolved : [])].map(({ c, replies }) => (
                <li key={c.id}>
                  <button type="button" className="link-btn" onClick={() => {
                    const el = document.querySelector(`.inline-comment[data-comment-id="${c.id}"]`);
                    if (el) { el.scrollIntoView({ block: 'center' }); el.click(); }
                  }}>“{c.inline.quote}”</button>
                  <span className="muted small"> · {c.author?.displayName} · {replies.length} {tr("repl")}{replies.length === 1 ? 'y' : 'ies'}{c.inline.resolved ? tr(" · resolved") : ''}</span>
                  {c.inline.resolved && <button type="button" className="link-btn" onClick={() => docsApi.resolveComment(c.id, false).then(loadComments)}> {tr("Reopen")}</button>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="doc-section" aria-labelledby="comments-h">
          <div className="doc-section-head"><h2 id="comments-h"><MessageSquare size={16} /> {tr("Comments")} <span className="count">{threads.page.length}</span></h2></div>
          {threads.page.map(({ c, replies }) => (
            <CommentItem key={c.id} c={c} replies={replies} page={page} reload={loadComments}
              onReply={async (t) => { await docsApi.addComment(page.id, { body: t, parentId: c.id }); loadComments(); }} />
          ))}
          <div className="doc-comment">
            <Avatar user={user} size={30} />
            <div className="grow"><Composer submitLabel="Comment" onSubmit={async (t) => { await docsApi.addComment(page.id, { body: t }); loadComments(); setPage((p) => ({ ...p, watching: true })); }} /></div>
          </div>
        </section>
        <p className="muted small">{tr("Created")} {formatDate(page.created)} {tr("by")} {page.createdBy?.displayName}</p>
      </div>

      {dialog === 'restrict' && <RestrictionsDialog page={page} onClose={() => setDialog(null)} onSaved={() => { load(); reloadTree(); }} />}
      {dialog === 'analytics' && <PageAnalyticsDialog page={page} onClose={() => setDialog(null)} />}
      {(dialog === 'move' || dialog === 'copy') && <MoveCopyDialog page={page} mode={dialog} onClose={() => setDialog(null)} onDone={() => reloadTree()} />}
      {dialog === 'template' && <SaveTemplateDialog page={page} onClose={() => setDialog(null)} />}
    </div>
  );
}

