import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, IssueTypeIcon, Spinner } from '../components/ui.jsx';
import IssueModal, { useSelectIssue } from '../components/IssueModal.jsx';
import { tr, locale } from '../i18n.js';

const DAY = 864e5;
const ROW = 40;
const LIST = 340; // the left column
const ZOOMS = { weeks: { px: 30, get label() { return tr('Weeks'); } }, months: { px: 9, get label() { return tr('Months'); } }, quarters: { px: 3.2, get label() { return tr('Quarters'); } } };
// month names in Trackr's language
const monthShort = (ym) => new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1).toLocaleDateString(locale(), { month: 'short' });

// dates are days ('2027-01-31'), counted in UTC so time zones never shift a bar
const toUtc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const toDay = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => toDay(toUtc(d) + n * DAY);
const today = () => { const n = new Date(); return toDay(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())); };
const nice = (d) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const spanOf = (it) => (it.start || it.due ? { start: it.start ?? it.due, due: it.due ?? it.start } : null);

/**
 * The timeline (roadmap): epics and their issues on a time bar. Drag a bar to move it, drag its ends to change the
 * start or due date, or click an empty row to schedule it; arrow keys move a focused bar a day (Shift+arrow changes
 * its end). Lines show "blocks" links, red when the blocker ends after the work it blocks starts.
 */
export default function Timeline() {
  const { projectKey } = useParams();
  const { projects } = useApp();
  const project = projects.find((p) => p.key === projectKey);
  const select = useSelectIssue();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [zoom, setZoom] = useState(() => localStorage.getItem('trackr.timeline.zoom') || 'weeks');
  const [showDone, setShowDone] = useState(true);
  const [closed, setClosed] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [drag, setDrag] = useState(null); // { key, mode, start, due, x0, moved }
  const [adding, setAdding] = useState(null); // null | 'epic' | epic key
  const scroller = useRef(null);
  const px = ZOOMS[zoom].px;

  const load = useCallback(() => api.timeline(projectKey, { done: showDone }).then(setData).catch(setError), [projectKey, showDone]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { localStorage.setItem('trackr.timeline.zoom', zoom); }, [zoom]);

  // what to draw: rows in order, and the range of days
  const rows = useMemo(() => {
    if (!data) return [];
    const ql = q.trim().toLowerCase();
    const match = (it) => !ql || it.summary.toLowerCase().includes(ql) || it.key.toLowerCase().includes(ql);
    const out = [];
    for (const e of data.epics) {
      const kids = e.children.filter(match);
      if (!match(e) && !kids.length) continue;
      out.push({ ...e, level: 0, epic: true, open: !closed.has(e.key) });
      if (!closed.has(e.key)) for (const c of (match(e) ? e.children : kids)) out.push({ ...c, level: 1, parent: e.key });
    }
    const other = data.other.filter(match);
    if (other.length) {
      out.push({ heading: tr("Scheduled outside any epic"), key: '__other' });
      for (const o of other) out.push({ ...o, level: 0 });
    }
    return out;
  }, [data, closed, q]);
  const range = useMemo(() => {
    const days = [today()];
    for (const r of rows) { if (r.start) days.push(r.start); if (r.due) days.push(r.due); }
    for (const s of data?.sprints ?? []) { days.push(s.start); if (s.end) days.push(s.end); }
    days.sort();
    let from = addDays(days[0], -21);
    from = `${from.slice(0, 7)}-01`; // from the start of a month
    const to = addDays(days.at(-1), zoom === 'weeks' ? 70 : zoom === 'months' ? 150 : 365);
    return { from, days: Math.round((toUtc(to) - toUtc(from)) / DAY) + 1 };
  }, [rows, data, zoom]);
  const x = (d) => Math.round(((toUtc(d) - toUtc(range.from)) / DAY) * px);
  const width = range.days * px;
  const dayAt = (clientX, el) => addDays(range.from, Math.floor((clientX - el.getBoundingClientRect().left) / px));

  // open on today the first time
  const scrolled = useRef(false);
  useLayoutEffect(() => {
    if (!data || scrolled.current || !scroller.current) return;
    scrolled.current = true;
    scroller.current.scrollLeft = Math.max(0, x(today()) - 7 * px);
  });
  const goToday = () => scroller.current?.scrollTo({ left: Math.max(0, x(today()) - 7 * px), behavior: 'smooth' });

  // saving a new span: shown at once, then saved; on failure the old dates come back with the reason
  const save = async (it, start, due) => {
    if (start === it.start && due === it.due && !it.derived) return;
    setData((d) => patch(d, it.key, { start, due, derived: false }));
    try { await api.updateIssue(it.key, { startDate: start, duedate: due }); } catch (e) { setError(e); }
    load();
  };
  const canSchedule = data?.canSchedule;
  const onBarDown = (e, it, mode) => {
    if (!canSchedule || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const s = spanOf(it);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ key: it.key, it, mode, start: s.start, due: s.due, s0: s.start, d0: s.due, x0: e.clientX, moved: false });
  };
  const onMove = (e) => {
    if (!drag) return;
    const n = Math.round((e.clientX - drag.x0) / px);
    const moved = drag.moved || Math.abs(e.clientX - drag.x0) > 3;
    let { s0: start, d0: due } = drag;
    if (drag.mode === 'move') { start = addDays(start, n); due = addDays(due, n); }
    if (drag.mode === 'start') { start = addDays(start, n); if (start > due) start = due; }
    if (drag.mode === 'end') { due = addDays(due, n); if (due < start) due = start; }
    setDrag({ ...drag, start, due, moved });
  };
  const onUp = () => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (!d.moved) select(d.key); // a click opens the issue
    else save(d.it, d.start, d.due);
  };
  const onBarKey = (e, it) => {
    if (e.key === 'Enter') { select(it.key); return; }
    if (!canSchedule || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const n = e.key === 'ArrowLeft' ? -1 : 1;
    const s = spanOf(it);
    if (e.shiftKey) save(it, s.start, addDays(s.due, n) < s.start ? s.start : addDays(s.due, n));
    else save(it, addDays(s.start, n), addDays(s.due, n));
  };
  const schedule = (e, it) => {
    if (!canSchedule || spanOf(it)) return;
    const start = dayAt(e.clientX, e.currentTarget);
    save(it, start, addDays(start, it.epic ? 27 : 4));
  };

  if (!project) return <div className="page"><p className="muted">{tr("Project not found.")}</p></div>;
  if (!data) return <div className="page"><ErrorBanner error={error} />{!error && <Spinner />}</div>;

  // where each bar is drawn, for the dependency lines
  const where = new Map();
  rows.forEach((r, i) => {
    const s = drag?.key === r.key ? drag : spanOf(r);
    if (s && !r.heading) where.set(r.key, { x1: x(s.start), x2: x(s.due) + px, y: i * ROW + ROW / 2 });
  });
  const late = data.dependencies.filter((d) => d.late).length;
  const header = headerCells(range, zoom, px, x);
  return (
    <div className="page page-wide timeline-page">
      <div className="crumbs muted small"><Link to="/projects">{tr("Projects")}</Link> / <Link to={`/projects/${projectKey}`}>{project.name}</Link></div>
      <h1>{tr("Timeline")}</h1>
      <div className="toolbar">
        <input type="search" placeholder={tr("Search the timeline")} aria-label={tr("Search the timeline")} value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
        <label className="check"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> {tr("Show done")}</label>
        {late > 0 && <span className="lozenge lozenge-failed" title={tr("A blocking issue ends after the work it blocks starts")}>{late} {tr("dependency")} {late === 1 ? 'problem' : 'problems'}</span>}
        <span className="grow" />
        <button type="button" className="btn" onClick={goToday}>{tr("Today")}</button>
        <div className="segmented" role="group" aria-label={tr("Zoom")}>
          {Object.entries(ZOOMS).map(([k, z]) => <button key={k} type="button" className={zoom === k ? 'active' : ''} aria-pressed={zoom === k} onClick={() => setZoom(k)}>{z.label}</button>)}
        </div>
      </div>
      <ErrorBanner error={error} />
      <div className={`tl${drag ? ' dragging' : ''}`} ref={scroller} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}
        style={{ '--tl-list': `${LIST}px`, '--tl-row': `${ROW}px` }} role="grid" aria-label={tr("Timeline of {0}", [project.name])}>
        <div className="tl-head" style={{ width: LIST + width }}>
          <div className="tl-corner">{tr("Work")}</div>
          <div className="tl-scale" style={{ width }}>
            <div className="tl-scale-row">{header.top.map((c) => <div key={c.key} className="tl-cell" style={{ left: c.x, width: c.w }}>{c.label}</div>)}</div>
            <div className="tl-scale-row">{header.bottom.map((c) => <div key={c.key} className="tl-cell sub" style={{ left: c.x, width: c.w }}>{c.label}</div>)}</div>
            {data.sprints.length > 0 && (
              <div className="tl-scale-row sprints">
                {data.sprints.map((s) => <div key={s.id} className={`tl-sprint ${s.state}`} style={{ left: x(s.start), width: Math.max(px, x(s.end ?? addDays(s.start, 14)) - x(s.start)) }} title={`${s.name}: ${nice(s.start)} – ${nice(s.end)}`}>{s.name}</div>)}
              </div>
            )}
          </div>
        </div>
        <div className="tl-body" style={{ width: LIST + width }}>
          <div className="tl-grid" style={{ left: LIST, width, backgroundSize: `${zoom === 'weeks' ? 7 * px : zoom === 'months' ? 30.44 * px : 91.3 * px}px 100%`, backgroundPositionX: `${zoom === 'weeks' ? x(monday(range.from)) : 0}px` }} aria-hidden="true">
            <div className="tl-today" style={{ left: x(today()) + px / 2 }} title={tr("Today, {0}", [nice(today())])} />
          </div>
          {rows.map((r) => (r.heading ? (
            <div key={r.key} className="tl-row tl-heading" role="row"><div className="tl-name" role="rowheader">{r.heading}</div><div className="tl-track" style={{ width }} aria-hidden="true" /></div>
          ) : (
            <div key={r.key} className={`tl-row${r.epic ? ' epic' : ''}`} role="row">
              <div className="tl-name" role="rowheader" style={{ paddingLeft: 10 + r.level * 22 }}>
                {r.epic ? (
                  <button type="button" className="icon-btn tl-caret" aria-label={`${r.open ? 'Collapse' : 'Expand'} ${r.key}`} aria-expanded={r.open}
                    onClick={() => setClosed((s) => { const n = new Set(s); n.has(r.key) ? n.delete(r.key) : n.add(r.key); return n; })}>
                    {r.open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  </button>
                ) : <span className="tl-caret" />}
                <IssueTypeIcon type={r.type} />
                <button type="button" className="link-btn tl-key" onClick={() => select(r.key)}>{r.key}</button>
                <span className={`ellipsis grow${r.statusCategory === 'done' ? ' done' : ''}`} title={r.summary}>{r.summary}</span>
                {r.epic && <Progress p={r.progress} />}
                {r.assignee && <Avatar user={r.assignee} size={20} />}
                {r.epic && data.canCreate && <button type="button" className="icon-btn tl-add" aria-label={tr("Add an issue to {0}", [r.key])} title={tr("Add an issue to this epic")} onClick={() => setAdding(r.key)}><Plus size={14} /></button>}
              </div>
              <div className={`tl-track${!spanOf(r) && canSchedule ? ' empty' : ''}`} style={{ width }} onClick={(e) => schedule(e, r)}
                title={!spanOf(r) && canSchedule ? tr("Click to schedule") : undefined}>
                <Bar it={r} span={drag?.key === r.key ? drag : spanOf(r)} x={x} px={px} canSchedule={canSchedule}
                  onDown={onBarDown} onKey={onBarKey} onOpen={select} />
              </div>
            </div>
          )))}
          {adding && <AddRow parent={adding === 'epic' ? null : adding} projectKey={projectKey} onDone={() => { setAdding(null); load(); }} onError={setError} />}
          {!rows.length && <p className="muted tl-empty">{q ? tr("Nothing matches.") : tr("No epics yet. Create one to plan your work on the timeline.")}</p>}
          <svg className="tl-links" style={{ left: LIST, width, height: rows.length * ROW }} aria-hidden="true">
            <defs>
              <marker id="tl-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="tl-arrow" /></marker>
              <marker id="tl-arrow-late" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="tl-arrow late" /></marker>
            </defs>
            {data.dependencies.map((d) => {
              const a = where.get(d.from), b = where.get(d.to);
              if (!a || !b) return null;
              const x1 = a.x2, x2 = b.x1, mid = Math.max(x1 + 10, Math.min(x2 - 10, (x1 + x2) / 2));
              const path = x2 - x1 >= 20 ? `M${x1},${a.y} H${mid} V${b.y} H${x2}` : `M${x1},${a.y} h10 V${(a.y + b.y) / 2} H${x2 - 10} V${b.y} H${x2}`;
              return <path key={`${d.from}-${d.to}`} d={path} className={`tl-link${d.late ? ' late' : ''}`} markerEnd={`url(#tl-arrow${d.late ? '-late' : ''})`}><title>{tr("{0} blocks {1}{2}", [d.from, d.to, d.late ? ': it ends after that starts' : ''])}</title></path>;
            })}
          </svg>
        </div>
      </div>
      {data.canCreate && !adding && <button type="button" className="btn btn-subtle tl-create" onClick={() => setAdding('epic')}><Plus size={15} /> {tr("Create epic")}</button>}
      <p className="muted small">{canSchedule ? tr("Drag a bar to move it, or its ends to change its dates; click an empty row to schedule it. With a bar focused, arrow keys move it a day and Shift+arrow changes its end.") : tr("You can see the timeline; changing dates needs permission to edit issues.")}</p>
      <IssueModal onChanged={load} />
    </div>
  );
}

function Bar({ it, span, x, px, canSchedule, onDown, onKey, onOpen }) {
  if (!span) return null;
  const left = x(span.start);
  const w = Math.max(px, x(span.due) - left + px);
  const total = it.progress ? it.progress.todo + it.progress.inprogress + it.progress.done : 0;
  return (
    <div className={`tl-bar ${it.epic ? 'epic' : `cat-${it.statusCategory}`}${it.derived ? ' derived' : ''}`} style={{ left, width: w }}
      role="button" tabIndex={0} aria-label={tr("{0} {1}: {2} to {3}{4}", [it.key, it.summary, nice(span.start), nice(span.due), it.derived ? ' (from its issues)' : ''])}
      title={`${it.key} ${it.summary}\n${nice(span.start)} – ${nice(span.due)}${it.derived ? '\nDates come from its issues; move it to give it its own.' : ''}`}
      onPointerDown={(e) => onDown(e, it, 'move')} onKeyDown={(e) => onKey(e, it)} onClick={(e) => { e.stopPropagation(); if (!canSchedule) onOpen(it.key); }}>
      {total > 0 && <span className="tl-bar-progress" style={{ width: `${(it.progress.done / total) * 100}%` }} />}
      {w > 70 && <span className="tl-bar-label">{it.summary}</span>}
      {canSchedule && <>
        <span className="tl-handle start" aria-hidden="true" onPointerDown={(e) => onDown(e, it, 'start')} />
        <span className="tl-handle end" aria-hidden="true" onPointerDown={(e) => onDown(e, it, 'end')} />
      </>}
    </div>
  );
}

function Progress({ p }) {
  const total = p.todo + p.inprogress + p.done;
  if (!total) return null;
  return (
    <span className="tl-progress" title={tr("{0} of {1} done, {2} in progress", [p.done, total, p.inprogress])} aria-label={tr("{0} of {1} done", [p.done, total])}>
      <span className="done" style={{ width: `${(p.done / total) * 100}%` }} />
      <span className="prog" style={{ width: `${(p.inprogress / total) * 100}%` }} />
    </span>
  );
}

function AddRow({ parent, projectKey, onDone, onError }) {
  const [text, setText] = useState('');
  const submit = async () => {
    const summary = text.trim();
    if (!summary) { onDone(); return; }
    try {
      await api.createIssue({ project: { key: projectKey }, summary, issuetype: { name: parent ? 'Story' : 'Epic' }, ...(parent ? { parent: { key: parent } } : {}) });
    } catch (e) { onError(e); }
    onDone();
  };
  return (
    <div className="tl-row tl-adding">
      <div className="tl-name" style={{ paddingLeft: parent ? 54 : 32 }}>
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label={parent ? tr("New issue in {0}", [parent]) : tr("New epic")}
          placeholder={parent ? tr("What needs to be done?") : tr("Name the epic")} onBlur={submit}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } if (e.key === 'Escape') onDone(); }} />
      </div>
    </div>
  );
}

// the scale: months over weeks, years over months, or years over quarters
function headerCells(range, zoom, px, x) {
  const top = [], bottom = [];
  const end = addDays(range.from, range.days);
  const monthsBetween = [];
  for (let d = range.from; d < end;) {
    const next = +d.slice(5, 7) === 12 ? `${+d.slice(0, 4) + 1}-01-01` : `${d.slice(0, 4)}-${String(+d.slice(5, 7) + 1).padStart(2, '0')}-01`;
    monthsBetween.push([d, next]);
    d = next;
  }
  if (zoom === 'weeks') {
    for (const [a, b] of monthsBetween) top.push({ key: a, x: x(a), w: x(b) - x(a), label: `${monthShort(a)} ${a.slice(0, 4)}` });
    for (let d = monday(range.from); d < end; d = addDays(d, 7)) bottom.push({ key: d, x: x(d), w: 7 * px, label: String(+d.slice(8, 10)) });
  } else if (zoom === 'months') {
    const years = new Map();
    for (const [a, b] of monthsBetween) {
      const y = a.slice(0, 4);
      years.set(y, { key: y, x: years.get(y)?.x ?? x(a), w: x(b) - (years.get(y)?.x ?? x(a)), label: y });
      bottom.push({ key: a, x: x(a), w: x(b) - x(a), label: monthShort(a) });
    }
    top.push(...years.values());
  } else {
    const years = new Map(), quarters = new Map();
    for (const [a, b] of monthsBetween) {
      const y = a.slice(0, 4), qk = `${y}-Q${Math.floor((+a.slice(5, 7) - 1) / 3) + 1}`;
      years.set(y, { key: y, x: years.get(y)?.x ?? x(a), w: x(b) - (years.get(y)?.x ?? x(a)), label: y });
      quarters.set(qk, { key: qk, x: quarters.get(qk)?.x ?? x(a), w: x(b) - (quarters.get(qk)?.x ?? x(a)), label: qk.slice(5) });
    }
    top.push(...years.values());
    bottom.push(...quarters.values());
  }
  return { top, bottom };
}
function monday(d) {
  const wd = new Date(toUtc(d)).getUTCDay();
  return addDays(d, -((wd + 6) % 7));
}
function patch(data, key, change) {
  const fix = (it) => (it.key === key ? { ...it, ...change } : it);
  return { ...data, epics: data.epics.map((e) => ({ ...fix(e), children: e.children.map(fix) })), other: data.other.map(fix) };
}
