// Dashboard gadgets — the same set Jira users know from the dashboard gadget directory.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { BarChart, BurndownChart, CATEGORICAL, DonutChart, LineChart, fmtDay } from './charts.jsx';
import { RichText } from './IssueDetail.jsx';
import { Avatar, IssueTypeIcon, PriorityIcon, Spinner, StatusLozenge, timeAgo, catKey } from './ui.jsx';
import Select from './Select.jsx';

/** field kinds used by the config form: source (filter/JQL), stat, xstat, ystat, days, period, cumulative, max, project, text, limit */
export const GADGETS = {
  'filter-results': { name: 'Filter results', desc: 'Issues from a saved filter or JQL query, as a table.', fields: ['source', 'max'], defaults: { jql: 'resolution = Unresolved ORDER BY updated DESC', maxResults: 10 } },
  'assigned-to-me': { name: 'Assigned to me', desc: 'Your unresolved issues, highest priority first.', fields: ['max'], defaults: { maxResults: 10 } },
  'watched-issues': { name: 'Watched issues', desc: 'Issues you are watching.', fields: ['max'], defaults: { maxResults: 10 } },
  'activity-stream': { name: 'Activity stream', desc: 'Recent changes, comments and new issues, optionally limited by JQL.', fields: ['source', 'limit'], defaults: { jql: '', limit: 15 } },
  'pie-chart': { name: 'Pie chart', desc: 'Issues from a filter grouped by a field (status, assignee, priority…).', fields: ['source', 'stat'], defaults: { jql: 'resolution = Unresolved', statType: 'status' } },
  'issue-statistics': { name: 'Issue statistics', desc: 'Counts and percentages for a field, with drill-down links.', fields: ['source', 'stat'], defaults: { jql: 'resolution = Unresolved', statType: 'assignee' } },
  'two-dimensional': { name: 'Two-dimensional filter statistics', desc: 'A grid of issue counts by two fields, e.g. status × assignee.', fields: ['source', 'xstat', 'ystat'], defaults: { jql: 'resolution = Unresolved', xStatType: 'status', yStatType: 'assignee' } },
  'created-vs-resolved': { name: 'Created vs. resolved chart', desc: 'Issues created vs resolved over a period.', fields: ['source', 'days', 'period', 'cumulative'], defaults: { jql: '', days: 30, period: 'daily', cumulative: false } },
  'recently-created': { name: 'Recently created chart', desc: 'Issues created per period, split by whether they are resolved.', fields: ['source', 'days', 'period'], defaults: { jql: '', days: 30, period: 'daily' } },
  'average-age': { name: 'Average age chart', desc: 'Average days unresolved issues have been open.', fields: ['source', 'days', 'period'], defaults: { jql: '', days: 30, period: 'weekly' } },
  'resolution-time': { name: 'Resolution time', desc: 'Average days taken to resolve issues.', fields: ['source', 'days', 'period'], defaults: { jql: '', days: 30, period: 'weekly' } },
  'sprint-burndown': { name: 'Sprint burndown', desc: "Burndown of a project's active sprint.", fields: ['project'], defaults: {} },
  'sprint-health': { name: 'Sprint health', desc: 'Time elapsed, work complete, scope change and blockers for the active sprint.', fields: ['project'], defaults: {} },
  'days-remaining': { name: 'Days remaining in sprint', desc: 'Countdown for the active sprint.', fields: ['project'], defaults: {} },
  text: { name: 'Text', desc: 'A note for the team. Supports **bold**, `code`, bullet lists and issue keys.', fields: ['text'], defaults: { text: '' } },
};

export function Gadget({ gadget, refreshKey }) {
  const C = { 'filter-results': IssuesGadget, 'assigned-to-me': IssuesGadget, 'watched-issues': IssuesGadget, 'activity-stream': ActivityGadget,
    'pie-chart': PieGadget, 'issue-statistics': StatsGadget, 'two-dimensional': TwoDGadget, 'created-vs-resolved': CvrGadget,
    'recently-created': RecentGadget, 'average-age': SeriesGadget, 'resolution-time': SeriesGadget,
    'sprint-burndown': BurndownGadget, 'sprint-health': HealthGadget, 'days-remaining': DaysGadget, text: TextGadget }[gadget.type];
  return C ? <C key={refreshKey} gadget={gadget} /> : <p className="muted">Unknown gadget.</p>;
}

function useData(fn, deps) {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    let live = true;
    setState({ data: null, error: null });
    fn().then((data) => live && setState({ data, error: null })).catch((error) => live && setState({ data: null, error }));
    return () => { live = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
const Loading = ({ error }) => (error ? <div className="banner banner-error small">{error.message}</div> : <Spinner />);
const issuesLink = (jql) => `/issues?jql=${encodeURIComponent(jql || 'ORDER BY updated DESC')}`;

function IssuesGadget({ gadget }) {
  const c = gadget.config;
  const jql = gadget.type === 'assigned-to-me' ? 'assignee = currentUser() AND resolution = Unresolved ORDER BY priority DESC, updated DESC'
    : gadget.type === 'watched-issues' ? 'watcher = currentUser() ORDER BY updated DESC' : c.jql;
  const { data, error } = useData(() => api.gadget('issues', { jql, maxResults: c.maxResults ?? 10 }), [jql, c.maxResults]);
  if (!data) return <Loading error={error} />;
  if (!data.issues.length) return <p className="muted small">No issues.</p>;
  return (
    <>
      <table className="table gadget-table">
        <thead><tr><th>T</th><th>Key</th><th>Summary</th><th>P</th><th>Status</th><th /></tr></thead>
        <tbody>
          {data.issues.map((i) => (
            <tr key={i.key}>
              <td><IssueTypeIcon type={i.fields.issuetype.name} /></td>
              <td className="nowrap"><Link to={`/browse/${i.key}`}>{i.key}</Link></td>
              <td className="summary-cell">{i.fields.summary}</td>
              <td><PriorityIcon priority={i.fields.priority.name} /></td>
              <td><StatusLozenge status={i.fields.status} /></td>
              <td><Avatar user={i.fields.assignee} size={20} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="gadget-foot small"><Link to={issuesLink(jql)}>{data.total > data.issues.length ? `Showing ${data.issues.length} of ${data.total}. View all` : 'View in issue search'}</Link></div>
    </>
  );
}

function ActivityGadget({ gadget }) {
  const { data, error } = useData(() => api.gadget('activity', { jql: gadget.config.jql, limit: gadget.config.limit ?? 15 }), [gadget.config.jql, gadget.config.limit]);
  if (!data) return <Loading error={error} />;
  if (!data.items.length) return <p className="muted small">No activity yet.</p>;
  return (
    <ul className="activity-list">
      {data.items.map((a, i) => (
        <li key={i}>
          <Avatar user={a.author} size={24} />
          <div className="grow">
            <div><strong>{a.author?.displayName ?? 'Someone'}</strong>{' '}
              {a.kind === 'created' ? 'created' : a.kind === 'commented' ? 'commented on'
                : a.field === 'Attachment' ? (a.toString ? <>attached <b>{a.toString}</b> to</> : <>removed attachment <b>{a.fromString}</b> from</>)
                : <>changed <b>{a.field}</b>{a.toString ? <> to <b>{a.toString}</b></> : ''} on</>}{' '}
              <Link to={`/browse/${a.issue.key}`}>{a.issue.key}</Link> <span className="muted">{a.issue.summary}</span>
            </div>
            {a.body && <div className="activity-quote small">{a.body}</div>}
            <div className="muted small">{timeAgo(a.time)}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function PieGadget({ gadget }) {
  const c = gadget.config;
  const { data, error } = useData(() => api.gadget('stats', { jql: c.jql, statType: c.statType }), [c.jql, c.statType]);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <div className="muted small gadget-sub">By {data.label.toLowerCase()} · total {data.total}</div>
      <DonutChart rows={data.rows} total={data.total} />
    </>
  );
}

function StatsGadget({ gadget }) {
  const c = gadget.config;
  const { data, error } = useData(() => api.gadget('stats', { jql: c.jql, statType: c.statType }), [c.jql, c.statType]);
  if (!data) return <Loading error={error} />;
  if (!data.total) return <p className="muted small">No issues match this filter.</p>;
  const max = Math.max(...data.rows.map((r) => r.count));
  return (
    <table className="table gadget-table">
      <thead><tr><th>{data.label}</th><th className="num">Count</th><th style={{ width: '40%' }}>Percentage</th></tr></thead>
      <tbody>
        {data.rows.map((r) => (
          <tr key={r.key}>
            <td><Link to={issuesLink(r.jql)}>{r.label}</Link></td>
            <td className="num">{r.count}</td>
            <td><div className="stat-bar"><div style={{ width: `${(r.count / max) * 100}%`, background: CATEGORICAL[0] }} /><span className="small">{Math.round((r.count / data.total) * 100)}%</span></div></td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td><strong>Total</strong></td><td className="num"><strong>{data.total}</strong></td><td /></tr></tfoot>
    </table>
  );
}

function TwoDGadget({ gadget }) {
  const c = gadget.config;
  const { data, error } = useData(() => api.gadget('twodimensional', { jql: c.jql, xstattype: c.xStatType, ystattype: c.yStatType }), [c.jql, c.xStatType, c.yStatType]);
  if (!data) return <Loading error={error} />;
  if (!data.total) return <p className="muted small">No issues match this filter.</p>;
  return (
    <div className="table-wrap">
      <table className="table gadget-table twod">
        <thead><tr><th />{data.xHeaders.map((h) => <th key={h.key} className="num"><Link to={issuesLink(h.jql)}>{h.label}</Link></th>)}<th className="num">T:</th></tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.key}>
              <th><Link to={issuesLink(r.jql)}>{r.label}</Link></th>
              {r.cells.map((cell, i) => <td key={i} className="num">{cell.count ? <Link to={issuesLink(cell.jql)}>{cell.count}</Link> : <span className="muted">0</span>}</td>)}
              <td className="num"><strong>{r.total}</strong></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><th>T:</th>{data.xHeaders.map((h, i) => <td key={h.key} className="num"><strong>{data.rows.reduce((a, r) => a + r.cells[i].count, 0)}</strong></td>)}<td className="num"><strong>{data.total}</strong></td></tr></tfoot>
      </table>
    </div>
  );
}

const periodLabel = (iso, period) => (period === 'monthly' ? new Date(iso).toLocaleDateString(undefined, { month: 'short' }) : fmtDay(iso));

function CvrGadget({ gadget }) {
  const c = gadget.config;
  const { data, error } = useData(() => api.gadget('createdvsresolved', { jql: c.jql, days: c.days, period: c.period, cumulative: c.cumulative ? 'true' : '' }), [c.jql, c.days, c.period, c.cumulative]);
  if (!data) return <Loading error={error} />;
  const rows = data.periods.map((p) => ({ label: periodLabel(p.start, c.period), created: p.created, resolved: p.resolved }));
  return (
    <>
      <div className="muted small gadget-sub">{data.totals.created} created and {data.totals.resolved} resolved in the last {c.days ?? 30} days</div>
      <LineChart data={rows} series={[{ key: 'created', label: 'Created', color: CATEGORICAL[0] }, { key: 'resolved', label: 'Resolved', color: CATEGORICAL[1] }]} />
    </>
  );
}

function RecentGadget({ gadget }) {
  const c = gadget.config;
  const { data, error } = useData(() => api.gadget('timeseries', { metric: 'recentlycreated', jql: c.jql, days: c.days, period: c.period }), [c.jql, c.days, c.period]);
  if (!data) return <Loading error={error} />;
  const rows = data.periods.map((p) => ({ label: periodLabel(p.start, c.period), resolved: p.resolved, unresolved: p.unresolved }));
  return <BarChart stacked data={rows} series={[{ key: 'unresolved', label: 'Unresolved', color: CATEGORICAL[0] }, { key: 'resolved', label: 'Resolved', color: CATEGORICAL[1] }]} />;
}

function SeriesGadget({ gadget }) {
  const c = gadget.config;
  const metric = gadget.type === 'average-age' ? 'averageage' : 'resolutiontime';
  const { data, error } = useData(() => api.gadget('timeseries', { metric, jql: c.jql, days: c.days, period: c.period }), [metric, c.jql, c.days, c.period]);
  if (!data) return <Loading error={error} />;
  const label = metric === 'averageage' ? 'Average age (days)' : 'Days to resolve';
  const rows = data.periods.map((p) => ({ label: periodLabel(p.start, c.period), value: p.value }));
  return (
    <>
      <div className="muted small gadget-sub">{label}</div>
      <BarChart data={rows} series={[{ key: 'value', label, color: CATEGORICAL[0] }]} unit=" days" />
    </>
  );
}

function useActiveSprint(projectKey) {
  return useData(async () => {
    if (!projectKey) throw new Error('Choose a project in this gadget\'s settings.');
    const board = await api.boardIssues(projectKey);
    if (!board.sprint) return { board, report: null };
    return { board, report: await api.sprintReport(board.sprint.id) };
  }, [projectKey]);
}

function BurndownGadget({ gadget }) {
  const { data, error } = useActiveSprint(gadget.config.projectKey);
  if (!data) return <Loading error={error} />;
  if (!data.report) return <p className="muted small">{gadget.config.projectKey} has no active sprint.</p>;
  return (
    <>
      <div className="muted small gadget-sub"><Link to={`/projects/${gadget.config.projectKey}/reports/sprint?sprint=${data.board.sprint.id}`}>{data.board.sprint.name}</Link></div>
      <BurndownChart burndown={data.report.burndown} height={200} />
    </>
  );
}

function HealthGadget({ gadget }) {
  const { data, error } = useActiveSprint(gadget.config.projectKey);
  if (!data) return <Loading error={error} />;
  if (!data.report) return <p className="muted small">{gadget.config.projectKey} has no active sprint.</p>;
  const { board, report } = data;
  const s = board.sprint;
  const t0 = Date.parse(s.startDate), t1 = Date.parse(s.endDate);
  const elapsed = Math.max(0, Math.min(100, Math.round(((Date.now() - t0) / (t1 - t0)) * 100)));
  const pts = { todo: 0, inprogress: 0, done: 0 };
  board.issues.forEach((i) => { pts[catKey(i.fields.status)] += i.fields.storyPoints ?? 0; });
  const total = pts.todo + pts.inprogress + pts.done;
  const complete = total ? Math.round((pts.done / total) * 100) : 0;
  const c = report.contents;
  const scope = c.committedAtStartEstimateSum ? Math.round(((c.addedDuringSprintEstimateSum + c.puntedIssuesEstimateSum) / c.committedAtStartEstimateSum) * 100) : 0;
  const blockers = board.issues.filter((i) => i.fields.priority.name === 'Highest' && catKey(i.fields.status) !== 'done');
  return (
    <div className="health">
      <div className="muted small gadget-sub">{s.name}</div>
      <div className="seg-bar" title={`To Do ${pts.todo} · In Progress ${pts.inprogress} · Done ${pts.done}`}>
        {['todo', 'inprogress', 'done'].map((k) => pts[k] > 0 && <div key={k} className={`seg-${k}`} style={{ flex: pts[k] }}>{pts[k]}</div>)}
      </div>
      <div className="health-grid">
        <div><div className="stat-label">Time elapsed</div><div className="stat-value">{elapsed}%</div></div>
        <div><div className="stat-label">Work complete</div><div className="stat-value">{complete}%</div></div>
        <div><div className="stat-label">Scope change</div><div className="stat-value">{scope}%</div></div>
        <div><div className="stat-label">Blockers</div><div className="stat-value">{blockers.length}</div></div>
      </div>
      {blockers.length > 0 && <div className="small">Highest priority open: {blockers.map((b) => <Link key={b.key} to={`/browse/${b.key}`} className="blocker">{b.key}</Link>)}</div>}
    </div>
  );
}

function DaysGadget({ gadget }) {
  const { data, error } = useData(() => (gadget.config.projectKey ? api.boardIssues(gadget.config.projectKey) : Promise.reject(new Error('Choose a project in this gadget\'s settings.'))), [gadget.config.projectKey]);
  if (!data) return <Loading error={error} />;
  if (!data.sprint) return <p className="muted small">{gadget.config.projectKey} has no active sprint.</p>;
  const d = Math.ceil((Date.parse(data.sprint.endDate) - Date.now()) / 864e5);
  return (
    <div className="days-left">
      <div className="hero-number">{Math.abs(d)}</div>
      <div>{d >= 0 ? `day${d === 1 ? '' : 's'} remaining` : `day${d === -1 ? '' : 's'} overdue`}</div>
      <div className="muted small">{data.sprint.name} ends {new Date(data.sprint.endDate).toLocaleDateString()}</div>
    </div>
  );
}

function TextGadget({ gadget }) {
  return gadget.config.text ? <RichText text={gadget.config.text} /> : <p className="muted small">Empty note. Edit the gadget to add text.</p>;
}

/** Settings form for a gadget, driven by its `fields` list. */
export function GadgetConfigForm({ gadget, onChange }) {
  const { projects } = useApp();
  const [filters, setFilters] = useState([]);
  const [statTypes, setStatTypes] = useState([]);
  useEffect(() => { api.filters().then(setFilters); api.statTypes().then(setStatTypes); }, []);
  const def = GADGETS[gadget.type];
  const c = gadget.config;
  const set = (patch) => onChange({ ...gadget, config: { ...c, ...patch } });
  const statSelect = (key, label) => (
    <label key={key}>{label}
      <Select value={c[key] ?? ''} onChange={(e) => set({ [key]: e.target.value })}>{statTypes.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>
    </label>
  );
  return (
    <div className="form">
      <label>Title <input value={gadget.title} placeholder={def.name} onChange={(e) => onChange({ ...gadget, title: e.target.value })} /></label>
      {def.fields.map((f) => {
        switch (f) {
          case 'source': return (
            <div key={f} className="form">
              <label>Saved filter
                <Select value={filters.find((x) => x.jql === c.jql)?.id ?? ''} onChange={(e) => { const fl = filters.find((x) => x.id === e.target.value); if (fl) set({ jql: fl.jql }); }}>
                  <option value="">Custom JQL (below)</option>
                  {filters.map((fl) => <option key={fl.id} value={fl.id}>{fl.name}</option>)}
                </Select>
              </label>
              <label>JQL <textarea className="jql-input" rows={2} value={c.jql ?? ''} placeholder="Leave empty for all issues" onChange={(e) => set({ jql: e.target.value })} /></label>
            </div>
          );
          case 'stat': return statSelect('statType', 'Statistic type');
          case 'xstat': return statSelect('xStatType', 'X axis (columns)');
          case 'ystat': return statSelect('yStatType', 'Y axis (rows)');
          case 'days': return <label key={f}>Days previously <input type="number" min="1" max="365" value={c.days ?? 30} onChange={(e) => set({ days: Number(e.target.value) })} /></label>;
          case 'period': return (
            <label key={f}>Period <Select value={c.period ?? 'daily'} onChange={(e) => set({ period: e.target.value })}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></Select></label>
          );
          case 'cumulative': return <label key={f} className="checkbox"><input type="checkbox" checked={!!c.cumulative} onChange={(e) => set({ cumulative: e.target.checked })} /> Cumulative totals</label>;
          case 'max': return <label key={f}>Number of results <input type="number" min="1" max="50" value={c.maxResults ?? 10} onChange={(e) => set({ maxResults: Number(e.target.value) })} /></label>;
          case 'limit': return <label key={f}>Number of entries <input type="number" min="1" max="100" value={c.limit ?? 15} onChange={(e) => set({ limit: Number(e.target.value) })} /></label>;
          case 'project': return (
            <label key={f}>Project (board)
              <Select value={c.projectKey ?? ''} onChange={(e) => set({ projectKey: e.target.value })}>
                <option value="">Choose…</option>
                {projects.filter((p) => p.projectTypeKey === 'scrum').map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
              </Select>
            </label>
          );
          case 'text': return <label key={f}>Text <textarea rows={6} value={c.text ?? ''} onChange={(e) => set({ text: e.target.value })} /></label>;
          default: return null;
        }
      })}
    </div>
  );
}
