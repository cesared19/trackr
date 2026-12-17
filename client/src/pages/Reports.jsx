import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, ErrorBanner, Spinner, catKey } from '../components/ui.jsx';
import { ControlChart, CumulativeFlowChart } from '../components/FlowCharts.jsx';
import { tr } from '../i18n.js';

export default function Reports() {
  const { projectKey } = useParams();
  const { projects, version, can } = useApp();
  const project = projects.find((p) => p.key === projectKey);
  const [velocity, setVelocity] = useState(null);
  const [board, setBoard] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    api.velocity(projectKey).then(setVelocity);
    api.boardIssues(projectKey).then(setBoard);
    api.search(`project = ${projectKey} AND resolution = Unresolved AND type != Epic`, 0, 1000).then(setOpen);
  }, [projectKey, version]);

  if (!velocity || !board || !open || !project) return <div className="page"><Spinner /></div>;

  // Current sprint progress (stat tiles — a single headline per category, no chart needed)
  const cat = { todo: { n: 0, pts: 0 }, inprogress: { n: 0, pts: 0 }, done: { n: 0, pts: 0 } };
  board.issues.forEach((i) => { const c = cat[catKey(i.fields.status)]; c.n++; c.pts += i.fields.storyPoints ?? 0; });

  // Workload: open issues per assignee
  const load = new Map();
  open.issues.forEach((i) => {
    const k = i.fields.assignee?.accountId ?? '';
    if (!load.has(k)) load.set(k, { user: i.fields.assignee, n: 0, pts: 0 });
    const r = load.get(k); r.n++; r.pts += i.fields.storyPoints ?? 0;
  });
  const workload = [...load.values()].sort((a, b) => b.pts - a.pts || b.n - a.n);

  return (
    <div className="page">
      <div className="crumbs muted small"><Link to="/projects">{tr("Projects")}</Link> / <Link to={`/projects/${projectKey}`}>{project.name}</Link></div>
      <h1>{tr("Reports")}</h1>
      {project.projectTypeKey === 'scrum' && (
        <div className="report-links">
          <Link to={`/projects/${projectKey}/reports/sprint`} className="report-link">
            <strong>{tr("Sprint report & burndown")}</strong>
            <span className="muted small">{tr("Burndown, completed and incomplete work, scope added or removed mid-sprint, and the full event log.")}</span>
          </Link>
          {can('dashboards') && <Link to="/dashboards" className="report-link">
            <strong>{tr("Dashboards")}</strong>
            <span className="muted small">{tr("Pie charts, created vs resolved, two-dimensional statistics, sprint health and more.")}</span>
          </Link>}
        </div>
      )}

      {project.projectTypeKey === 'scrum' && (
        <section className="report-card">
          <h3>{board.sprint ? tr("{0} progress", [board.sprint.name]) : tr("No active sprint")}</h3>
          {board.sprint && (
            <div className="stat-tiles">
              {[['todo', tr("To Do")], ['inprogress', tr("In Progress")], ['done', tr("Done")]].map(([k, label]) => (
                <div key={k} className={`stat-tile stat-${k}`}>
                  <div className="stat-label">{label}</div>
                  <div className="stat-value">{cat[k].pts}<span className="stat-unit"> {tr("pts")}</span></div>
                  <div className="muted small">{cat[k].n} {tr("issue")}{cat[k].n === 1 ? '' : 's'}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {project.projectTypeKey === 'scrum' && (
        <section className="report-card">
          <h3>{tr("Velocity")}</h3>
          <p className="muted small">{tr("Story points committed and completed in the last")} {velocity.sprints.length || 0} {tr("sprints.")}</p>
          {velocity.sprints.length ? <VelocityChart sprints={velocity.sprints} /> : <p className="muted">{tr("Complete a sprint to see velocity.")}</p>}
        </section>
      )}

      <FlowReports projectKey={projectKey} version={version} />

      <section className="report-card">
        <h3>{tr("Workload")}</h3>
        <p className="muted small">{tr("Unresolved issues by assignee.")}</p>
        <table className="table">
          <thead><tr><th>{tr("Assignee")}</th><th className="num">{tr("Issues")}</th><th className="num">{tr("Story points")}</th><th /></tr></thead>
          <tbody>
            {workload.map((r) => (
              <tr key={r.user?.accountId ?? 'none'}>
                <td><span className="cell-user"><Avatar user={r.user} size={22} /> {r.user?.displayName ?? tr("Unassigned")}</span></td>
                <td className="num">{r.n}</td>
                <td className="num">{r.pts}</td>
                <td><Link to={`/issues?jql=${encodeURIComponent(`project = ${projectKey} AND resolution = Unresolved AND ${r.user ? `assignee = "${r.user.emailAddress}"` : 'assignee is EMPTY'}`)}`}>{tr("View issues")}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

const PERIODS = [[14, '2 weeks'], [30, '30 days'], [90, '90 days'], [180, '6 months']];

/** Cumulative flow and the control chart, for one period chosen above both. */
function FlowReports({ projectKey, version }) {
  const [days, setDays] = useState(30);
  const [measure, setMeasure] = useState('cycle');
  const [cfd, setCfd] = useState(null);
  const [control, setControl] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    setCfd(null); setControl(null);
    api.cumulativeFlow(projectKey, days).then(setCfd).catch(setError);
    api.controlChart(projectKey, days).then(setControl).catch(setError);
  }, [projectKey, days, version]);
  const st = control?.[measure];
  return (
    <>
      <div className="toolbar report-filters">
        <div className="segmented" role="group" aria-label={tr("Period")}>
          {PERIODS.map(([d, label]) => <button key={d} type="button" className={days === d ? 'active' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>{tr(label)}</button>)}
        </div>
      </div>
      <ErrorBanner error={error} />
      <section className="report-card">
        <h3>{tr("Cumulative flow")}</h3>
        <p className="muted small">{tr("Issues in each stage at the end of each day, epics left out. A widening In Progress band means work is piling up.")}</p>
        {!cfd ? <Spinner /> : <CumulativeFlowChart data={cfd} />}
      </section>
      <section className="report-card">
        <div className="report-card-head">
          <h3>{tr("Control chart")}</h3>
          <div className="segmented" role="group" aria-label={tr("Measure")}>
            <button type="button" className={measure === 'cycle' ? 'active' : ''} aria-pressed={measure === 'cycle'} onClick={() => setMeasure('cycle')}>{tr("Cycle time")}</button>
            <button type="button" className={measure === 'lead' ? 'active' : ''} aria-pressed={measure === 'lead'} onClick={() => setMeasure('lead')}>{tr("Lead time")}</button>
          </div>
        </div>
        <p className="muted small">{measure === 'cycle' ? tr("Cycle time: from when work first started to when the issue was resolved.") : tr("Lead time: from when the issue was created to when it was resolved.")} {tr("Each dot is an issue resolved in the period.")}</p>
        {!control ? <Spinner /> : !control.points.length ? <p className="muted">{tr("No issues were resolved in this period.")}</p> : (
          <>
            <div className="stat-tiles stat-tiles-small">
              <div className="stat-tile"><div className="stat-label">{tr("Issues")}</div><div className="stat-value">{st.count}</div></div>
              <div className="stat-tile"><div className="stat-label">{tr("Average")}</div><div className="stat-value">{st.average}<span className="stat-unit"> {tr("days")}</span></div></div>
              <div className="stat-tile"><div className="stat-label">{tr("Median")}</div><div className="stat-value">{st.median}<span className="stat-unit"> {tr("days")}</span></div></div>
              <div className="stat-tile"><div className="stat-label">{tr("85% within")}</div><div className="stat-value">{st.p85}<span className="stat-unit"> {tr("days")}</span></div></div>
            </div>
            <ControlChart data={control} measure={measure} />
          </>
        )}
      </section>
    </>
  );
}

const SERIES = [
  { key: 'committed', get label() { return tr('Committed'); }, cls: 'series-1' },
  { key: 'completed', get label() { return tr('Completed'); }, cls: 'series-2' },
];

function VelocityChart({ sprints }) {
  const [hover, setHover] = useState(null);
  const [asTable, setAsTable] = useState(false);
  const W = 640, H = 240, pad = { l: 36, r: 8, t: 12, b: 28 };
  const max = Math.max(1, ...sprints.flatMap((s) => [s.committed, s.completed]));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: 5 }, (_, i) => (top / 4) * i);
  const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const groupW = (W - pad.l - pad.r) / sprints.length;
  const barW = Math.min(28, (groupW - 16) / 2);
  const avg = sprints.reduce((a, s) => a + s.completed, 0) / sprints.length;

  return (
    <div className="chart">
      <div className="chart-bar">
        <div className="legend">
          {SERIES.map((s) => <span key={s.key} className="legend-item"><span className={`legend-swatch ${s.cls}`} />{s.label}</span>)}
          <span className="muted small">{tr("Average completed:")} {avg.toFixed(1)} {tr("pts")}</span>
        </div>
        <button className="link-btn small" onClick={() => setAsTable(!asTable)}>{asTable ? tr("Show chart") : tr("Show as table")}</button>
      </div>
      {asTable ? (
        <table className="table">
          <thead><tr><th>{tr("Sprint")}</th><th className="num">{tr("Committed")}</th><th className="num">{tr("Completed")}</th></tr></thead>
          <tbody>{sprints.map((s) => <tr key={s.id}><td>{s.name}</td><td className="num">{s.committed}</td><td className="num">{s.completed}</td></tr>)}</tbody>
        </table>
      ) : (
        <div className="chart-area">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("Velocity chart")}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
                <text x={pad.l - 6} y={y(t)} className="axis-label" textAnchor="end" dominantBaseline="middle">{t}</text>
              </g>
            ))}
            {sprints.map((s, i) => {
              const cx = pad.l + groupW * (i + 0.5);
              return (
                <g key={s.id} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect x={pad.l + groupW * i} y={pad.t} width={groupW} height={H - pad.t - pad.b} className={`hit ${hover === i ? 'on' : ''}`} />
                  {SERIES.map((ser, j) => {
                    const v = s[ser.key];
                    const x = cx - barW - 1 + j * (barW + 2); // 2px gap between adjacent bars
                    const h = Math.max(0, y(0) - y(v));
                    const r = Math.min(4, h / 2, barW / 2);
                    // rounded data-end (top), square at the baseline
                    const d = h > 0 ? `M${x},${y(0)} V${y(v) + r} Q${x},${y(v)} ${x + r},${y(v)} H${x + barW - r} Q${x + barW},${y(v)} ${x + barW},${y(v) + r} V${y(0)} Z` : '';
                    return <path key={ser.key} d={d} className={`bar ${ser.cls}`} />;
                  })}
                  <text x={cx} y={H - 8} className="axis-label" textAnchor="middle">{s.name.length > 16 ? s.name.slice(-12) : s.name}</text>
                </g>
              );
            })}
            <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="baseline" />
          </svg>
          {hover != null && (
            <div className="tooltip" style={{ left: `${((pad.l + groupW * (hover + 0.5)) / W) * 100}%` }}>
              <strong>{sprints[hover].name}</strong>
              {SERIES.map((ser) => <div key={ser.key}><span className={`legend-swatch ${ser.cls}`} />{ser.label}: {sprints[hover][ser.key]} {tr("pts")}</div>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
