// The blocks a Docs page is made of beyond plain text: panels, status lozenges, live Trackr issues and issue tables,
// table of contents, child pages, dates, images stored on the page, code with highlighting, and inline comments.
// Each reads and writes the HTML described in server/src/docsHtml.js.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import Image from '@tiptap/extension-image';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { common, createLowlight } from 'lowlight';
import {
  Check, CircleCheck, CircleX, Copy, FileText, Info, ListTree, Pencil, StickyNote, Trash2, TriangleAlert,
} from 'lucide-react';
import { api, docsApi } from '../api.js';
import { Avatar, IssueTypeIcon, StatusLozenge, formatDate } from '../components/ui.jsx';
import DatePicker from '../components/DatePicker.jsx';
import Select from '../components/Select.jsx';
import Popover from './Popover.jsx';
import { findQuote, pagePath, useAuthSrc, useIssue } from './lib.js';
import { tr } from '../i18n.js';

/** What the nodes need to know about the page they're on, and actions the editor offers them. */
export const DocContext = Extension.create({
  name: 'docContext',
  addStorage() { return { pageId: null, spaceKey: null, actions: {} }; },
});

const ctxOf = (editor) => editor.storage.docContext ?? {};

// ---------------- panel ----------------
export const PANELS = [
  { id: 'info', get label() { return tr('Info'); }, Icon: Info },
  { id: 'note', get label() { return tr('Note'); }, Icon: StickyNote },
  { id: 'success', get label() { return tr('Success'); }, Icon: CircleCheck },
  { id: 'warning', get label() { return tr('Warning'); }, Icon: TriangleAlert },
  { id: 'error', get label() { return tr('Error'); }, Icon: CircleX },
];
function PanelView({ node, updateAttributes, editor, getPos }) {
  const kind = PANELS.find((p) => p.id === node.attrs.panel) ?? PANELS[0];
  const { Icon } = kind;
  return (
    <NodeViewWrapper className={`doc-panel panel-${kind.id}`} data-type="panel" data-panel={kind.id}>
      <span className="doc-panel-icon" contentEditable={false}><Icon size={18} aria-label={kind.label} /></span>
      <NodeViewContent className="doc-panel-body" />
      {editor.isEditable && (
        <span className="node-tools" contentEditable={false}>
          {PANELS.map((p) => (
            <button key={p.id} type="button" title={p.label} aria-label={tr("{0} panel", [p.label])} aria-pressed={p.id === kind.id}
              onMouseDown={(e) => e.preventDefault()} onClick={() => updateAttributes({ panel: p.id })}><p.Icon size={15} /></button>
          ))}
          <button type="button" title={tr("Remove panel")} aria-label={tr("Remove panel")} onMouseDown={(e) => e.preventDefault()}
            onClick={() => { const pos = getPos(); editor.chain().focus().setNodeSelection(pos).deleteSelection().run(); }}><Trash2 size={15} /></button>
        </span>
      )}
    </NodeViewWrapper>
  );
}
export const Panel = Node.create({
  name: 'panel',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { panel: { default: 'info', parseHTML: (el) => el.getAttribute('data-panel') || 'info', renderHTML: (a) => ({ 'data-panel': a.panel }) } };
  },
  parseHTML() { return [{ tag: 'div[data-type="panel"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'panel' }), 0]; },
  addNodeView() { return ReactNodeViewRenderer(PanelView); },
  addCommands() {
    return {
      setPanel: (panel = 'info') => ({ commands }) => commands.wrapIn(this.name, { panel }),
    };
  },
});

// ---------------- status ----------------
export const STATUS_COLORS = ['grey', 'blue', 'green', 'yellow', 'red', 'purple'];
function StatusView({ node, updateAttributes, editor }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const { color, text } = node.attrs;
  // a status just added from the menu opens for its text
  useEffect(() => {
    const ctx = ctxOf(editor);
    if (editor.isEditable && ctx.openNewStatus) { ctx.openNewStatus = false; setOpen(true); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <NodeViewWrapper as="span" className="doc-status-wrap">
      <span ref={ref} className={`doc-status status-${color}`} data-type="status" data-color={color}
        role={editor.isEditable ? 'button' : undefined} tabIndex={editor.isEditable ? 0 : undefined}
        onClick={() => editor.isEditable && setOpen(true)}>{text || tr("SET STATUS")}</span>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={240} label={tr("Status")}>
        <div className="doc-pop-pad">
          <input autoFocus className="input" value={text} maxLength={40} placeholder={tr("Status text")} aria-label={tr("Status text")}
            onChange={(e) => updateAttributes({ text: e.target.value.toUpperCase() })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setOpen(false); editor.commands.focus(); } }} />
          <div className="swatches" role="radiogroup" aria-label={tr("Colour")}>
            {STATUS_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={c === color} aria-label={c} className={`doc-status status-${c}`}
                onClick={() => updateAttributes({ color: c })}>{c === color ? <Check size={12} /> : c.slice(0, 1).toUpperCase()}</button>
            ))}
          </div>
        </div>
      </Popover>
    </NodeViewWrapper>
  );
}
export const Status = Node.create({
  name: 'status',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      color: { default: 'grey', parseHTML: (el) => el.getAttribute('data-color') || 'grey', renderHTML: (a) => ({ 'data-color': a.color }) },
      text: { default: '', parseHTML: (el) => el.textContent.trim().toUpperCase(), renderHTML: () => ({}) },
    };
  },
  parseHTML() { return [{ tag: 'span[data-type="status"]' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'status' }), node.attrs.text]; },
  renderText: ({ node }) => `[${node.attrs.text}]`,
  addNodeView() { return ReactNodeViewRenderer(StatusView); },
  addCommands() {
    return { insertStatus: (attrs = {}) => ({ commands, editor }) => { editor.storage.docContext.openNewStatus = true; return commands.insertContent({ type: this.name, attrs: { color: 'grey', text: '', ...attrs } }); } };
  },
});

// ---------------- Trackr issue ----------------
function IssueView({ node, editor }) {
  const { key } = node.attrs;
  const { issue, error } = useIssue(key);
  const f = issue?.fields;
  const body = (
    <>
      {f ? <IssueTypeIcon type={f.issuetype?.name} size={14} /> : null}
      <span className="doc-issue-key">{key}</span>
      {f && <span className="doc-issue-summary">{f.summary}</span>}
      {f && <StatusLozenge status={f.status} />}
      {error && <span className="muted small">{tr("not found")}</span>}
    </>
  );
  return (
    <NodeViewWrapper as="span" className="doc-issue-wrap">
      {editor.isEditable
        ? <span className={`doc-issue${error ? ' missing' : ''}`} data-type="issue" data-key={key}>{body}</span>
        : <Link className={`doc-issue${error ? ' missing' : ''}`} to={`/browse/${key}`} data-type="issue" data-key={key}>{body}</Link>}
    </NodeViewWrapper>
  );
}
export const IssueChip = Node.create({
  name: 'issue',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { key: { default: '', parseHTML: (el) => (el.getAttribute('data-key') || el.textContent).trim().toUpperCase(), renderHTML: (a) => ({ 'data-key': a.key }) } };
  },
  parseHTML() { return [{ tag: 'span[data-type="issue"]' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'issue' }), node.attrs.key]; },
  renderText: ({ node }) => node.attrs.key,
  addNodeView() { return ReactNodeViewRenderer(IssueView); },
  addCommands() {
    return { insertIssue: (key) => ({ commands }) => commands.insertContent([{ type: this.name, attrs: { key } }, { type: 'text', text: ' ' }]) };
  },
});

// ---------------- Trackr issue table (JQL) ----------------
function JqlView({ node, updateAttributes, editor, selected, deleteNode }) {
  const { jql, max } = node.attrs;
  const [draft, setDraft] = useState(jql);
  const [state, setState] = useState({ loading: true });
  const [editing, setEditing] = useState(!jql);
  useEffect(() => setDraft(jql), [jql]);
  useEffect(() => {
    let live = true;
    if (!jql) { setState({ loading: false, issues: [] }); return undefined; }
    setState((s) => ({ ...s, loading: true }));
    api.search(jql, 0, Number(max) || 20)
      .then((r) => live && setState({ loading: false, issues: r.issues, total: r.total }))
      .catch((error) => live && setState({ loading: false, error }));
    return () => { live = false; };
  }, [jql, max]);
  const save = () => { updateAttributes({ jql: draft.trim() }); setEditing(false); };
  return (
    <NodeViewWrapper className={`doc-jql${selected ? ' selected' : ''}`} data-type="jql" contentEditable={false}>
      <div className="doc-jql-head">
        <span className="doc-jql-title"><ListTree size={15} /> {tr("Trackr issues")}</span>
        {editing && editor.isEditable ? (
          <form className="doc-jql-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <input className="input" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={tr("project = KEY AND status != Done")} aria-label={tr("JQL query")} />
            <Select value={String(max || 20)} onChange={(e) => updateAttributes({ max: Number(e.target.value) })} aria-label={tr("Rows")} style={{ width: 90 }}>
              {[5, 10, 20, 50, 100].map((n) => <option key={n} value={String(n)}>{n} {tr("rows")}</option>)}
            </Select>
            <button className="btn btn-primary" type="submit">{tr("Show")}</button>
          </form>
        ) : (
          <>
            <Link className="doc-jql-query" to={`/issues?jql=${encodeURIComponent(jql)}`} title={tr("Open in issue search")}>{jql}</Link>
            {editor.isEditable && (
              <span className="row-actions">
                <button type="button" className="icon-btn" aria-label={tr("Edit query")} onClick={() => setEditing(true)}><Pencil size={14} /></button>
                <button type="button" className="icon-btn" aria-label={tr("Remove issue table")} onClick={deleteNode}><Trash2 size={14} /></button>
              </span>
            )}
          </>
        )}
      </div>
      {state.error ? <div className="banner banner-error">{state.error.message}</div>
        : state.loading ? <div className="muted small doc-jql-empty">{tr("Loading issues…")}</div>
          : !state.issues?.length ? <div className="muted small doc-jql-empty">{jql ? tr("No issues match.") : tr("Write a JQL query to list issues here.")}</div> : (
            <div className="table-wrap">
              <table className="doc-jql-table">
                <thead><tr><th>{tr("Key")}</th><th>{tr("Summary")}</th><th>{tr("Status")}</th><th>{tr("Assignee")}</th><th>{tr("Updated")}</th></tr></thead>
                <tbody>
                  {state.issues.map((i) => (
                    <tr key={i.key}>
                      <td className="nowrap"><IssueTypeIcon type={i.fields.issuetype?.name} size={14} /> <Link to={`/browse/${i.key}`}>{i.key}</Link></td>
                      <td>{i.fields.summary}</td>
                      <td><StatusLozenge status={i.fields.status} /></td>
                      <td className="nowrap">{i.fields.assignee ? <><Avatar user={i.fields.assignee} size={18} /> {i.fields.assignee.displayName}</> : <span className="muted">{tr("Unassigned")}</span>}</td>
                      <td className="nowrap muted">{formatDate(i.fields.updated)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {state.total > state.issues.length && <Link className="small" to={`/issues?jql=${encodeURIComponent(jql)}`}>{tr("See all")} {state.total} {tr("issues")}</Link>}
            </div>
          )}
    </NodeViewWrapper>
  );
}
export const JqlTable = Node.create({
  name: 'jql',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      jql: { default: '', parseHTML: (el) => el.getAttribute('data-jql') || '', renderHTML: (a) => ({ 'data-jql': a.jql }) },
      max: { default: 20, parseHTML: (el) => Number(el.getAttribute('data-max')) || 20, renderHTML: (a) => ({ 'data-max': String(a.max) }) },
    };
  },
  parseHTML() { return [{ tag: 'div[data-type="jql"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'jql' })]; },
  addNodeView() { return ReactNodeViewRenderer(JqlView); },
  addCommands() { return { insertJql: (jql = '') => ({ commands }) => commands.insertContent({ type: this.name, attrs: { jql } }) }; },
});

// ---------------- table of contents ----------------
function TocView({ editor, selected, deleteNode }) {
  const [heads, setHeads] = useState([]);
  useEffect(() => {
    const read = () => {
      const out = [];
      editor.state.doc.descendants((n, pos) => { if (n.type.name === 'heading') out.push({ pos, level: n.attrs.level, text: n.textContent }); });
      setHeads(out.filter((h) => h.text.trim()));
    };
    read();
    editor.on('update', read);
    return () => editor.off('update', read);
  }, [editor]);
  const min = Math.min(...heads.map((h) => h.level));
  const go = (pos) => {
    const dom = editor.view.nodeDOM(pos);
    dom?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };
  return (
    <NodeViewWrapper className={`doc-toc${selected ? ' selected' : ''}`} data-type="toc" contentEditable={false}>
      <div className="doc-toc-title">{tr("Contents")} {editor.isEditable && <button type="button" className="icon-btn" aria-label={tr("Remove table of contents")} onClick={deleteNode}><Trash2 size={13} /></button>}</div>
      {heads.length ? (
        <ul>
          {heads.map((h) => (
            <li key={h.pos} style={{ paddingLeft: (h.level - min) * 16 }}>
              <a href={`#h-${h.pos}`} onClick={(e) => { e.preventDefault(); go(h.pos); }}>{h.text}</a>
            </li>
          ))}
        </ul>
      ) : <div className="muted small">{tr("Headings on this page will be listed here.")}</div>}
    </NodeViewWrapper>
  );
}
export const Toc = Node.create({
  name: 'toc',
  group: 'block',
  atom: true,
  draggable: true,
  parseHTML() { return [{ tag: 'div[data-type="toc"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'toc' })]; },
  addNodeView() { return ReactNodeViewRenderer(TocView); },
  addCommands() { return { insertToc: () => ({ commands }) => commands.insertContent({ type: this.name }) }; },
});

// ---------------- child pages ----------------
function ChildrenView({ editor, selected, deleteNode }) {
  const { pageId, spaceKey } = ctxOf(editor);
  const [kids, setKids] = useState(null);
  useEffect(() => {
    let live = true;
    if (!pageId) { setKids([]); return undefined; }
    docsApi.children(pageId).then((r) => live && setKids(r)).catch(() => live && setKids([]));
    return () => { live = false; };
  }, [pageId]);
  return (
    <NodeViewWrapper className={`doc-children${selected ? ' selected' : ''}`} data-type="children" contentEditable={false}>
      {editor.isEditable && <span className="node-tools static"><button type="button" aria-label={tr("Remove child pages list")} onClick={deleteNode}><Trash2 size={13} /></button></span>}
      {kids === null ? <span className="muted small">{tr("Loading…")}</span>
        : !kids.length ? <span className="muted small">{tr("Pages under this one will be listed here.")}</span>
          : (
            <ul>
              {kids.map((k) => (
                <li key={k.id}>
                  {k.emoji ? <span aria-hidden="true">{k.emoji}</span> : <FileText size={14} aria-hidden="true" />}
                  {editor.isEditable ? <span>{k.title}</span> : <Link to={pagePath(spaceKey ?? k.spaceKey, k.id, k.title)}>{k.title}</Link>}
                  {k.excerpt && <span className="muted small ellipsis"> — {k.excerpt}</span>}
                </li>
              ))}
            </ul>
          )}
    </NodeViewWrapper>
  );
}
export const Children = Node.create({
  name: 'children',
  group: 'block',
  atom: true,
  draggable: true,
  parseHTML() { return [{ tag: 'div[data-type="children"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'children' })]; },
  addNodeView() { return ReactNodeViewRenderer(ChildrenView); },
  addCommands() { return { insertChildren: () => ({ commands }) => commands.insertContent({ type: this.name }) }; },
});

// ---------------- date ----------------
function DateView({ node, updateAttributes, editor }) {
  const { datetime } = node.attrs;
  if (!editor.isEditable) return <NodeViewWrapper as="span" className="doc-date"><time dateTime={datetime}>{formatDate(datetime) || datetime}</time></NodeViewWrapper>;
  return (
    <NodeViewWrapper as="span" className="doc-date editable">
      <DatePicker value={datetime} clearable={false} aria-label={tr("Date")} onChange={(e) => e.target.value && updateAttributes({ datetime: e.target.value })} />
    </NodeViewWrapper>
  );
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const DateNode = Node.create({
  name: 'date',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { datetime: { default: today(), parseHTML: (el) => (el.getAttribute('datetime') || '').slice(0, 10) || today(), renderHTML: (a) => ({ datetime: a.datetime }) } };
  },
  parseHTML() { return [{ tag: 'time' }]; },
  renderHTML({ node, HTMLAttributes }) { return ['time', HTMLAttributes, node.attrs.datetime]; },
  renderText: ({ node }) => node.attrs.datetime,
  addNodeView() { return ReactNodeViewRenderer(DateView); },
  addCommands() { return { insertDate: () => ({ commands }) => commands.insertContent([{ type: this.name, attrs: { datetime: today() } }, { type: 'text', text: ' ' }]) }; },
});

// ---------------- images (files stored on the page) ----------------
const SIZES = [['small', 'S'], ['medium', 'M'], ['large', 'L'], ['full', tr("Full")]];
function ImageView({ node, updateAttributes, editor, selected, deleteNode }) {
  const url = useAuthSrc(node.attrs.src);
  const size = node.attrs.width || 'large';
  return (
    <NodeViewWrapper className={`doc-image size-${size}${selected ? ' selected' : ''}`} data-drag-handle="">
      {url ? <img src={url} alt={node.attrs.alt ?? ''} draggable={false} /> : <div className="doc-image-loading">{tr("Loading image…")}</div>}
      {editor.isEditable && selected && (
        <span className="node-tools" contentEditable={false}>
          {SIZES.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={size === id} onClick={() => updateAttributes({ width: id })} title={tr("{0} width", [label])}>{label}</button>
          ))}
          <button type="button" title={tr("Alternative text")} onClick={() => {
            const alt = window.prompt(tr("Describe the image for people who can't see it"), node.attrs.alt ?? '');
            if (alt != null) updateAttributes({ alt });
          }}>{tr("Alt")}</button>
          <button type="button" aria-label={tr("Remove image")} onClick={deleteNode}><Trash2 size={14} /></button>
        </span>
      )}
    </NodeViewWrapper>
  );
}
export const DocImage = Image.extend({
  draggable: true,
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null, parseHTML: (el) => el.getAttribute('data-width'), renderHTML: (a) => (a.width ? { 'data-width': a.width } : {}) },
    };
  },
  addNodeView() { return ReactNodeViewRenderer(ImageView); },
}).configure({ inline: false, allowBase64: false });

// ---------------- code blocks ----------------
export const lowlight = createLowlight(common);
const LANGS = ['plaintext', 'bash', 'c', 'cpp', 'csharp', 'css', 'diff', 'go', 'graphql', 'java', 'javascript', 'json', 'kotlin', 'markdown', 'php', 'python', 'ruby', 'rust', 'scss', 'shell', 'sql', 'swift', 'typescript', 'xml', 'yaml'];
function CodeView({ node, updateAttributes, editor }) {
  const [copied, setCopied] = useState(false);
  const lang = node.attrs.language || 'plaintext';
  return (
    <NodeViewWrapper className="doc-code">
      <div className="doc-code-head" contentEditable={false}>
        {editor.isEditable ? (
          <Select value={lang} onChange={(e) => updateAttributes({ language: e.target.value === 'plaintext' ? null : e.target.value })} aria-label={tr("Code language")} searchable>
            {LANGS.map((l) => <option key={l} value={l}>{l === 'plaintext' ? tr("Plain text") : l}</option>)}
          </Select>
        ) : <span className="muted small">{lang === 'plaintext' ? '' : lang}</span>}
        <button type="button" className="icon-btn" aria-label={tr("Copy code")} title={tr("Copy")} onClick={() => {
          navigator.clipboard?.writeText(node.textContent).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
        }}>{copied ? <Check size={14} /> : <Copy size={14} />}</button>
      </div>
      <pre><NodeViewContent as="code" className={`hljs language-${lang}`} /></pre>
    </NodeViewWrapper>
  );
}
export const DocCodeBlock = CodeBlockLowlight.extend({
  addNodeView() { return ReactNodeViewRenderer(CodeView); },
}).configure({ lowlight, defaultLanguage: null });

// ---------------- inline comments (highlights on the text they're about) ----------------
export const commentsKey = new PluginKey('inlineComments');
function commentDecorations(doc, comments, active) {
  const decos = [];
  for (const c of comments) {
    if (!c.inline || c.inline.resolved) continue;
    const hits = findQuote(doc, c.inline.quote);
    const hit = hits[c.inline.index] ?? hits[0];
    if (hit) decos.push(Decoration.inline(hit.from, hit.to, { class: `inline-comment${active === c.id ? ' active' : ''}`, 'data-comment-id': c.id }));
  }
  return DecorationSet.create(doc, decos);
}
export const InlineComments = Extension.create({
  name: 'inlineComments',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: commentsKey,
      state: {
        init: () => ({ comments: [], active: null, deco: DecorationSet.empty }),
        apply(txn, prev, _old, state) {
          const meta = txn.getMeta(commentsKey);
          if (!meta && !txn.docChanged) return prev;
          const next = meta ? { ...prev, ...meta } : prev;
          return { ...next, deco: commentDecorations(state.doc, next.comments, next.active) };
        },
      },
      props: { decorations(state) { return commentsKey.getState(state).deco; } },
    })];
  },
});
export const showInlineComments = (editor, comments, active = null) => {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(editor.state.tr.setMeta(commentsKey, { comments, active }).setMeta('addToHistory', false));
};

