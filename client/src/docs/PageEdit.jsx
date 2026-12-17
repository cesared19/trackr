import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, Cloud, SmilePlus, X } from 'lucide-react';
import { docsApi, getToken } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import { DocContent, Toolbar, useDocEditor } from './DocEditor.jsx';
import { IssuePickerDialog } from './dialogs.jsx';
import Popover from './Popover.jsx';
import { useSpace } from './Space.jsx';
import { EMOJIS, forgetBlobs, pagePath, spacePath, contentPath } from './lib.js';
import { tr } from '../i18n.js';

const IMAGE = /^image\/(png|jpe?g|gif|webp|svg\+xml)$/;

function EmojiButton({ value, onChange }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={ref} type="button" className={`doc-emoji-btn${value ? ' set' : ''}`} onClick={() => setOpen(true)} aria-label={value ? tr("Page icon {0}", [value]) : tr("Add an icon")} title={tr("Page icon")}>
        {value || <><SmilePlus size={16} /> <span>{tr("Add icon")}</span></>}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={300} label={tr("Page icon")}>
        <div className="emoji-grid doc-pop-pad">
          {EMOJIS.map((e) => <button key={e} type="button" aria-label={e} onClick={() => { onChange(e); setOpen(false); }}>{e}</button>)}
        </div>
        {value && <button type="button" className="menu-item" onClick={() => { onChange(''); setOpen(false); }}><X size={14} /> {tr("Remove icon")}</button>}
      </Popover>
    </>
  );
}

function PublishButton({ isNew, onPublish, busy }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [notify, setNotify] = useState(true);
  if (isNew) return <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onPublish({})}>{tr("Publish")}</button>;
  return (
    <>
      <span className="split-btn">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onPublish({ message, minorEdit: !notify })}>{tr("Update")}</button>
        <button ref={ref} type="button" className="btn btn-primary" aria-label={tr("Update options")} onClick={() => setOpen((o) => !o)}>▾</button>
      </span>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={300} label={tr("Update options")}>
        <form className="doc-pop-pad form" onSubmit={(e) => { e.preventDefault(); setOpen(false); onPublish({ message, minorEdit: !notify }); }}>
          <label>{tr("What did you change?")} <input autoFocus value={message} onChange={(e) => setMessage(e.target.value)} placeholder={tr("Optional")} maxLength={500} /></label>
          <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> {tr("Tell watchers (unticked: a minor edit)")}</label>
          <button className="btn btn-primary">{tr("Update")}</button>
        </form>
      </Popover>
    </>
  );
}

/** Applies the change from `before` to `after` to a Y.Text as one splice, so two people typing in the title don't clobber each other. */
function spliceText(ytext, before, after) {
  let a = 0;
  while (a < before.length && a < after.length && before[a] === after[a]) a += 1;
  let b = 0;
  while (b < before.length - a && b < after.length - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b += 1;
  ytext.doc.transact(() => {
    if (before.length - a - b > 0) ytext.delete(a, before.length - a - b);
    if (after.length - a - b > 0) ytext.insert(a, after.slice(a, after.length - b));
  });
}

const collabUrl = () => `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/rest/docs/1.0/collab`;

/** Joins the page's live editing session (one per page, shared by everyone editing it). */
function Editing({ page, draft }) {
  const [session, setSession] = useState(null);
  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({ url: collabUrl(), name: `page.${page.id}`, document: doc, token: getToken() });
    setSession({ doc, provider });
    return () => { provider.destroy(); doc.destroy(); };
  }, [page.id]);
  if (!session) return <div className="page"><Spinner /></div>;
  return <LiveEditor key={session.doc.guid} page={page} draft={draft} {...session} />;
}

function LiveEditor({ page, draft, doc, provider }) {
  const { space, reloadTree } = useSpace();
  const { toast, user } = useApp();
  const nav = useNavigate();
  const isNew = page.status === 'draft';
  const ytitle = useMemo(() => doc.getText('title'), [doc]);
  const meta = useMemo(() => doc.getMap('meta'), [doc]);
  const [title, setTitleState] = useState('');
  const [emoji, setEmoji] = useState(page.emoji ?? '');
  const [seeded, setSeeded] = useState(false);
  const [conn, setConn] = useState({ status: 'connecting', unsynced: 0 });
  const [others, setOthers] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(null);
  const baseVersion = useRef(page.version);
  const fileInput = useRef(null);
  const titleRef = useRef(title);
  titleRef.current = title;
  const publishing = useRef(false);
  const me = useMemo(() => ({ id: user?.accountId, name: user?.displayName ?? 'Someone', color: user?.avatarColor || '#0052cc' }), [user]);

  const actions = {
    issue: () => setDialog('issue'),
    jql: () => editorRef.current?.chain().focus().insertJql('').run(),
    file: () => fileInput.current?.click(),
  };
  const editorRef = useRef(null);
  const { editor, popups } = useDocEditor({
    collab: { doc, provider, user: me },
    editable: false,
    context: { pageId: page.id, spaceKey: space.key, actions },
  });
  editorRef.current = editor;
  useEffect(() => { if (editor && seeded && !denied) editor.setEditable(true); }, [editor, seeded, denied]);

  // the session: who's in it, whether it's saved, the title, which version it's based on
  useEffect(() => {
    const onStatus = ({ status }) => setConn((c) => ({ ...c, status }));
    const onUnsynced = ({ number }) => setConn((c) => ({ ...c, unsynced: number }));
    const onAuthFailed = ({ reason }) => setDenied(reason || tr("You can't edit this page."));
    const onAwareness = () => {
      const seen = new Map();
      provider.awareness?.getStates().forEach((st, clientId) => {
        if (clientId !== provider.awareness.clientID && st.user?.name) seen.set(st.user.id ?? st.user.name, st.user);
      });
      setOthers([...seen.values()].filter((u) => u.id !== me.id));
    };
    const onTitle = () => setTitleState(ytitle.toString());
    const onMeta = (e) => {
      if (meta.get('seeded')) setSeeded(true);
      if (e?.keysChanged?.has('version')) {
        baseVersion.current = Number(meta.get('version')) || baseVersion.current;
        const by = meta.get('publishedBy');
        if (!publishing.current && by && e.transaction && !e.transaction.local) toast(tr("{0} published these changes (version {1}).", [by, meta.get('version')]), 'success');
      }
    };
    // an empty session is filled with the page by one of the people opening it (the server picks who)
    const onStateless = ({ payload }) => {
      let msg;
      try { msg = JSON.parse(payload); } catch { return; }
      if (msg.type !== 'seed' || meta.get('seeded') || !editorRef.current) return;
      editorRef.current.commands.setContent(draft?.body ?? page.body ?? '', { emitUpdate: true });
      doc.transact(() => {
        if (!ytitle.length) ytitle.insert(0, draft?.title ?? page.title ?? '');
        meta.set('seeded', true);
        meta.set('version', page.version);
      });
      if (draft) docsApi.discardDraft(page.id).catch(() => {});
    };
    const claim = () => { if (provider.isSynced && !meta.get('seeded')) provider.sendStateless(JSON.stringify({ type: 'claim-seed' })); };
    const onSynced = () => { onTitle(); onMeta(); claim(); };
    provider.on('status', onStatus);
    provider.on('unsyncedChanges', onUnsynced);
    provider.on('authenticationFailed', onAuthFailed);
    provider.on('stateless', onStateless);
    provider.on('synced', onSynced);
    provider.awareness?.on('change', onAwareness);
    ytitle.observe(onTitle);
    meta.observe(onMeta);
    if (provider.isSynced) onSynced();
    const retry = setInterval(claim, 3000); // if the one filling it left first
    return () => {
      clearInterval(retry);
      provider.off('status', onStatus); provider.off('unsyncedChanges', onUnsynced); provider.off('authenticationFailed', onAuthFailed);
      provider.off('stateless', onStateless); provider.off('synced', onSynced);
      provider.awareness?.off('change', onAwareness);
      ytitle.unobserve(onTitle); meta.unobserve(onMeta);
    };
  }, [provider, doc, ytitle, meta, page, draft, me.id, toast]);

  // a new page's title shows in the space tree as it's typed (the server saves it a moment later)
  useEffect(() => {
    if (!isNew || !seeded) return undefined;
    const t = setTimeout(reloadTree, 2500);
    return () => clearTimeout(t);
  }, [title, isNew, seeded, reloadTree]);

  const setTitle = (v) => { spliceText(ytitle, ytitle.toString(), v); setTitleState(v); };

  // files dropped or pasted into the page are stored on it; images show where they were dropped
  const uploadFiles = useCallback(async (files, pos) => {
    if (!files.length) return;
    try {
      const saved = await docsApi.upload(page.id, files);
      forgetBlobs(`/rest/docs/1.0/pages/${page.id}/`);
      const content = saved.flatMap((a) => (IMAGE.test(a.mediaType)
        ? [{ type: 'image', attrs: { src: a.url, alt: a.filename } }]
        : [{ type: 'paragraph', content: [{ type: 'text', text: a.filename, marks: [{ type: 'link', attrs: { href: a.url } }] }] }]));
      const chain = editorRef.current.chain().focus();
      (pos != null ? chain.insertContentAt(pos, content) : chain.insertContent(content)).run();
    } catch (e) { toast(e.message, 'error'); }
  }, [page.id, toast]);
  useEffect(() => {
    if (!editor) return;
    editor.setOptions({
      editorProps: {
        handlePaste: (_v, e) => { const f = [...(e.clipboardData?.files ?? [])]; if (!f.length) return false; uploadFiles(f); return true; },
        handleDrop: (view, e, _s, moved) => {
          const f = [...(e.dataTransfer?.files ?? [])];
          if (moved || !f.length) return false;
          e.preventDefault();
          const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
          uploadFiles(f, at?.pos);
          return true;
        },
      },
    });
  }, [editor, uploadFiles]);

  const publish = async ({ message, minorEdit, force }) => {
    if (!titleRef.current.trim()) { toast(tr("Give the page a title first."), 'error'); document.querySelector('.doc-title-input')?.focus(); return; }
    setBusy(true);
    publishing.current = true;
    try {
      const p = await docsApi.updatePage(page.id, {
        title: titleRef.current, body: editor.getHTML(), emoji, message, minorEdit, fromEditor: true,
        ...(isNew ? { publish: true } : { baseVersion: baseVersion.current }), force,
      });
      reloadTree();
      toast(isNew ? tr("Published.") : tr("Updated."), 'success');
      nav(contentPath(p, space.key));
    } catch (e) {
      setBusy(false);
      publishing.current = false;
      if (e.status === 409 && e.fields?.conflict) setConflict({ by: e.fields.updatedBy, version: e.fields.version, message, minorEdit });
      else toast(e.message, 'error');
    }
  };
  const close = () => nav(isNew ? (page.type === 'blogpost' ? `/wiki/spaces/${space.key}/blog` : page.parentId && page.parentId !== space.homePageId ? pagePath(space.key, page.parentId) : spacePath(space.key)) : contentPath(page, space.key));
  const discard = async () => {
    if (isNew) {
      if (!window.confirm(others.length ? tr("Delete this draft? The others editing it lose it too.") : tr("Delete this draft?"))) return;
      await docsApi.deletePage(page.id); reloadTree(); nav(spacePath(space.key)); return;
    }
    if (!window.confirm(others.length ? tr("Throw away the unpublished changes? Everyone editing this page loses them.") : tr("Throw away the unpublished changes?"))) return;
    try {
      const fresh = await docsApi.page(page.id, false);
      editor.commands.setContent(fresh.body ?? '', { emitUpdate: true });
      setTitle(fresh.title);
      doc.transact(() => meta.set('version', fresh.version));
      nav(contentPath({ ...page, title: fresh.title }, space.key));
    } catch (e) { toast(e.message, 'error'); }
  };

  const offline = conn.status !== 'connected';
  const saveState = denied ? 'error' : offline ? 'unsaved' : conn.unsynced > 0 ? 'saving' : 'saved';
  const saveLabel = denied ? `Can't edit: ${denied}`
    : conn.status === 'connecting' && !seeded ? 'Connecting…'
    : offline ? 'Offline: your changes are kept here and sent when the connection is back'
    : conn.unsynced > 0 ? 'Saving…' : isNew ? 'Draft saved' : 'Changes saved, not yet published';
  return (
    <div className="doc-editing">
      <div className="doc-edit-bar">
        <div className="doc-edit-row">
          <span className="muted small ellipsis grow">
            <Link to={spacePath(space.key)}>{space.name}</Link> · {isNew ? tr("New page") : tr("Editing")}
            <span className={`save-state ${saveState}`} role="status"> · {saveState === 'saved' ? <Check size={12} /> : <Cloud size={12} />} {saveLabel}</span>
          </span>
          {others.length > 0 && (
            <span className="editors" title={(others.length === 1 ? tr('{0} is editing with you', [others[0].name]) : tr('{0} are editing with you', [others.map((u) => u.name).join(', ')]))} aria-label={tr("Editing with you")}>
              {others.map((u) => <span key={u.id ?? u.name} className="avatar live-avatar" style={{ width: 24, height: 24, background: u.color }} title={u.name}>{initials(u.name)}</span>)}
              <span className="small muted">{tr("editing with you")}</span>
            </span>
          )}
          <button type="button" className="btn btn-subtle" onClick={discard}>{isNew ? tr("Delete draft") : tr("Discard changes")}</button>
          <button type="button" className="btn btn-subtle" onClick={close}>{tr("Close")}</button>
          <PublishButton isNew={isNew} busy={busy || !seeded} onPublish={publish} />
        </div>
        {editor && <Toolbar editor={editor} />}
      </div>
      <article className={`doc-article editing${page.fullWidth ? ' full-width' : ''}`}>
        <EmojiButton value={emoji} onChange={(e) => { setEmoji(e); docsApi.updatePage(page.id, { emoji: e }).catch(() => {}); }} />
        <textarea className="doc-title-input" rows={1} value={title} placeholder={tr("Give this page a title")} aria-label={tr("Title")} maxLength={255} disabled={!seeded || !!denied}
          onChange={(e) => setTitle(e.target.value.replace(/\n/g, ''))}
          onKeyDown={(e) => { if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.target.selectionStart === e.target.value.length)) { e.preventDefault(); editor?.commands.focus('start'); } }}
          ref={(el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } }} />
        {!seeded && !denied && <div className="muted small"><Spinner /> {tr("Opening the page…")}</div>}
        <DocContent editor={editor} className="editable" />
        {popups}
      </article>
      <input ref={fileInput} type="file" multiple hidden onChange={(e) => { const f = [...e.target.files]; e.target.value = ''; uploadFiles(f); }} />
      {dialog === 'issue' && <IssuePickerDialog onClose={() => setDialog(null)} onPick={(key) => { setDialog(null); editor.chain().focus().insertIssue(key).run(); }} />}
      {conflict && (
        <Modal title={tr("The page changed while you were editing")} onClose={() => setConflict(null)} width={520}
          footer={(
            <>
              <button className="btn btn-subtle" onClick={() => setConflict(null)}>{tr("Keep editing")}</button>
              <a className="btn btn-subtle" href={pagePath(space.key, page.id, page.title)} target="_blank" rel="noreferrer">{tr("See their version")}</a>
              <button className="btn btn-danger" onClick={() => { const c = conflict; setConflict(null); publish({ message: c.message, minorEdit: c.minorEdit, force: true }); }}>{tr("Publish this anyway")}</button>
            </>
          )}>
          <p>{conflict.by || tr("Someone")} {tr("published version")} {conflict.version} {tr("outside this editing session. Publishing replaces it (theirs stays in the page history, where you can compare and restore it).")}</p>
        </Modal>
      )}
    </div>
  );
}

const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

export default function PageEdit() {
  const { pageId } = useParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    setState(null);
    Promise.all([docsApi.page(pageId, false), docsApi.draft(pageId)])
      .then(([page, draft]) => {
        if (!page.canEdit) throw new Error(tr("You can view this page but not edit it."));
        setState({ page, draft: page.status === 'draft' ? null : draft });
      })
      .catch(setError);
  }, [pageId]);
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!state) return <div className="page"><Spinner /></div>;
  return <Editing key={pageId} page={state.page} draft={state.draft} />;
}
