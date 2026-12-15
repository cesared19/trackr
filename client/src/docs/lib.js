// Small helpers shared by the Docs pages and editor.
import { useEffect, useState } from 'react';
import { api } from '../api.js';

export const pagePath = (spaceKey, id, title) => `/wiki/spaces/${spaceKey}/pages/${id}${title ? `/${encodeURIComponent(title.replace(/\s+/g, '+'))}` : ''}`;
export const editPath = (spaceKey, id) => `/wiki/spaces/${spaceKey}/pages/edit-v2/${id}`;
export const spacePath = (key) => `/wiki/spaces/${key}/overview`;
/** Where a page or blog post (as the API serializes them) is read. */
export const contentPath = (p, spaceKey = p.spaceKey) => (p.type === 'blogpost' ? `/wiki/spaces/${spaceKey}/blog/${p.id}` : pagePath(spaceKey, p.id, p.title));

/** A tiny store for a suggestion popup (slash commands, mentions): TipTap calls render(); React reads the state. */
export function createSuggestionStore() {
  let state = null;
  const subs = new Set();
  const set = (s) => { state = s; subs.forEach((f) => f()); };
  return {
    get: () => state,
    subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    choose: (i) => { const s = state; const item = s?.items[i]; if (item) s.command(item); },
    hover: (i) => state && set({ ...state, selected: i }),
    render: () => ({
      onStart: (p) => set({ items: p.items, command: p.command, rect: p.clientRect, selected: 0, query: p.query }),
      onUpdate: (p) => set({ items: p.items, command: p.command, rect: p.clientRect, selected: 0, query: p.query }),
      onKeyDown: ({ event }) => {
        const s = state;
        if (!s) return false;
        if (event.key === 'Escape') { set(null); return true; }
        if (!s.items.length) return false;
        if (event.key === 'ArrowDown') { set({ ...s, selected: (s.selected + 1) % s.items.length }); return true; }
        if (event.key === 'ArrowUp') { set({ ...s, selected: (s.selected - 1 + s.items.length) % s.items.length }); return true; }
        if (event.key === 'Enter' || event.key === 'Tab') { s.command(s.items[s.selected]); return true; }
        return false;
      },
      onExit: () => set(null),
    }),
  };
}

// ---- Trackr issues, cached for a short while (chips and tables on a page ask for the same ones) ----
const issueCache = new Map();
export function loadIssue(key) {
  const hit = issueCache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.promise;
  const promise = api.issue(key);
  issueCache.set(key, { at: Date.now(), promise });
  promise.catch(() => issueCache.delete(key));
  return promise;
}
export function useIssue(key) {
  const [state, setState] = useState({ issue: null, error: null });
  useEffect(() => {
    let live = true;
    if (!key) return undefined;
    loadIssue(key).then((issue) => live && setState({ issue, error: null })).catch((error) => live && setState({ issue: null, error }));
    return () => { live = false; };
  }, [key]);
  return state;
}

// ---- files behind the auth header (images on pages) ----
const blobCache = new Map();
export function authBlobUrl(src) {
  if (!src || !src.startsWith('/rest/')) return Promise.resolve(src);
  if (!blobCache.has(src)) {
    const p = api.attachmentBlob(src).then((b) => URL.createObjectURL(b));
    p.catch(() => blobCache.delete(src));
    blobCache.set(src, p);
  }
  return blobCache.get(src);
}
/** Forget cached files of a page (after a new version of a file is uploaded). */
export function forgetBlobs(prefix) { for (const k of blobCache.keys()) if (k.startsWith(prefix)) blobCache.delete(k); }
export function useAuthSrc(src) {
  const [url, setUrl] = useState(src?.startsWith('/rest/') ? null : src);
  useEffect(() => {
    let live = true;
    authBlobUrl(src).then((u) => live && setUrl(u)).catch(() => live && setUrl(null));
    return () => { live = false; };
  }, [src]);
  return url;
}

/**
 * Every place `quote` appears in the document, inside one text block at a time, as { from, to } positions.
 * Inline comments find their text this way (the n-th place it appears).
 */
export function findQuote(doc, quote) {
  const out = [];
  if (!quote) return out;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = '';
    node.forEach((child) => { text += child.isText ? child.text : '￼'.repeat(child.nodeSize); });
    let i = text.indexOf(quote);
    while (i !== -1) {
      out.push({ from: pos + 1 + i, to: pos + 1 + i + quote.length });
      i = text.indexOf(quote, i + 1);
    }
    return false;
  });
  return out;
}

// ---- export ----
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function exportHtml(page, bodyHtml) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(page.title)}</title><style>
body{font:15px/1.6 -apple-system,Segoe UI,Roboto,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;color:#1f2633}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 10px;vertical-align:top}th{background:#f4f5f7}
pre{background:#f4f5f7;padding:12px;border-radius:6px;overflow:auto}code{font-family:Menlo,monospace}
[data-type=panel]{border-radius:6px;padding:8px 14px;margin:12px 0;background:#e9f2ff}[data-panel=warning]{background:#fff7d6}[data-panel=error]{background:#ffeceb}[data-panel=success]{background:#dcfff1}[data-panel=note]{background:#f3f0ff}
[data-type=status]{font-size:11px;font-weight:700;text-transform:uppercase;padding:1px 6px;border-radius:3px;background:#dfe1e6}
img{max-width:100%}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:14px;color:#555}
</style></head><body><h1>${esc(page.emoji ? `${page.emoji} ` : '')}${esc(page.title)}</h1>${bodyHtml}</body></html>`;
}

/** Page HTML as Markdown (GitHub flavour): headings, lists, tasks, tables, code, quotes, links, images, panels as quotes. */
export function htmlToMarkdown(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const inline = (n) => [...n.childNodes].map(inl).join('');
  function inl(n) {
    if (n.nodeType === 3) return n.textContent.replace(/([*_`[\]])/g, '\\$1');
    if (n.nodeType !== 1) return '';
    const t = n.tagName.toLowerCase();
    const inner = inline(n);
    if (t === 'strong' || t === 'b') return inner.trim() ? `**${inner}**` : inner;
    if (t === 'em' || t === 'i') return inner.trim() ? `_${inner}_` : inner;
    if (t === 's' || t === 'del' || t === 'strike') return `~~${inner}~~`;
    if (t === 'code') return `\`${n.textContent}\``;
    if (t === 'a') return `[${inner}](${n.getAttribute('href')})`;
    if (t === 'img') return `![${n.getAttribute('alt') ?? ''}](${n.getAttribute('src')})`;
    if (t === 'br') return '  \n';
    if (n.dataset.type === 'status') return `**[${n.textContent}]**`;
    if (n.dataset.type === 'issue') return n.dataset.key;
    if (t === 'input') return '';
    return inner;
  }
  const blocks = (n, depth = 0) => [...n.childNodes].map((c) => block(c, depth)).filter((s) => s !== '').join('\n\n');
  function list(n, depth, ordered) {
    return [...n.children].map((li, i) => {
      const task = li.dataset.type === 'taskItem';
      const mark = task ? `- [${li.dataset.checked === 'true' ? 'x' : ' '}] ` : ordered ? `${i + 1}. ` : '- ';
      const parts = [...li.childNodes].filter((c) => !(c.nodeType === 1 && c.tagName === 'LABEL'));
      const text = parts.map((c) => {
        if (c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName)) return `\n${list(c, depth + 1, c.tagName === 'OL')}`;
        if (c.nodeType === 1 && c.tagName === 'DIV') return [...c.childNodes].map((x) => (x.nodeType === 1 && /^(UL|OL)$/.test(x.tagName) ? `\n${list(x, depth + 1, x.tagName === 'OL')}` : inl(x))).join(' ');
        return inl(c);
      }).join(' ').trim();
      return `${'  '.repeat(depth)}${mark}${text}`;
    }).join('\n');
  }
  function block(n, depth) {
    if (n.nodeType === 3) return n.textContent.trim() ? n.textContent : '';
    if (n.nodeType !== 1) return '';
    const t = n.tagName.toLowerCase();
    if (/^h[1-6]$/.test(t)) return `${'#'.repeat(Number(t[1]))} ${inline(n).trim()}`;
    if (t === 'p') return inline(n).trim();
    if (t === 'ul' || t === 'ol') return list(n, depth, t === 'ol');
    if (t === 'pre') return `\`\`\`${(n.querySelector('code')?.className.match(/language-(\S+)/) ?? [])[1] ?? ''}\n${n.textContent.replace(/\n$/, '')}\n\`\`\``;
    if (t === 'blockquote') return blocks(n).split('\n').map((l) => `> ${l}`).join('\n');
    if (t === 'hr') return '---';
    if (t === 'table') {
      const rows = [...n.querySelectorAll('tr')].map((r) => [...r.children].map((c) => inline(c).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim()));
      if (!rows.length) return '';
      const w = Math.max(...rows.map((r) => r.length));
      const line = (r) => `| ${Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ')} |`;
      return [line(rows[0]), `|${' --- |'.repeat(w)}`, ...rows.slice(1).map(line)].join('\n');
    }
    if (n.dataset.type === 'panel') return blocks(n).split('\n').map((l) => `> ${l}`).join('\n');
    if (n.dataset.type === 'jql') return `_Issues: ${n.dataset.jql}_`;
    if (n.dataset.type === 'toc' || n.dataset.type === 'children') return '';
    if (t === 'details') return `**${n.querySelector('summary')?.textContent ?? ''}**\n\n${blocks(n.querySelector('[data-type=detailsContent]') ?? n)}`;
    if (t === 'img') return inl(n);
    return blocks(n, depth);
  }
  return `${blocks(doc.body).replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

export function downloadText(filename, text, type) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export const fileSafe = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120) || 'page';

// ---- word diff for page history ----
const tokens = (s) => s.match(/\s+|[^\s]+/g) ?? [];
/** Differences between two texts as [{ op: '=' | '+' | '-', text }], by words (LCS; long texts fall back to lines). */
export function diffText(a, b) {
  let x = tokens(a), y = tokens(b);
  if (x.length * y.length > 4e6) { x = a.split(/(?<=\n)/); y = b.split(/(?<=\n)/); }
  // trim common start and end
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const xa = x.slice(s, x.length - e), ya = y.slice(s, y.length - e);
  const n = xa.length, m = ya.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = xa[i] === ya[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  const push = (op, text) => { const last = out[out.length - 1]; if (last?.op === op) last.text += text; else out.push({ op, text }); };
  if (s) push('=', x.slice(0, s).join(''));
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (xa[i] === ya[j]) { push('=', xa[i]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) { push('-', xa[i]); i++; } else { push('+', ya[j]); j++; }
  }
  while (i < n) push('-', xa[i++]);
  while (j < m) push('+', ya[j++]);
  if (e) push('=', x.slice(x.length - e).join(''));
  return out;
}
/** Page HTML as text with one line per block, for diffs. */
export function htmlText(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,tr,pre,blockquote,div,summary').forEach((el) => el.append('\n'));
  doc.querySelectorAll('td,th').forEach((el) => el.append(' | '));
  doc.querySelectorAll('img').forEach((el) => el.replaceWith(`[image ${el.getAttribute('alt') || decodeURIComponent(el.getAttribute('src')?.split('/').pop() ?? '')}]`));
  return doc.body.textContent.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export const EMOJIS = ['📄', '📘', '📗', '📕', '📒', '📝', '📌', '📎', '📊', '📈', '🗂️', '🗓️', '✅', '☑️', '❗', '❓', '💡', '🔥', '🚀', '🎯', '🧭', '🛠️', '⚙️', '🔒', '🔑', '🧪', '🐞', '🧩', '🏗️', '🏁', '🎉', '👋', '🤝', '👥', '🗣️', '📣', '💬', '🧠', '📚', '🌍', '⭐', '❤️', '⚡', '🌱', '🍀', '☕', '🏠', '🧾'];
