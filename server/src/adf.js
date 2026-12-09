// Atlassian Document Format (ADF) <-> Trackr's lightweight markup.
//
// Jira Cloud's REST API v3 sends and expects rich text (issue descriptions, comment bodies) as ADF JSON.
// Trackr stores plain text with a few markdown conventions (**bold**, `code`, "- " bullets, "1. " numbered
// items, "### " headings, [text](url) links, ``` code blocks), so tools written for Jira v3 can round-trip.

const textOf = (nodes = []) => nodes.map(inline).join('');

function inline(n) {
  if (!n || typeof n !== 'object') return '';
  switch (n.type) {
    case 'text': {
      let t = n.text ?? '';
      for (const m of n.marks ?? []) {
        if (m.type === 'strong') t = `**${t}**`;
        else if (m.type === 'code') t = `\`${t}\``;
        else if (m.type === 'link' && m.attrs?.href) t = t === m.attrs.href ? t : `[${t}](${m.attrs.href})`;
      }
      return t;
    }
    case 'hardBreak': return '\n';
    case 'mention': return n.attrs?.text ?? '';
    case 'emoji': return n.attrs?.text ?? n.attrs?.shortName ?? '';
    case 'inlineCard': return n.attrs?.url ?? '';
    case 'date': return n.attrs?.timestamp ? new Date(Number(n.attrs.timestamp)).toISOString().slice(0, 10) : '';
    case 'status': return n.attrs?.text ?? '';
    default: return textOf(n.content);
  }
}

function block(n, depth = 0) {
  if (!n || typeof n !== 'object') return [];
  const indent = '  '.repeat(depth);
  switch (n.type) {
    case 'paragraph': return [textOf(n.content)];
    case 'heading': return [`${'#'.repeat(Math.min(Math.max(n.attrs?.level ?? 3, 1), 6))} ${textOf(n.content)}`];
    case 'bulletList':
    case 'orderedList':
      return (n.content ?? []).flatMap((item, i) => {
        const [first, ...rest] = (item.content ?? []).flatMap((c) => block(c, depth + 1));
        const marker = n.type === 'orderedList' ? `${(n.attrs?.order ?? 1) + i}.` : '-';
        return [`${indent}${marker} ${(first ?? '').trim()}`, ...rest];
      });
    case 'codeBlock': return ['```', textOf(n.content), '```'];
    case 'blockquote': return (n.content ?? []).flatMap((c) => block(c, depth)).map((l) => `> ${l}`);
    case 'rule': return ['---'];
    case 'panel': return (n.content ?? []).flatMap((c) => block(c, depth));
    case 'mediaSingle':
    case 'mediaGroup': return [];
    case 'table':
      return (n.content ?? []).map((row) => (row.content ?? []).map((cell) => (cell.content ?? []).flatMap((c) => block(c)).join(' ')).join(' | '));
    default:
      return n.content ? n.content.flatMap((c) => block(c, depth)) : [inline(n)];
  }
}

/** ADF document (or a plain string, as Jira v2 clients send) -> Trackr text. */
export function adfToText(doc) {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc;
  if (doc.type !== 'doc') return block(doc).join('\n');
  // blocks are separated by a blank line, as Trackr (and markdown) reads paragraphs
  return (doc.content ?? []).map((c) => block(c).join('\n')).filter((b) => b !== '').join('\n\n').trim();
}

const LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+)|\*\*([^*]+)\*\*|`([^`]+)`/g;

function inlineNodes(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
    if (m[1]) out.push({ type: 'text', text: m[1], marks: [{ type: 'link', attrs: { href: m[2] } }] });
    else if (m[3]) out.push({ type: 'text', text: m[3], marks: [{ type: 'link', attrs: { href: m[3] } }] });
    else if (m[4]) out.push({ type: 'text', text: m[4], marks: [{ type: 'strong' }] });
    else out.push({ type: 'text', text: m[5], marks: [{ type: 'code' }] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

/** Trackr text -> ADF document. Empty text gives null, like Jira does for an empty description. */
export function textToAdf(text) {
  if (text == null || !String(text).trim()) return null;
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const content = [];
  let para = null;
  let list = null;
  const endPara = () => { para = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '```') {
      const code = [];
      while (++i < lines.length && lines[i].trim() !== '```') code.push(lines[i]);
      content.push({ type: 'codeBlock', content: code.length ? [{ type: 'text', text: code.join('\n') }] : [] });
      endPara(); list = null;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const ordered = /^\s*(\d+)\.\s+(.*)$/.exec(line);
    if (heading) {
      content.push({ type: 'heading', attrs: { level: heading[1].length }, content: inlineNodes(heading[2]) });
      endPara(); list = null;
    } else if (bullet || ordered) {
      const type = bullet ? 'bulletList' : 'orderedList';
      if (!list || list.type !== type) {
        list = { type, ...(ordered ? { attrs: { order: Number(ordered[1]) } } : {}), content: [] };
        content.push(list);
      }
      list.content.push({ type: 'listItem', content: [{ type: 'paragraph', content: inlineNodes(bullet ? bullet[1] : ordered[2]) }] });
      endPara();
    } else if (!line.trim()) {
      endPara(); list = null;
    } else {
      list = null;
      if (para) para.content.push({ type: 'hardBreak' }, ...inlineNodes(line));
      else { para = { type: 'paragraph', content: inlineNodes(line) }; content.push(para); }
    }
  }
  return { type: 'doc', version: 1, content };
}
