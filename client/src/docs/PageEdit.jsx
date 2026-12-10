import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, Cloud, SmilePlus, X } from 'lucide-react';
import { docsApi } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Modal, Spinner, timeAgo } from '../components/ui.jsx';
import { DocContent, Toolbar, useDocEditor } from './DocEditor.jsx';
import { IssuePickerDialog } from './dialogs.jsx';
import Popover from './Popover.jsx';
import { useSpace } from './Space.jsx';
import { EMOJIS, forgetBlobs, pagePath, spacePath } from './lib.js';

const IMAGE = /^image\/(png|jpe?g|gif|webp|svg\+xml)$/;

function EmojiButton({ value, onChange }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={ref} type="button" className={`doc-emoji-btn${value ? ' set' : ''}`} onClick={() => setOpen(true)} aria-label={value ? `Page icon ${value}` : 'Add an icon'} title="Page icon">
        {value || <><SmilePlus size={16} /> <span>Add icon</span></>}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={300} label="Page icon">
        <div className="emoji-grid doc-pop-pad">
          {EMOJIS.map((e) => <button key={e} type="button" aria-label={e} onClick={() => { onChange(e); setOpen(false); }}>{e}</button>)}
        </div>
        {value && <button type="button" className="menu-item" onClick={() => { onChange(''); setOpen(false); }}><X size={14} /> Remove icon</button>}
      </Popover>
    </>
  );
}

function PublishButton({ isNew, onPublish, busy }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [notify, setNotify] = useState(true);
  if (isNew) return <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onPublish({})}>Publish</button>;
  return (
    <>
      <span className="split-btn">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onPublish({ message, minorEdit: !notify })}>Update</button>
        <button ref={ref} type="button" className="btn btn-primary" aria-label="Update options" onClick={() => setOpen((o) => !o)}>▾</button>
      </span>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={300} label="Update options">
        <form className="doc-pop-pad form" onSubmit={(e) => { e.preventDefault(); setOpen(false); onPublish({ message, minorEdit: !notify }); }}>
          <label>What did you change? <input autoFocus value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Optional" maxLength={500} /></label>
          <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Tell watchers (unticked: a minor edit)</label>
          <button className="btn btn-primary">Update</button>
        </form>
      </Popover>
    </>
  );
}

function Editing({ page, draft }) {
  const { space, reloadTree } = useSpace();
  const { toast } = useApp();
  const nav = useNavigate();
  const isNew = page.status === 'draft';
  const [title, setTitle] = useState(draft?.title ?? page.title);
  const [emoji, setEmoji] = useState(page.emoji ?? '');
  const [save, setSave] = useState({ state: 'saved', at: draft?.updated ?? null });
  const [editors, setEditors] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(!!draft && !isNew);
  const baseVersion = useRef(draft?.baseVersion ?? page.version);
  const dirty = useRef(false);
  const timer = useRef(null);
  const fileInput = useRef(null);
  const titleRef = useRef(title);
  titleRef.current = title;
  const done = useRef(false);

  const actions = {
    issue: () => setDialog('issue'),
    jql: () => editorRef.current?.chain().focus().insertJql('').run(),
    file: () => fileInput.current?.click(),
  };
  const editorRef = useRef(null);
  const { editor, popups } = useDocEditor({
    content: draft?.body ?? page.body,
    editable: true,
    context: { pageId: page.id, spaceKey: space.key, actions },
    onUpdate: () => schedule(),
  });
  editorRef.current = editor;

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (!dirty.current || done.current || !editorRef.current) return;
    dirty.current = false;
    setSave({ state: 'saving' });
    try {
      const d = await docsApi.saveDraft(page.id, { title: titleRef.current, body: editorRef.current.getHTML(), baseVersion: baseVersion.current });
      setSave({ state: 'saved', at: d?.updated ?? new Date().toISOString() });
      if (isNew) reloadTree();
    } catch (e) { dirty.current = true; setSave({ state: 'error', error: e.message }); }
  }, [page.id, isNew, reloadTree]);
  const schedule = useCallback(() => {
    dirty.current = true;
    setSave((s) => (s.state === 'unsaved' ? s : { state: 'unsaved' }));
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 1200);
  }, [flush]);

  // who else is here; keep the draft when leaving
  useEffect(() => {
    const beat = () => docsApi.editing(page.id).then(setEditors).catch(() => {});
    beat();
    const t = setInterval(beat, 15000);
    const beforeUnload = (e) => { if (dirty.current) { flush(); e.preventDefault(); } };
    window.addEventListener('beforeunload', beforeUnload);
    return () => { clearInterval(t); window.removeEventListener('beforeunload', beforeUnload); docsApi.stopEditing(page.id).catch(() => {}); flush(); };
  }, [page.id, flush]);
  useEffect(() => {
    const onKey = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); flush(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flush]);

  // files dropped or pasted into the page are stored on it; images show where they were dropped
  const uploadFiles = useCallback(async (files, pos) => {
    if (!files.length) return;
    try {
      const saved = await docsApi.upload(page.id, files);
      forgetBlobs(`/rest/docs/1.0/pages/${page.id}/`);
      const content = saved.flatMap((a) => (IMAGE.test(a.mediaType)
        ? [{ type: 'image', attrs: { src: a.url, alt: a.filename } }]
        : [{ type: 'paragraph', content: [{ type: 'text', text: `📎 ${a.filename}`, marks: [{ type: 'link', attrs: { href: a.url } }] }] }]));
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
    if (!titleRef.current.trim()) { toast('Give the page a title first.', 'error'); document.querySelector('.doc-title-input')?.focus(); return; }
    clearTimeout(timer.current);
    setBusy(true);
    try {
      const p = await docsApi.updatePage(page.id, {
        title: titleRef.current, body: editor.getHTML(), emoji, message, minorEdit,
        ...(isNew ? { publish: true } : { baseVersion: baseVersion.current }), force,
      });
      done.current = true;
      dirty.current = false;
      reloadTree();
      toast(isNew ? 'Published.' : 'Updated.', 'success');
      nav(pagePath(space.key, p.id, p.title));
    } catch (e) {
      setBusy(false);
      if (e.status === 409 && e.fields?.conflict) setConflict({ by: e.fields.updatedBy, version: e.fields.version, message, minorEdit });
      else toast(e.message, 'error');
    }
  };
  const close = async () => {
    await flush();
    done.current = true;
    nav(isNew ? (page.parentId && page.parentId !== space.homePageId ? pagePath(space.key, page.parentId) : spacePath(space.key)) : pagePath(space.key, page.id, page.title));
  };
  const discard = async () => {
    if (!window.confirm(isNew ? 'Delete this draft?' : 'Throw away your unpublished changes?')) return;
    done.current = true;
    clearTimeout(timer.current);
    if (isNew) { await docsApi.deletePage(page.id); reloadTree(); nav(spacePath(space.key)); } else { await docsApi.discardDraft(page.id); nav(pagePath(space.key, page.id, page.title)); }
  };

  const saveLabel = save.state === 'saving' ? 'Saving…' : save.state === 'unsaved' ? 'Unsaved changes' : save.state === 'error' ? `Not saved: ${save.error}` : save.at ? `Draft saved ${timeAgo(save.at)}` : isNew ? 'Draft' : 'No changes';
  return (
    <div className="doc-editing">
      <div className="doc-edit-bar">
        <div className="doc-edit-row">
          <span className="muted small ellipsis grow">
            <Link to={spacePath(space.key)}>{space.name}</Link> · {isNew ? 'New page' : 'Editing'}
            <span className={`save-state ${save.state}`} role="status"> · {save.state === 'saved' ? <Check size={12} /> : <Cloud size={12} />} {saveLabel}</span>
          </span>
          {editors.length > 0 && (
            <span className="editors" title={`${editors.map((u) => u.displayName).join(', ')} ${editors.length === 1 ? 'is' : 'are'} also editing`}>
              {editors.map((u) => <Avatar key={u.accountId} user={u} size={24} />)} <span className="small muted">also editing</span>
            </span>
          )}
          <button type="button" className="btn btn-subtle" onClick={discard}>{isNew ? 'Delete draft' : 'Discard changes'}</button>
          <button type="button" className="btn btn-subtle" onClick={close}>Close</button>
          <PublishButton isNew={isNew} busy={busy} onPublish={publish} />
        </div>
        {editor && <Toolbar editor={editor} />}
      </div>
      {restored && (
        <div className="banner doc-banner">
          You have unpublished changes from {timeAgo(draft.updated)}. They're in the editor.
          <button type="button" className="link-btn" onClick={async () => { await docsApi.discardDraft(page.id); editor.commands.setContent(page.body); setTitle(page.title); setRestored(false); baseVersion.current = page.version; }}>Start over from the published page</button>
        </div>
      )}
      <article className={`doc-article editing${page.fullWidth ? ' full-width' : ''}`}>
        <EmojiButton value={emoji} onChange={(e) => { setEmoji(e); docsApi.updatePage(page.id, { emoji: e }).catch(() => {}); }} />
        <textarea className="doc-title-input" rows={1} value={title} placeholder="Give this page a title" aria-label="Title" maxLength={255}
          onChange={(e) => { setTitle(e.target.value.replace(/\n/g, '')); schedule(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.target.selectionStart === e.target.value.length)) { e.preventDefault(); editor?.commands.focus('start'); } }}
          ref={(el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } }} />
        <DocContent editor={editor} className="editable" />
        {popups}
      </article>
      <input ref={fileInput} type="file" multiple hidden onChange={(e) => { const f = [...e.target.files]; e.target.value = ''; uploadFiles(f); }} />
      {dialog === 'issue' && <IssuePickerDialog onClose={() => setDialog(null)} onPick={(key) => { setDialog(null); editor.chain().focus().insertIssue(key).run(); }} />}
      {conflict && (
        <Modal title="Someone else published first" onClose={() => setConflict(null)} width={520}
          footer={(
            <>
              <button className="btn btn-subtle" onClick={() => setConflict(null)}>Keep editing</button>
              <a className="btn btn-subtle" href={pagePath(space.key, page.id, page.title)} target="_blank" rel="noreferrer">See their version</a>
              <button className="btn btn-danger" onClick={() => { const c = conflict; setConflict(null); publish({ message: c.message, minorEdit: c.minorEdit, force: true }); }}>Publish mine anyway</button>
            </>
          )}>
          <p>{conflict.by || 'Someone'} published version {conflict.version} while you were editing. Publishing yours replaces it (theirs stays in the page history, where you can compare and restore it).</p>
        </Modal>
      )}
    </div>
  );
}

export default function PageEdit() {
  const { pageId } = useParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    setState(null);
    Promise.all([docsApi.page(pageId, false), docsApi.draft(pageId)])
      .then(([page, draft]) => {
        if (!page.canEdit) throw new Error('You can view this page but not edit it.');
        setState({ page, draft: page.status === 'draft' ? null : draft });
      })
      .catch(setError);
  }, [pageId]);
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!state) return <div className="page"><Spinner /></div>;
  return <Editing key={pageId} page={state.page} draft={state.draft} />;
}
