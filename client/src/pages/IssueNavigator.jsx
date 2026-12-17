import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import IssueModal, { useSelectIssue } from '../components/IssueModal.jsx';
import { Avatar, ErrorBanner, ISSUE_TYPES, IssueTypeIcon, Modal, PriorityIcon, Spinner, StatusLozenge, formatDate } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import FilterForm, { FilterStar, sharingText } from '../components/FilterForm.jsx';
import BulkChange from '../components/BulkChange.jsx';
import { defaultFilterFor } from '../defaultFilters.js';
import { tr } from '../i18n.js';

const PAGE = 50;
const quote = (v) => (/^[\w.@-]+$/.test(v) ? v : `"${v.replace(/"/g, '\\"')}"`);

const COLUMNS = [
  ['type', 'T', (i) => <IssueTypeIcon type={i.fields.issuetype.name} />],
  ['key', tr("Key"), (i) => <Link to={`/browse/${i.key}`} onClick={(e) => e.stopPropagation()} className="issue-key">{i.key}</Link>],
  ['summary', tr("Summary"), (i) => <span className="summary">{i.fields.summary}</span>],
  ['assignee', tr("Assignee"), (i) => <span className="cell-user"><Avatar user={i.fields.assignee} size={20} /> {i.fields.assignee?.displayName ?? tr("Unassigned")}</span>],
  ['reporter', tr("Reporter"), (i) => i.fields.reporter?.displayName ?? ''],
  ['priority', 'P', (i) => <PriorityIcon priority={i.fields.priority.name} />],
  ['status', tr("Status"), (i) => <StatusLozenge status={i.fields.status} />],
  ['resolved', tr("Resolution"), (i) => tr(i.fields.resolution?.name ?? 'Unresolved')],
  ['created', tr("Created"), (i) => formatDate(i.fields.created)],
  ['updated', tr("Updated"), (i) => formatDate(i.fields.updated)],
  ['due', tr("Due"), (i) => formatDate(i.fields.duedate)],
];

export default function IssueNavigator({ scoped }) {
  const { projectKey } = useParams();
  const { projects, statuses, users, toast, version } = useApp();
  const select = useSelectIssue();
  const [params, setParams] = useSearchParams();
  const defaultJql = scoped ? `project = ${projectKey} ORDER BY created DESC` : 'resolution = Unresolved ORDER BY updated DESC';
  const filterId = params.get('filter');
  const [mode, setMode] = useState('advanced');
  const [basic, setBasic] = useState({ project: scoped ? projectKey : '', type: '', status: '', assignee: '', text: '' });
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState(null); // the saved filter open, when there is one
  const [picked, setPicked] = useState(() => new Set()); // issues chosen for a bulk change, across pages
  const [bulk, setBulk] = useState(false);
  const [reload, setReload] = useState(0);
  // /issues?filter=12 opens a saved filter's own search (empty until it has loaded)
  const jql = params.get('jql') ?? (filterId ? (filter?.id === filterId ? filter.jql : '') : defaultJql);
  const [draft, setDraft] = useState(jql);

  useEffect(() => setDraft(jql), [jql]);
  useEffect(() => { setPage(0); setPicked(new Set()); }, [jql]);
  useEffect(() => {
    if (!filterId) { setFilter(null); return; }
    api.filter(filterId).then(setFilter).catch((e) => { setFilter(null); setError(e); setData({ issues: [], total: 0 }); });
  }, [filterId]);
  useEffect(() => {
    setData(null);
    if (filterId && !params.get('jql') && filter?.id !== filterId) return; // waiting for the filter
    api.search(jql, page * PAGE, PAGE).then((d) => { setData(d); setError(null); }).catch((e) => { setError(e); setData({ issues: [], total: 0 }); });
  }, [jql, page, version, filterId, filter?.id, reload]);

  // a search changed from an open filter stays tied to it, so its owner can save the change
  const run = (q) => { const p = new URLSearchParams(params); p.set('jql', q); setParams(p); };
  const changed = filter && jql.trim() !== filter.jql.trim();
  const saveChanges = async () => {
    try {
      const f = await api.updateFilter(filter.id, { jql });
      setFilter(f);
      toast(tr("Filter \"{0}\" updated.", [f.name]), 'success');
    } catch (e) { toast(e.message, 'error'); }
  };

  const runBasic = (b = basic) => {
    const parts = [];
    if (b.project) parts.push(`project = ${b.project}`);
    if (b.type) parts.push(`type = ${b.type}`);
    if (b.status) parts.push(`status = ${quote(b.status)}`);
    if (b.assignee === 'EMPTY') parts.push('assignee is EMPTY');
    else if (b.assignee === 'me') parts.push('assignee = currentUser()');
    else if (b.assignee) parts.push(`assignee = ${quote(b.assignee)}`);
    if (b.text.trim()) parts.push(`text ~ ${quote(b.text.trim())}`);
    run(`${parts.join(' AND ')} ORDER BY updated DESC`.trim());
  };

  const orderMatch = /\s*ORDER BY\s+(.+)$/i.exec(jql);
  const sortField = orderMatch?.[1].split(',')[0].trim().split(/\s+/)[0].toLowerCase();
  const sortDir = /desc/i.test(orderMatch?.[1].split(',')[0] ?? '') ? 'DESC' : 'ASC';
  const sortBy = (col) => {
    if (col === 'type') col = 'type';
    const base = jql.replace(/\s*ORDER BY.+$/i, '');
    const dir = sortField === col && sortDir === 'ASC' ? 'DESC' : 'ASC';
    run(`${base} ORDER BY ${col} ${dir}`.trim());
  };

  const exportCsv = async () => {
    const all = await api.search(jql, 0, 1000);
    const rows = [['Issue key', 'Issue Type', 'Summary', 'Status', 'Priority', 'Assignee', 'Reporter', 'Sprint', 'Story Points', 'Labels', 'Parent', 'Created', 'Updated', 'Resolved', 'Due date', 'Severity', 'Components', 'Fix versions', 'Affects versions', 'Environment', 'Start date', 'Original estimate', 'Time spent', 'Flagged', 'Resolution']];
    all.issues.forEach(({ key, fields: f }) => rows.push([key, f.issuetype.name, f.summary, f.status.name, f.priority.name, f.assignee?.displayName ?? '', f.reporter?.displayName ?? '',
      f.sprint?.name ?? '', f.storyPoints ?? '', f.labels.join(' '), f.parent?.key ?? '', f.created, f.updated, f.resolutiondate ?? '', f.duedate ?? '',
      f.severity ?? '', (f.components ?? []).map((c) => c.name).join(', '), (f.fixVersions ?? []).map((v) => v.name).join(', '), (f.versions ?? []).map((v) => v.name).join(', '),
      f.environment ?? '', f.startDate ?? '', f.timetracking?.originalEstimate ?? '', f.timetracking?.timeSpent ?? '', f.flagged ? 'Impediment' : '', f.resolution?.name ?? '']));
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'issues.csv' });
    a.click();
  };

  const pages = data ? Math.ceil(data.total / PAGE) : 0;
  const pageAll = !!data?.issues.length && data.issues.every((i) => picked.has(i.key));
  const pageSome = !!data?.issues.some((i) => picked.has(i.key));
  const selectAll = async () => {
    try { const all = await api.search(jql, 0, 1000); setPicked(new Set(all.issues.map((i) => i.key))); } catch (e) { setError(e); }
  };
  const project = projects.find((p) => p.key === projectKey);
  const defaultView = scoped && !filter ? defaultFilterFor(projectKey, params.get('view'), jql) : null; // a default filter from the sidebar

  return (
    <div className="page page-wide">
      {scoped && project && <div className="crumbs muted small"><Link to="/projects">{tr("Projects")}</Link> / <Link to={`/projects/${projectKey}`}>{project.name}</Link></div>}
      <div className="page-head">
        <div className="filter-title">
          <h1>{filter?.name ?? defaultView?.name ?? (scoped ? tr("Issues") : tr("Search"))}{changed && <span className="muted edited-mark"> {tr("(edited)")}</span>}</h1>
          {filter && <FilterStar filter={filter} onChange={setFilter} />}
          {filter && <span className="muted small">{filter.owner?.displayName} · {sharingText(filter)}</span>}
        </div>
        <div className="head-actions">
          {filter?.editable && changed && <button className="btn btn-primary" onClick={saveChanges}>{tr("Save changes")}</button>}
          {filter?.editable && !changed && <button className="btn" onClick={() => setSaving('edit')}>{tr("Edit filter")}</button>}
          {filter ? <button className="btn" onClick={() => setSaving('copy')}>{tr("Save as")}</button> : <button className="btn" onClick={() => setSaving('new')}>{tr("Save filter")}</button>}
          <button className="btn" onClick={exportCsv} disabled={!data?.total}>{tr("Export CSV")}</button>
        </div>
      </div>

      {mode === 'advanced' ? (
        <form className="jql-bar" onSubmit={(e) => { e.preventDefault(); run(draft); }}>
          <textarea className="jql-input" rows={1} value={draft} spellCheck={false} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run(draft); } }} aria-label={tr("JQL query")} />
          <button className="btn btn-primary">{tr("Search")}</button>
          <button type="button" className="link-btn" onClick={() => setMode('basic')}>{tr("Basic")}</button>
        </form>
      ) : (
        <form className="basic-bar" onSubmit={(e) => { e.preventDefault(); runBasic(); }}>
          <Select value={basic.project} onChange={(e) => setBasic({ ...basic, project: e.target.value })}>
            <option value="">{tr("Project: All")}</option>{projects.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </Select>
          <Select value={basic.type} onChange={(e) => setBasic({ ...basic, type: e.target.value })}>
            <option value="">{tr("Type: All")}</option>{ISSUE_TYPES.map((t) => <option key={t} value={t} icon={<IssueTypeIcon type={t} />}>{t === 'Subtask' ? tr('Sub-task') : tr(t)}</option>)}
          </Select>
          <Select value={basic.status} onChange={(e) => setBasic({ ...basic, status: e.target.value })}>
            <option value="">{tr("Status: All")}</option>{statuses.map((s) => <option key={s.id} value={s.name}>{tr(s.name)}</option>)}
          </Select>
          <Select value={basic.assignee} onChange={(e) => setBasic({ ...basic, assignee: e.target.value })}>
            <option value="">{tr("Assignee: All")}</option><option value="me">{tr("Current user")}</option><option value="EMPTY">{tr("Unassigned")}</option>
            {users.map((u) => <option key={u.accountId} value={u.emailAddress} icon={<Avatar user={u} size={20} />}>{u.displayName}</option>)}
          </Select>
          <input placeholder={tr("Contains text")} value={basic.text} onChange={(e) => setBasic({ ...basic, text: e.target.value })} />
          <button className="btn btn-primary">{tr("Search")}</button>
          <button type="button" className="link-btn" onClick={() => setMode('advanced')}>{tr("Switch to JQL")}</button>
        </form>
      )}
      <JqlHelp />
      <ErrorBanner error={error} />

      {!data ? <Spinner /> : (
        <>
          <div className="muted small result-count">{data.total ? tr("{0}–{1} of {2}", [page * PAGE + 1, Math.min((page + 1) * PAGE, data.total), data.total]) : tr("No issues were found to match your search")}</div>
          {picked.size > 0 && (
            <div className="bulk-bar" role="region" aria-label={tr("Selected issues")}>
              <strong>{picked.size} {tr("selected")}</strong>
              {data.total > picked.size && data.total <= 1000 && <button type="button" className="link-btn" onClick={selectAll}>{tr("Select all")} {data.total} {tr("matching")}</button>}
              <button type="button" className="link-btn" onClick={() => setPicked(new Set())}>{tr("Clear")}</button>
              <span className="grow" />
              <button type="button" className="btn btn-primary" onClick={() => setBulk(true)}>{tr("Change")} {picked.size} {tr("issue")}{picked.size === 1 ? '' : 's'}</button>
            </div>
          )}
          {data.total > 0 && (
            <div className="table-wrap">
              <table className="table issue-table">
                <thead>
                  <tr><th className="pick"><input type="checkbox" aria-label={tr("Select all issues on this page")} checked={pageAll} ref={(el) => el && (el.indeterminate = !pageAll && pageSome)}
                    onChange={(e) => setPicked((s) => { const n = new Set(s); for (const i of data.issues) (e.target.checked ? n.add(i.key) : n.delete(i.key)); return n; })} /></th>{COLUMNS.map(([k, label]) => (
                    <th key={k} onClick={() => sortBy(k)} className="sortable">{label}{sortField === k && (sortDir === 'ASC' ? ' ↑' : ' ↓')}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {data.issues.map((i) => (
                    <tr key={i.key} onClick={() => select(i.key)} className={`clickable${picked.has(i.key) ? ' picked' : ''}`}>
                      <td className="pick" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={tr("Select {0}", [i.key])} checked={picked.has(i.key)}
                        onChange={(e) => setPicked((s) => { const n = new Set(s); e.target.checked ? n.add(i.key) : n.delete(i.key); return n; })} /></td>
                      {COLUMNS.map(([k, , render]) => <td key={k}>{render(i)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && (
            <div className="pager">
              <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>{tr("‹ Prev")}</button>
              <span className="small">{tr("Page")} {page + 1} {tr("of")} {pages}</span>
              <button className="btn" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>{tr("Next ›")}</button>
            </div>
          )}
        </>
      )}
      {saving && <FilterForm jql={jql} project={scoped ? projectKey : undefined} filter={saving === 'edit' ? filter : null} copyOf={saving === 'copy' ? filter : null} onClose={() => setSaving(false)}
        onSaved={(f) => { setSaving(false); setFilter(f); toast(tr("Filter \"{0}\" saved.", [f.name]), 'success'); if (saving !== 'edit') setParams({ jql, filter: f.id }); }} />}
      {bulk && <BulkChange keys={[...picked]} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setPicked(new Set()); setReload((n) => n + 1); }} />}
      <IssueModal />
    </div>
  );
}

function JqlHelp() {
  const [open, setOpen] = useState(false);
  const examples = useMemo(() => [
    'assignee = currentUser() AND resolution = Unresolved',
    'project = WEB AND sprint in openSprints() ORDER BY rank',
    'type = Bug AND priority in (Highest, High) AND status != Done',
    'text ~ "login" AND updated >= -7d',
    'labels = frontend AND assignee is EMPTY',
    'parent = WEB-1 ORDER BY status',
    'created >= startOfWeek() ORDER BY created DESC',
  ], []);
  return (
    <div className="jql-help">
      <button className="link-btn small" onClick={() => setOpen(!open)}>{open ? tr("Hide") : tr("Show")} {tr("JQL syntax help")}</button>
      {open && (
        <div className="jql-help-body small">
          <p><strong>{tr("Fields:")}</strong> {tr("filter (a saved filter's name or id), project, key, summary, description, text, type, status, statusCategory, priority, assignee, reporter, watcher, labels, sprint, parent (epic), \"story points\", resolution, created, updated, resolved, due, severity, component, fixVersion, affectedVersion, environment, startDate, flagged, originalEstimate, remainingEstimate, timeSpent, issueLinkType, and a project's own fields by name (")}<code>"Steps to reproduce" ~ login</code>)</p>
          <p><strong>{tr("Operators:")}</strong> {tr("= != ~ !~ > >= < <= IN, NOT IN, IS EMPTY, IS NOT EMPTY · combine with AND, OR, NOT and ( ) · sort with ORDER BY field ASC|DESC")}</p>
          <p><strong>{tr("Functions:")}</strong> {tr("currentUser(), membersOf(\"team\"), openSprints(), futureSprints(), closedSprints(), releasedVersions(), unreleasedVersions(), linkedIssues(KEY, \"blocks\"), now(), startOfDay(), endOfDay(), startOfWeek(), endOfWeek(), startOfMonth(), endOfMonth() · relative dates like -7d, -2w, -4h")}</p>
          <p><strong>{tr("Examples:")}</strong></p>
          <ul>{examples.map((e) => <li key={e}><Link to={`/issues?jql=${encodeURIComponent(e)}`}><code>{e}</code></Link></li>)}</ul>
        </div>
      )}
    </div>
  );
}
