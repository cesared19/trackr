// Page bodies for Docs: one safe HTML format, read and written as Confluence's "storage format" too.
//
// Trackr keeps a page as HTML from its editor. Custom blocks are plain elements with data-type:
//   panel   <div data-type="panel" data-panel="info|note|success|warning|error">…</div>
//   status  <span data-type="status" data-color="grey|blue|green|yellow|red|purple">TEXT</span>
//   issue   <span data-type="issue" data-key="KEY-1">KEY-1</span>        (a live Trackr issue)
//   jql     <div data-type="jql" data-jql="project = KEY" data-max="20"></div>  (a live issue table)
//   toc     <div data-type="toc"></div>      children <div data-type="children"></div>
//   mention <span data-type="mention" data-id="accountId" data-label="Name">@Name</span>
//   date    <time datetime="2026-12-10">…</time>
//   expand  <details><summary>Title</summary><div data-type="detailsContent">…</div></details>
//   tasks   <ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked></label><div>…</div></li></ul>
//   files   <img src="/rest/docs/1.0/pages/ID/files/NAME">  (always the latest file of that name on the page)
// Confluence's storage format (ac:structured-macro, ac:image, ri:attachment…) is turned into these when it comes in
// through the Confluence-compatible API, and back again when that API is asked for body.storage.
import sanitizeHtml from 'sanitize-html';
import { parseDocument } from 'htmlparser2';
import render from 'dom-serializer';
import { CDATA, Element, Text } from 'domhandler';

export const fileUrl = (pageId, filename) => `/rest/docs/1.0/pages/${pageId}/files/${encodeURIComponent(filename)}`;
const FILE_URL = /^\/rest\/docs\/1\.0\/pages\/(\d+)\/files\/([^?#]+)/;

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)|var\(--[\w-]+\))$/i;
const SIZE = /^\d{1,4}(\.\d+)?(px|%|em|rem)$/;

const SANITIZE = {
  allowedTags: [
    'p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'code', 'pre', 'blockquote',
    'ul', 'ol', 'li', 'a', 'img', 'hr', 'span', 'div', 'mark', 'sub', 'sup', 'small', 'kbd',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col', 'caption',
    'details', 'summary', 'time', 'label', 'input', 'figure', 'figcaption',
  ],
  allowedAttributes: {
    '*': ['data-type', 'data-id', 'data-label', 'data-key', 'data-jql', 'data-max', 'data-columns', 'data-panel', 'data-color',
      'data-checked', 'data-filename', 'data-title', 'data-align', 'data-width', 'style', 'title'],
    a: ['href', 'target', 'rel', 'name'],
    img: ['src', 'alt', 'width', 'height'],
    th: ['colspan', 'rowspan', 'colwidth'],
    td: ['colspan', 'rowspan', 'colwidth'],
    col: ['span'],
    ol: ['start', 'type'],
    input: ['type', 'checked', 'disabled'],
    time: ['datetime'],
    code: ['class'],
    pre: ['class'],
    details: ['open'],
  },
  allowedClasses: { code: ['language-*'], pre: ['language-*'] },
  allowedStyles: {
    '*': {
      'text-align': [/^(left|right|center|justify)$/],
      color: [COLOR],
      'background-color': [COLOR],
      'min-width': [SIZE],
      width: [SIZE],
    },
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  transformTags: {
    // only checkboxes (task lists), never typing fields
    input: (tag, attribs) => (attribs.type === 'checkbox' ? { tagName: 'input', attribs } : { tagName: 'span', attribs: {} }),
    a: (tag, attribs) => ({ tagName: 'a', attribs: attribs.target === '_blank' ? { ...attribs, rel: 'noopener noreferrer nofollow' } : attribs }),
  },
};

/** Safe page HTML: what the editor (or any API client) sends, limited to what pages can show. */
export function sanitizeBody(html) {
  return sanitizeHtml(String(html ?? ''), SANITIZE);
}

// ---------- reading Confluence storage format ----------
const PANEL_FROM = { info: 'info', tip: 'success', note: 'warning', warning: 'error', panel: 'note' };
const PANEL_TO = { info: 'info', success: 'tip', warning: 'note', error: 'warning', note: 'panel' };
const STATUS_COLORS = ['grey', 'blue', 'green', 'yellow', 'red', 'purple'];
const EMOTICONS = { smile: '🙂', sad: '🙁', cheeky: '😛', laugh: '😀', wink: '😉', thumbs_up: '👍', thumbs_down: '👎', information: 'ℹ️', tick: '✅', cross: '❌', warning: '⚠️', plus: '➕', minus: '➖', question: '❓', light_on: '💡', light_off: '💡', yellow_star: '⭐', red_star: '⭐', green_star: '⭐', blue_star: '⭐', heart: '❤️', broken_heart: '💔' };

const el = (name, attribs = {}, children = []) => {
  const e = new Element(name, attribs, children);
  for (const c of children) c.parent = e;
  return e;
};
const text = (s) => new Text(String(s));
const kids = (node) => node.children ?? [];
const child = (node, name) => kids(node).find((c) => c.name === name);
const textOf = (node) => (node.type === 'text' || node.type === 'cdata' ? (node.data ?? kids(node).map(textOf).join('')) : kids(node).map(textOf).join(''));
const param = (macro, name) => {
  const p = kids(macro).find((c) => c.name === 'ac:parameter' && c.attribs['ac:name'] === name);
  return p ? textOf(p).trim() : '';
};

/**
 * Confluence storage format → Trackr page HTML. `pageId` places attachment images; `findPage(title, spaceKey)` gives
 * the id of a page linked by title (or null).
 */
export function fromStorage(xhtml, { pageId, findPage = () => null } = {}) {
  const src = String(xhtml ?? '');
  if (!/<(ac|ri):/i.test(src)) return src;
  const doc = parseDocument(src, { recognizeSelfClosing: true, recognizeCDATA: true });
  const convert = (node) => {
    if (node.type !== 'tag') return node.type === 'cdata' ? text(textOf(node)) : node;
    const name = node.name;
    const conv = () => kids(node).map(convert).flat();
    if (name === 'ac:structured-macro' || name === 'ac:macro') {
      const macro = node.attribs['ac:name'];
      const rich = child(node, 'ac:rich-text-body');
      const body = rich ? kids(rich).map(convert).flat() : [];
      switch (macro) {
        case 'info': case 'tip': case 'note': case 'warning': case 'panel':
          return el('div', { 'data-type': 'panel', 'data-panel': PANEL_FROM[macro] }, body.length ? body : [el('p')]);
        case 'status': {
          const colour = param(node, 'colour').toLowerCase();
          return el('span', { 'data-type': 'status', 'data-color': STATUS_COLORS.includes(colour) ? colour : 'grey' }, [text(param(node, 'title') || 'STATUS')]);
        }
        case 'jira': {
          const key = param(node, 'key');
          if (key) return el('span', { 'data-type': 'issue', 'data-key': key.toUpperCase() }, [text(key.toUpperCase())]);
          const jql = param(node, 'jqlQuery');
          return jql ? el('div', { 'data-type': 'jql', 'data-jql': jql, 'data-max': param(node, 'maximumIssues') || '20' }) : [];
        }
        case 'code': case 'noformat': {
          const lang = param(node, 'language');
          const plain = child(node, 'ac:plain-text-body');
          return el('pre', {}, [el('code', lang ? { class: `language-${lang.toLowerCase().replace(/[^a-z0-9+#-]/g, '')}` } : {}, [text(plain ? textOf(plain) : '')])]);
        }
        case 'expand':
          return el('details', {}, [el('summary', {}, [text(param(node, 'title') || 'Click here to expand…')]), el('div', { 'data-type': 'detailsContent' }, body.length ? body : [el('p')])]);
        case 'toc': return el('div', { 'data-type': 'toc' });
        case 'children': return el('div', { 'data-type': 'children' });
        default: return body; // unknown macro: keep what it holds
      }
    }
    if (name === 'ac:image') {
      const att = child(node, 'ri:attachment');
      const url = child(node, 'ri:url');
      const width = node.attribs['ac:width'];
      const s = att && pageId ? fileUrl(pageId, att.attribs['ri:filename']) : url?.attribs['ri:value'];
      if (!s) return [];
      return el('img', { src: s, alt: node.attribs['ac:alt'] ?? att?.attribs['ri:filename'] ?? '', ...(width ? { width } : {}) });
    }
    if (name === 'ac:link') {
      const page = child(node, 'ri:page');
      const user = child(node, 'ri:user');
      const att = child(node, 'ri:attachment');
      const label = child(node, 'ac:plain-text-link-body') ?? child(node, 'ac:link-body');
      const labelNodes = label ? (label.name === 'ac:link-body' ? kids(label).map(convert).flat() : [text(textOf(label))]) : null;
      if (user) {
        const id = user.attribs['ri:account-id'] ?? user.attribs['ri:userkey'];
        return el('span', { 'data-type': 'mention', 'data-id': String(id ?? '') }, [text(`@${labelNodes ? textOf(label) : 'user'}`)]);
      }
      if (page) {
        const title = page.attribs['ri:content-title'];
        const id = findPage(title, page.attribs['ri:space-key']);
        return el('a', { href: id ? `/wiki/pages/${id}` : '#' }, labelNodes ?? [text(title)]);
      }
      if (att && pageId) return el('a', { href: fileUrl(pageId, att.attribs['ri:filename']) }, labelNodes ?? [text(att.attribs['ri:filename'])]);
      return labelNodes ?? [];
    }
    if (name === 'ac:task-list') return el('ul', { 'data-type': 'taskList' }, kids(node).filter((c) => c.name === 'ac:task').map(convert).flat());
    if (name === 'ac:task') {
      const done = textOf(child(node, 'ac:task-status') ?? text('')).trim() === 'complete';
      const body = child(node, 'ac:task-body');
      return el('li', { 'data-type': 'taskItem', 'data-checked': String(done) }, [
        el('label', {}, [el('input', { type: 'checkbox', ...(done ? { checked: 'checked' } : {}) }), el('span')]),
        el('div', {}, [el('p', {}, body ? kids(body).map(convert).flat() : [])]),
      ]);
    }
    if (name === 'ac:emoticon') return text(EMOTICONS[node.attribs['ac:name']] ?? '');
    if (name === 'ac:placeholder' || name === 'ac:parameter') return [];
    if (name.startsWith('ac:') || name.startsWith('ri:')) return conv();
    const out = el(name, node.attribs, conv());
    return out;
  };
  const nodes = doc.children.map(convert).flat();
  return render(nodes, { encodeEntities: 'utf8' });
}

// ---------- writing Confluence storage format ----------
const attr = (node, a) => node.attribs?.[a];
const isType = (node, t) => node.type === 'tag' && attr(node, 'data-type') === t;
const macro = (name, params = {}, body = null, plain = null) => el('ac:structured-macro', { 'ac:name': name, 'ac:schema-version': '1' }, [
  ...Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => el('ac:parameter', { 'ac:name': k }, [text(v)])),
  ...(body ? [el('ac:rich-text-body', {}, body)] : []),
  ...(plain != null ? [el('ac:plain-text-body', {}, [new CDATA([text(plain)])])] : []),
]);

/** Trackr page HTML → Confluence storage format (XHTML with ac:/ri: elements), for API clients that read body.storage. */
export function toStorage(html) {
  const doc = parseDocument(String(html ?? ''));
  let task = 0;
  const convert = (node) => {
    if (node.type !== 'tag') return node;
    const conv = () => kids(node).map(convert).flat();
    if (isType(node, 'panel')) return macro(PANEL_TO[attr(node, 'data-panel')] ?? 'info', {}, conv());
    if (isType(node, 'status')) return macro('status', { title: textOf(node), colour: (attr(node, 'data-color') ?? 'grey').replace(/^./, (c) => c.toUpperCase()) });
    if (isType(node, 'issue')) return macro('jira', { key: attr(node, 'data-key') });
    if (isType(node, 'jql')) return macro('jira', { jqlQuery: attr(node, 'data-jql'), maximumIssues: attr(node, 'data-max') });
    if (isType(node, 'toc')) return macro('toc');
    if (isType(node, 'children')) return macro('children', { all: 'false' });
    if (isType(node, 'mention')) return el('ac:link', {}, [el('ri:user', { 'ri:account-id': attr(node, 'data-id') ?? '' })]);
    if (isType(node, 'taskList')) {
      return el('ac:task-list', {}, kids(node).filter((c) => isType(c, 'taskItem')).map((li) => {
        const body = kids(li).find((c) => c.name === 'div');
        const inner = body ? kids(body).flatMap((c) => (c.name === 'p' ? kids(c) : [c])).map(convert).flat() : [];
        return el('ac:task', {}, [
          el('ac:task-id', {}, [text(++task)]),
          el('ac:task-status', {}, [text(attr(li, 'data-checked') === 'true' ? 'complete' : 'incomplete')]),
          el('ac:task-body', {}, inner),
        ]);
      }));
    }
    if (node.name === 'details') {
      const summary = kids(node).find((c) => c.name === 'summary');
      const content = kids(node).find((c) => isType(c, 'detailsContent'));
      return macro('expand', { title: summary ? textOf(summary) : '' }, content ? kids(content).map(convert).flat() : []);
    }
    if (node.name === 'pre') {
      const code = kids(node).find((c) => c.name === 'code');
      const lang = /language-([\w+#-]+)/.exec(attr(code ?? node, 'class') ?? '')?.[1];
      return macro('code', { language: lang }, null, textOf(node));
    }
    if (node.name === 'img') {
      const src = attr(node, 'src') ?? '';
      const m = FILE_URL.exec(src);
      const a = { ...(attr(node, 'width') ? { 'ac:width': attr(node, 'width') } : {}), ...(attr(node, 'alt') ? { 'ac:alt': attr(node, 'alt') } : {}) };
      return el('ac:image', a, [m ? el('ri:attachment', { 'ri:filename': decodeURIComponent(m[2]) }) : el('ri:url', { 'ri:value': src })]);
    }
    const attribs = Object.fromEntries(Object.entries(node.attribs).filter(([k]) => !k.startsWith('data-')));
    return el(node.name, attribs, conv());
  };
  return render(doc.children.map(convert).flat(), { xmlMode: true, encodeEntities: 'utf8', selfClosingTags: true });
}

// ---------- reading a page ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** The words of a page, for search and excerpts. */
export function plainText(html) {
  return String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(p|div|h\d|li|tr|td|th|blockquote|pre|summary|details|table|ul|ol)\b[^>]*>|<br\s*\/?>/gi, ' \n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

export function excerpt(html, length = 240) {
  const t = plainText(html).replace(/\s+/g, ' ');
  return t.length > length ? `${t.slice(0, length).replace(/\s+\S*$/, '')}…` : t;
}

/** Issue keys a page refers to: its issue chips and keys typed in its text (checked against real issues by the caller). */
export function issueKeysIn(html) {
  const keys = new Set();
  for (const m of String(html ?? '').matchAll(/data-key="([A-Za-z][A-Za-z0-9]*-\d+)"/g)) keys.add(m[1].toUpperCase());
  for (const m of plainText(html).matchAll(/\b([A-Z][A-Z0-9]{0,9}-\d{1,7})\b/g)) keys.add(m[1]);
  return [...keys];
}

/** People mentioned in a page (account ids). */
export const mentionsIn = (html) => [...new Set([...String(html ?? '').matchAll(/data-type="mention"[^>]*?data-id="(\d+)"|data-id="(\d+)"[^>]*?data-type="mention"/g)].map((m) => m[1] ?? m[2]))];
