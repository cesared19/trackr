// The Docs editor (and viewer: the same document, read-only), built on TipTap.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TextAlign } from '@tiptap/extension-text-align';
import { Highlight } from '@tiptap/extension-highlight';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { Mention } from '@tiptap/extension-mention';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { Placeholder } from '@tiptap/extensions';
import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret';
import Suggestion from '@tiptap/suggestion';
import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, CalendarDays, ChevronRight, Code, Columns3, FileCode2, Heading1, Heading2, Heading3,
  Highlighter, Image as ImageIcon, Info, Italic, Link2, List, ListChecks, ListOrdered, ListTree, Minus, Plus, Quote, Redo2, Rows3,
  SquareCheckBig, Strikethrough, Table, TableOfContents, Tag, Trash2, Underline, Undo2, FolderTree, Ticket,
} from 'lucide-react';
import { useApp } from '../App.jsx';
import { Avatar } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import Popover from './Popover.jsx';
import { createSuggestionStore } from './lib.js';
import {
  Children, DateNode, DocCodeBlock, DocContext, DocImage, InlineComments, IssueChip, JqlTable, PANELS, Panel, Status, Toc,
} from './nodes.jsx';
import { tr } from '../i18n.js';

// ---------------- what "/" offers ----------------
export const BLOCKS = [
  { id: 'h1', get title() { return tr('Heading 1'); }, keys: 'title big', Icon: Heading1, run: (c) => c.setNode('heading', { level: 1 }) },
  { id: 'h2', get title() { return tr('Heading 2'); }, keys: 'subtitle', Icon: Heading2, run: (c) => c.setNode('heading', { level: 2 }) },
  { id: 'h3', get title() { return tr('Heading 3'); }, keys: '', Icon: Heading3, run: (c) => c.setNode('heading', { level: 3 }) },
  { id: 'bullets', get title() { return tr('Bulleted list'); }, keys: 'ul unordered', Icon: List, run: (c) => c.toggleBulletList() },
  { id: 'numbers', get title() { return tr('Numbered list'); }, keys: 'ol ordered', Icon: ListOrdered, run: (c) => c.toggleOrderedList() },
  { id: 'tasks', get title() { return tr('Action items'); }, keys: 'task todo checklist checkbox', Icon: ListChecks, run: (c) => c.toggleTaskList() },
  { id: 'table', get title() { return tr('Table'); }, keys: 'grid', Icon: Table, run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  ...PANELS.map((p) => ({ id: `panel-${p.id}`, get title() { return tr("{0} panel", [p.label]); }, keys: 'panel callout', Icon: p.Icon, run: (c) => c.setPanel(p.id) })),
  { id: 'status', get title() { return tr('Status'); }, keys: 'lozenge badge', Icon: Tag, run: (c) => c.insertStatus({ color: 'blue', text: '' }) },
  { id: 'date', get title() { return tr('Date'); }, keys: 'today calendar', Icon: CalendarDays, run: (c) => c.insertDate() },
  { id: 'issue', get title() { return tr('Trackr issue'); }, keys: 'jira ticket link', Icon: Ticket, action: 'issue' },
  { id: 'jql', get title() { return tr('Trackr issue list'); }, keys: 'jql jira table query filter', Icon: ListTree, action: 'jql' },
  { id: 'mention', get title() { return tr('Mention someone'); }, keys: 'user person @', Icon: Plus, run: (c) => c.insertContent('@') },
  { id: 'image', get title() { return tr('Image or file'); }, keys: 'picture upload attachment photo', Icon: ImageIcon, action: 'file' },
  { id: 'code', get title() { return tr('Code snippet'); }, keys: 'pre', Icon: FileCode2, run: (c) => c.toggleCodeBlock() },
  { id: 'quote', get title() { return tr('Quote'); }, keys: 'blockquote', Icon: Quote, run: (c) => c.toggleBlockquote() },
  { id: 'expand', get title() { return tr('Expand'); }, keys: 'details collapse toggle', Icon: ChevronRight, run: (c) => c.setDetails() },
  { id: 'divider', get title() { return tr('Divider'); }, keys: 'hr rule line', Icon: Minus, run: (c) => c.setHorizontalRule() },
  { id: 'toc', get title() { return tr('Table of contents'); }, keys: 'toc headings', Icon: TableOfContents, run: (c) => c.insertToc() },
  { id: 'children', get title() { return tr('Child pages'); }, keys: 'children subpages tree', Icon: FolderTree, run: (c) => c.insertChildren() },
];
/** Runs a block from the menu, removing the typed "/query" first when there is one. */
export function runBlock(editor, item, range) {
  let chain = editor.chain().focus();
  if (range) chain = chain.deleteRange(range);
  if (item.action) { chain.run(); editor.storage.docContext.actions[item.action]?.(); return; }
  item.run(chain).run();
}
const matches = (item, q) => !q || `${item.title} ${item.keys}`.toLowerCase().includes(q.toLowerCase());

const slashKey = new PluginKey('slash');
const SlashCommands = Extension.create({
  name: 'slashCommands',
  addOptions() { return { store: null }; },
  addProseMirrorPlugins() {
    return [Suggestion({
      editor: this.editor,
      pluginKey: slashKey,
      char: '/',
      allowSpaces: false,
      startOfLine: false,
      items: ({ query }) => BLOCKS.filter((b) => matches(b, query)).slice(0, 12),
      command: ({ editor, range, props }) => runBlock(editor, props, range),
      render: () => this.options.store.render(),
    })];
  },
});

/** The popup next to the caret for "/" and "@". */
function SuggestionPopup({ store, renderItem, label }) {
  const s = useSyncExternalStore(store.subscribe, store.get);
  const list = useRef(null);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [s?.selected]);
  if (!s) return null;
  const r = s.rect?.();
  if (!r) return null;
  const below = window.innerHeight - r.bottom;
  const style = below < 260 && r.top > below ? { left: r.left, bottom: window.innerHeight - r.top + 6 } : { left: r.left, top: r.bottom + 6 };
  return createPortal(
    <div ref={list} className="labels-menu suggest-menu" role="listbox" aria-label={label} style={{ position: 'fixed', ...style, left: Math.min(style.left, window.innerWidth - 290) }}>
      {s.items.length ? s.items.map((item, i) => (
        <button key={item.id ?? item.accountId ?? i} type="button" role="option" aria-selected={i === s.selected} className={`menu-item${i === s.selected ? ' active' : ''}`}
          onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => store.hover(i)} onClick={() => store.choose(i)}>
          {renderItem(item)}
        </button>
      )) : <div className="muted small" style={{ padding: 8 }}>{tr("Nothing matches")}</div>}
    </div>,
    document.body,
  );
}

/** Another person's cursor. The name is drawn by CSS (::after), so your own cursor can't wander into it with the arrow keys. */
function renderCaret(u) {
  const caret = document.createElement('span');
  caret.className = 'collaboration-carets__caret';
  caret.setAttribute('contenteditable', 'false');
  caret.setAttribute('data-name', u.name ?? '');
  caret.style.setProperty('--caret', u.color ?? '#0052cc');
  caret.append(document.createTextNode('\u2060'));
  return caret;
}

/**
 * The editor. `content` is the page HTML (read once; later changes go through `editor.commands.setContent`).
 * `context` = { pageId, spaceKey, actions: { issue, jql, file } } for the blocks that need the page or a dialog.
 * `collab` = { doc, provider, user: { name, color } } edits a shared Yjs document instead (live co-editing): the
 * content then comes from it, undo only takes back your own changes, and the others' cursors show.
 */
export function useDocEditor({ content, collab, editable, onUpdate, onTaskToggle, context, placeholder = 'Type / to add tables, panels, issues and more, or @ to mention someone' }) {
  const { users } = useApp();
  const usersRef = useRef(users);
  usersRef.current = users;
  const slash = useMemo(createSuggestionStore, []);
  const mention = useMemo(createSuggestionStore, []);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const onTaskRef = useRef(onTaskToggle);
  onTaskRef.current = onTaskToggle;
  const editor = useEditor({
    editable,
    content: collab ? undefined : content,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        ...(collab ? { undoRedo: false } : {}),
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: { openOnClick: !editable, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } },
      }),
      DocContext,
      TableKit.configure({ table: { resizable: false } }),
      TaskList,
      // ticking an action item while reading: allowed when the page view says so (it saves the page)
      TaskItem.configure({ nested: true, onReadOnlyChecked: (node, checked) => onTaskRef.current?.(node, checked) ?? false }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight.configure({ multicolor: true }),
      TextStyle,
      Color,
      Details.configure({ persist: false, HTMLAttributes: { class: 'doc-details' } }),
      DetailsSummary,
      DetailsContent,
      Panel, Status, IssueChip, JqlTable, Toc, Children, DateNode, DocImage, DocCodeBlock, InlineComments,
      Mention.configure({
        HTMLAttributes: { class: 'mention' },
        suggestion: {
          items: ({ query }) => usersRef.current.filter((u) => u.active !== false && `${u.displayName} ${u.emailAddress ?? ''}`.toLowerCase().includes(query.toLowerCase())).slice(0, 8)
            .map((u) => ({ ...u, id: u.accountId, label: u.displayName })),
          render: () => mention.render(),
        },
      }),
      SlashCommands.configure({ store: slash }),
      Placeholder.configure({ placeholder: ({ node }) => (node.type.name === 'paragraph' ? placeholder : node.type.name === 'heading' ? 'Heading' : '') }),
      ...(collab ? [
        Collaboration.configure({ document: collab.doc, field: 'default' }),
        CollaborationCaret.configure({ provider: collab.provider, user: collab.user, render: renderCaret }),
      ] : []),
    ],
    onUpdate: ({ editor: e }) => onUpdateRef.current?.(e),
  }, []);
  if (editor && context) Object.assign(editor.storage.docContext, context);
  useEffect(() => { if (editor && editor.isEditable !== editable) editor.setEditable(editable); }, [editor, editable]);
  const popups = (
    <>
      <SuggestionPopup store={slash} label={tr("Insert")} renderItem={(b) => <><span className="suggest-icon"><b.Icon size={16} /></span>{b.title}</>} />
      <SuggestionPopup store={mention} label={tr("People")} renderItem={(u) => <><Avatar user={u} size={20} /> {u.displayName}</>} />
    </>
  );
  return { editor, popups };
}

export function DocContent({ editor, className = '' }) {
  return <EditorContent editor={editor} className={`doc-content ${className}`} />;
}

// ---------------- toolbar ----------------
const TEXT_COLORS = [null, '#c9372c', '#e56910', '#b38600', '#216e4e', '#0c66e4', '#4c3fd1', '#6b6e82'];
const HIGHLIGHTS = [null, '#fff3a3', '#ffd5d2', '#d3f1a7', '#c6e4ff', '#e3d9ff'];

function TB({ on, label, active, disabled, children }) {
  return (
    <button type="button" className={`tb-btn${active ? ' active' : ''}`} aria-label={label} title={label} aria-pressed={active ?? undefined}
      disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={on}>{children}</button>
  );
}

function LinkButton({ editor, active }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState('');
  const save = () => {
    const url = href.trim();
    const chain = editor.chain().focus().extendMarkRange('link');
    if (!url) chain.unsetLink().run();
    else {
      const full = /^(https?:|mailto:|\/)/i.test(url) ? url : `https://${url}`;
      if (editor.state.selection.empty && !active) chain.insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: full } }] }).run();
      else chain.setLink({ href: full }).run();
    }
    setOpen(false);
  };
  return (
    <>
      <span ref={ref}><TB label={tr("Link (Ctrl+K)")} active={active} on={() => { setHref(editor.getAttributes('link').href ?? ''); setOpen(true); }}><Link2 size={16} /></TB></span>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={300} label={tr("Link")}>
        <form className="doc-pop-pad" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <input className="input" autoFocus value={href} onChange={(e) => setHref(e.target.value)} placeholder={tr("Paste a link")} aria-label={tr("Link address")} />
          <div className="btn-row">
            <button className="btn btn-primary" type="submit">{href ? tr("Apply") : tr("Remove link")}</button>
            {active && <button className="btn btn-subtle" type="button" onClick={() => { editor.chain().focus().extendMarkRange('link').unsetLink().run(); setOpen(false); }}>{tr("Remove")}</button>}
          </div>
        </form>
      </Popover>
    </>
  );
}

function ColorButton({ editor, kind }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const colors = kind === 'text' ? TEXT_COLORS : HIGHLIGHTS;
  const apply = (c) => {
    const chain = editor.chain().focus();
    if (kind === 'text') (c ? chain.setColor(c) : chain.unsetColor()).run();
    else (c ? chain.setHighlight({ color: c }) : chain.unsetHighlight()).run();
    setOpen(false);
  };
  return (
    <>
      <span ref={ref}>
        <TB label={kind === 'text' ? tr("Text colour") : tr("Highlight")} on={() => setOpen((o) => !o)}>
          {kind === 'text' ? <Baseline size={16} /> : <Highlighter size={16} />}
        </TB>
      </span>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={200} label={kind === 'text' ? tr("Text colour") : tr("Highlight")}>
        <div className="swatches doc-pop-pad">
          {colors.map((c) => (
            <button key={c ?? 'none'} type="button" className="swatch" aria-label={c ?? tr("Default")} title={c ?? tr("Default")}
              style={{ background: c ? (kind === 'text' ? 'var(--surface)' : c) : 'var(--surface)', color: kind === 'text' ? (c ?? 'var(--text)') : 'var(--text)' }}
              onMouseDown={(e) => e.preventDefault()} onClick={() => apply(c)}>{kind === 'text' ? 'A' : c ? '' : '⌀'}</button>
          ))}
        </div>
      </Popover>
    </>
  );
}

function InsertMenu({ editor }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const items = BLOCKS.filter((b) => matches(b, q));
  return (
    <>
      <span ref={ref}><TB label={tr("Insert elements")} on={() => { setQ(''); setOpen((o) => !o); }}><Plus size={16} /> <span className="tb-text">{tr("Insert")}</span></TB></span>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={260} label={tr("Insert")}>
        <div className="select-search"><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search")} aria-label={tr("Search elements")}
          onKeyDown={(e) => { if (e.key === 'Enter' && items[0]) { e.preventDefault(); setOpen(false); runBlock(editor, items[0]); } }} /></div>
        {items.map((b) => (
          <button key={b.id} type="button" className="menu-item" onClick={() => { setOpen(false); runBlock(editor, b); }}>
            <span className="suggest-icon"><b.Icon size={16} /></span>{b.title}
          </button>
        ))}
      </Popover>
    </>
  );
}

export function Toolbar({ editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'), code: e.isActive('code'),
      link: e.isActive('link'), bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'),
      table: e.isActive('table'), quote: e.isActive('blockquote'),
      style: e.isActive('heading', { level: 1 }) ? 'h1' : e.isActive('heading', { level: 2 }) ? 'h2' : e.isActive('heading', { level: 3 }) ? 'h3'
        : e.isActive('heading', { level: 4 }) ? 'h4' : e.isActive('codeBlock') ? 'code' : 'p',
      align: ['center', 'right'].find((a) => e.isActive({ textAlign: a })) ?? 'left',
      canUndo: e.can().undo(), canRedo: e.can().redo(),
    }),
  });
  if (!s) return null;
  const c = () => editor.chain().focus();
  const setStyle = (v) => {
    if (v === 'p') c().setParagraph().run();
    else if (v === 'code') c().toggleCodeBlock().run();
    else c().setHeading({ level: Number(v[1]) }).run();
  };
  return (
    <div className="doc-toolbar" role="toolbar" aria-label={tr("Formatting")}>
      <TB label={tr("Undo")} on={() => c().undo().run()} disabled={!s.canUndo}><Undo2 size={16} /></TB>
      <TB label={tr("Redo")} on={() => c().redo().run()} disabled={!s.canRedo}><Redo2 size={16} /></TB>
      <span className="tb-sep" />
      <Select className="tb-select" value={s.style} onChange={(e) => setStyle(e.target.value)} aria-label={tr("Text style")} menuWidth={180}>
        <option value="p">{tr("Normal text")}</option>
        <option value="h1">{tr("Heading 1")}</option>
        <option value="h2">{tr("Heading 2")}</option>
        <option value="h3">{tr("Heading 3")}</option>
        <option value="h4">{tr("Heading 4")}</option>
        <option value="code">{tr("Code snippet")}</option>
      </Select>
      <span className="tb-sep" />
      <TB label={tr("Bold (Ctrl+B)")} active={s.bold} on={() => c().toggleBold().run()}><Bold size={16} /></TB>
      <TB label={tr("Italic (Ctrl+I)")} active={s.italic} on={() => c().toggleItalic().run()}><Italic size={16} /></TB>
      <TB label={tr("Underline (Ctrl+U)")} active={s.underline} on={() => c().toggleUnderline().run()}><Underline size={16} /></TB>
      <TB label={tr("Strikethrough")} active={s.strike} on={() => c().toggleStrike().run()}><Strikethrough size={16} /></TB>
      <TB label={tr("Inline code")} active={s.code} on={() => c().toggleCode().run()}><Code size={16} /></TB>
      <ColorButton editor={editor} kind="text" />
      <ColorButton editor={editor} kind="highlight" />
      <span className="tb-sep" />
      <TB label={tr("Bulleted list")} active={s.bullet} on={() => c().toggleBulletList().run()}><List size={16} /></TB>
      <TB label={tr("Numbered list")} active={s.ordered} on={() => c().toggleOrderedList().run()}><ListOrdered size={16} /></TB>
      <TB label={tr("Action items")} active={s.task} on={() => c().toggleTaskList().run()}><SquareCheckBig size={16} /></TB>
      <TB label={tr("Align left")} active={s.align === 'left'} on={() => c().setTextAlign('left').run()}><AlignLeft size={16} /></TB>
      <TB label={tr("Align centre")} active={s.align === 'center'} on={() => c().setTextAlign('center').run()}><AlignCenter size={16} /></TB>
      <TB label={tr("Align right")} active={s.align === 'right'} on={() => c().setTextAlign('right').run()}><AlignRight size={16} /></TB>
      <span className="tb-sep" />
      <LinkButton editor={editor} active={s.link} />
      <TB label={tr("Info panel")} on={() => c().setPanel('info').run()}><Info size={16} /></TB>
      <TB label={tr("Table")} active={s.table} on={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table size={16} /></TB>
      <TB label={tr("Image or file")} on={() => editor.storage.docContext.actions.file?.()}><ImageIcon size={16} /></TB>
      <TB label={tr("Trackr issue")} on={() => editor.storage.docContext.actions.issue?.()}><Ticket size={16} /></TB>
      <InsertMenu editor={editor} />
      {s.table && (
        <span className="tb-group" aria-label={tr("Table")}>
          <span className="tb-sep" />
          <TB label={tr("Add row below")} on={() => c().addRowAfter().run()}><Rows3 size={16} /></TB>
          <TB label={tr("Add column right")} on={() => c().addColumnAfter().run()}><Columns3 size={16} /></TB>
          <TB label={tr("Delete row")} on={() => c().deleteRow().run()}><span className="tb-text">{tr("−Row")}</span></TB>
          <TB label={tr("Delete column")} on={() => c().deleteColumn().run()}><span className="tb-text">{tr("−Col")}</span></TB>
          <TB label={tr("Header row")} on={() => c().toggleHeaderRow().run()}><span className="tb-text">{tr("Header")}</span></TB>
          <TB label={tr("Delete table")} on={() => c().deleteTable().run()}><Trash2 size={16} /></TB>
        </span>
      )}
    </div>
  );
}
