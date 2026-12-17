import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Box, FileText, Filter, FlaskConical, FolderKanban, Search } from 'lucide-react';
import { api } from '../api.js';
import { Avatar, IssueTypeIcon } from './ui.jsx';
import { tr } from '../i18n.js';

const GROUPS = [
  ['issues', tr("Issues")], ['pages', tr("Docs")], ['tests', tr("Tests")], ['devices', tr("Stock")], ['projects', tr("Projects")], ['spaces', tr("Spaces")], ['filters', tr("Filters")], ['people', tr("People")],
];
/** "…the [[café]] checkout…" → text with the matches marked. */
const Snippet = ({ text }) => <span className="muted small">{String(text).split(/\[\[|\]\]/).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}</span>;

/**
 * One search box for everything (Ctrl+K or ⌘K, or the search field in the top bar): issues, Docs pages and spaces,
 * test cases, Stock devices, projects, filters and people, as you type. Arrow keys move, Enter opens; Enter on
 * nothing chosen searches issues with JQL.
 */
export default function SearchPalette({ initial = '', onClose, jqlLink }) {
  const nav = useNavigate();
  const [q, setQ] = useState(initial);
  const [res, setRes] = useState(null);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const input = useRef(null);
  const seq = useRef(0);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setRes(null); return undefined; }
    const n = ++seq.current;
    setLoading(true);
    const t = setTimeout(() => api.searchEverything(term).then((r) => { if (n === seq.current) { setRes(r); setActive(0); } }).catch(() => {}).finally(() => n === seq.current && setLoading(false)), 140);
    return () => clearTimeout(t);
  }, [q]);
  // every result in order, for the arrow keys
  const items = useMemo(() => (res ? GROUPS.flatMap(([k]) => (res[k] ?? []).map((x) => ({ kind: k, ...x }))) : []), [res]);
  const allIssues = () => {
    const term = q.trim();
    if (!term) return;
    if (/^[A-Za-z][A-Za-z0-9]*-\d+$/.test(term)) nav(`/browse/${term.toUpperCase()}`);
    else nav(jqlLink(`text ~ "${term.replace(/"/g, '\\"')}" ORDER BY updated DESC`));
    onClose();
  };
  const open = (item) => { nav(item.url); onClose(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) open(items[active]); else allIssues(); }
  };
  let index = -1;
  const row = (item, children) => {
    index += 1;
    const i = index;
    return (
      <li key={`${item.kind}:${item.key ?? item.id ?? item.accountId ?? item.ref ?? item.url}`} role="option" aria-selected={i === active} className={`sp-item${i === active ? ' active' : ''}`}
        onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); open(item); }}>{children}</li>
    );
  };
  const render = (item) => {
    switch (item.kind) {
      case 'issues': return row(item, <><IssueTypeIcon type={item.type} size={15} /><span className="sp-key">{item.key}</span><span className="grow ellipsis">{item.summary}{item.snippet && <div><Snippet text={item.snippet} /></div>}</span><span className={`lozenge lozenge-${item.statusCategory === 'done' ? 'done' : item.statusCategory === 'inprogress' ? 'inprogress' : 'todo'}`}>{item.status}</span></>);
      case 'pages': return row(item, <>{item.type === 'blogpost' ? <BookOpen size={15} /> : <FileText size={15} />}<span className="grow ellipsis">{item.title}<div className="muted small ellipsis">{item.space}{item.excerpt ? <> · <Snippet text={item.excerpt} /></> : null}</div></span></>);
      case 'tests': return row(item, <><FlaskConical size={15} /><span className="sp-key">{item.key}</span><span className="grow ellipsis">{item.title}<div className="muted small">{item.project}{item.section ? ` · ${item.section}` : ''}</div></span></>);
      case 'devices': return row(item, <><Box size={15} /><span className="sp-key">{item.ref}</span><span className="grow ellipsis">{item.name ?? item.model}<div className="muted small">{[item.model, item.version].filter(Boolean).join(' · ')}</div></span></>);
      case 'projects': return row(item, <><FolderKanban size={15} /><span className="grow">{item.name} <span className="muted small">{item.key}</span></span></>);
      case 'spaces': return row(item, <><BookOpen size={15} /><span className="grow">{item.name} <span className="muted small">{item.key}</span></span></>);
      case 'filters': return row(item, <><Filter size={15} /><span className="grow ellipsis">{item.name}<div className="muted small ellipsis">{item.jql}</div></span></>);
      case 'people': return row(item, <><Avatar user={item} size={20} /><span className="grow">{item.displayName}<span className="muted small"> {tr("· their issues")}</span></span></>);
      default: return null;
    }
  };
  const empty = res && !items.length;
  return (
    <div className="modal-backdrop sp-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sp" role="dialog" aria-label={tr("Search")}>
        <div className="sp-input">
          <Search size={17} />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder={tr("Search issues, Docs, tests, devices, people…")}
            aria-label={tr("Search everything")} role="combobox" aria-expanded={!!items.length} aria-controls="sp-results" autoComplete="off" />
          {loading && <span className="sp-spin" aria-hidden="true" />}
          <kbd className="muted small">Esc</kbd>
        </div>
        <ul id="sp-results" className="sp-results" role="listbox">
          {res && GROUPS.map(([k, label]) => (res[k]?.length ? (
            <Fragment key={k}>
              <li className="sp-group" role="presentation">{label}</li>
              {res[k].map((x) => render({ kind: k, ...x }))}
            </Fragment>
          ) : null))}
          {empty && <li className="sp-empty muted">{tr("Nothing found for “")}{q.trim()}”.</li>}
          {!res && <li className="sp-empty muted small">{tr("Type at least two letters, or an issue key like WEB-12. Ctrl+K (⌘K) opens this from anywhere.")}</li>}
        </ul>
        {q.trim() && (
          <div className="sp-foot">
            <button type="button" className="link-btn" onMouseDown={(e) => { e.preventDefault(); allIssues(); }}><Search size={13} /> {tr("All issues matching “")}{q.trim()}”</button>
            <button type="button" className="link-btn" onMouseDown={(e) => { e.preventDefault(); nav(`/wiki/search?q=${encodeURIComponent(q.trim())}`); onClose(); }}><FileText size={13} /> {tr("Search Docs")}</button>
            <span className="spacer" />
            {res && <span className="muted small">{res.took} {tr("ms")}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
