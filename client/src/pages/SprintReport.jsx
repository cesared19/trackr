import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { BurndownChart } from '../components/charts.jsx';
import { Avatar, ErrorBanner, IssueTypeIcon, PriorityIcon, Spinner, StatusLozenge, formatDate } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { tr, locale } from '../i18n.js';

export default function SprintReport() {
  const { projectKey } = useParams();
  const { projects } = useApp();
  const project = projects.find((p) => p.key === projectKey);
  const [params, setParams] = useSearchParams();
  const [sprints, setSprints] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [metric, setMetric] = useState('points');
  const [showLog, setShowLog] = useState(false);

  useEffect(() => {
    api.sprints(projectKey, 'active,closed').then((r) => {
      const list = r.values.slice().sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''));
      setSprints(list);
      if (!params.get('sprint') && list[0]) setParams({ sprint: String(list[0].id) }, { replace: true });
    });
  }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const sprintId = params.get('sprint');
  useEffect(() => {
    if (!sprintId) return;
    setReport(null); setError(null);
    api.sprintReport(sprintId).then(setReport).catch(setError);
  }, [sprintId]);

  if (!sprints || !project) return <div className="page"><Spinner /></div>;
  const c = report?.contents;
  const s = report?.sprint;

  return (
    <div className="page">
      <div className="crumbs muted small"><Link to="/projects">{tr("Projects")}</Link> / <Link to={`/projects/${projectKey}`}>{project.name}</Link> / <Link to={`/projects/${projectKey}/reports`}>{tr("Reports")}</Link></div>
      <div className="page-head">
        <h1>{tr("Sprint report")}</h1>
        <div className="head-actions">
          <Select value={sprintId ?? ''} onChange={(e) => setParams({ sprint: e.target.value })} aria-label={tr("Sprint")}>
            {sprints.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}{sp.state === 'active' ? tr(" (active)") : ''}</option>)}
          </Select>
        </div>
      </div>
      {!sprints.length && <p className="muted">{tr("No sprints have been started in this project yet.")}</p>}
      <ErrorBanner error={error} />
      {sprintId && !report && !error && <Spinner />}
      {report && (
        <>
          <div className="report-meta">
            <span className={`lozenge ${s.state === 'active' ? 'lozenge-inprogress' : 'lozenge-done'}`}>{s.state === 'active' ? tr("Active") : tr("Closed")}</span>
            <span><strong>{formatDate(s.startDate)}</strong> – <strong>{formatDate(s.endDate)}</strong></span>
            {s.completeDate && <span className="muted">{tr("Completed")} {formatDate(s.completeDate)}</span>}
            {s.goal && <span className="muted">{tr("Goal:")} {s.goal}</span>}
            <Link to={`/issues?jql=${encodeURIComponent(`sprint = ${s.id} ORDER BY rank`)}`}>{tr("View in issue search")}</Link>
          </div>

          <div className="stat-tiles stat-tiles-5">
            <Stat label={tr("Committed at start")} value={c.committedAtStartEstimateSum} />
            <Stat label={tr("Added during sprint")} value={c.addedDuringSprintEstimateSum} prefix="+" />
            <Stat label={tr("Removed")} value={c.puntedIssuesEstimateSum} prefix="−" />
            <Stat label={tr("Completed")} value={c.completedIssuesEstimateSum} cls="stat-done" />
            <Stat label={tr("Not completed")} value={c.issuesNotCompletedEstimateSum} cls="stat-inprogress" />
          </div>

          <section className="report-card">
            <div className="section-head">
              <h3>{tr("Burndown")}</h3>
              <div className="seg">
                <button className={metric === 'points' ? 'on' : ''} onClick={() => setMetric('points')}>{tr("Story points")}</button>
                <button className={metric === 'issues' ? 'on' : ''} onClick={() => setMetric('issues')}>{tr("Issue count")}</button>
              </div>
            </div>
            <BurndownChart burndown={report.burndown} metric={metric} />
            <button className="link-btn small" onClick={() => setShowLog(!showLog)}>{showLog ? tr("Hide") : tr("Show")} {tr("event log (")}{report.burndown.events.length})</button>
            {showLog && <EventLog burndown={report.burndown} metric={metric} />}
          </section>

          <IssueSection title={tr("Completed issues")} list={c.completedIssues} added={c.issueKeysAddedDuringSprint} total={c.completedIssuesEstimateSum} />
          <IssueSection title={tr("Issues not completed")} list={c.issuesNotCompletedInCurrentSprint} added={c.issueKeysAddedDuringSprint} total={c.issuesNotCompletedEstimateSum} />
          <IssueSection title={tr("Issues completed outside of this sprint")} list={c.issuesCompletedInAnotherSprint} added={c.issueKeysAddedDuringSprint} total={c.issuesCompletedInAnotherSprintEstimateSum} hideEmpty />
          <IssueSection title={tr("Issues removed from sprint")} list={c.puntedIssues} added={c.issueKeysAddedDuringSprint} total={c.puntedIssuesEstimateSum} />
          <p className="muted small">{tr("* Issue added to sprint after start time")}</p>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, prefix = '', cls = '' }) {
  return (
    <div className={`stat-tile ${cls}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value ? prefix : ''}{value}<span className="stat-unit"> {tr("pts")}</span></div>
    </div>
  );
}

function IssueSection({ title, list, added, total, hideEmpty }) {
  if (hideEmpty && !list.length) return null;
  return (
    <section className="report-card">
      <div className="section-head">
        <h3>{title} <span className="muted small">({list.length})</span></h3>
        {list.length > 0 && <Link className="small" to={`/issues?jql=${encodeURIComponent(`key in (${list.map((i) => i.key).join(', ')}) ORDER BY rank`)}`}>{tr("View in issue search")}</Link>}
      </div>
      {!list.length ? <p className="muted small">{tr("None.")}</p> : (
        <table className="table">
          <thead><tr><th>{tr("Key")}</th><th>{tr("Summary")}</th><th>{tr("Issue type")}</th><th>{tr("Priority")}</th><th>{tr("Assignee")}</th><th>{tr("Status")}</th><th className="num">{tr("Story points")}</th></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.key}>
                <td className="nowrap"><Link to={`/browse/${i.key}`}>{i.key}</Link>{added[i.key] && <span title={tr("Added after the sprint started")}> *</span>}</td>
                <td>{i.fields.summary}</td>
                <td><span className="cell-user"><IssueTypeIcon type={i.fields.issuetype.name} /> {tr(i.fields.issuetype.name)}</span></td>
                <td><span className="cell-user"><PriorityIcon priority={i.fields.priority.name} /> {tr(i.fields.priority.name)}</span></td>
                <td><span className="cell-user"><Avatar user={i.fields.assignee} size={20} /> {i.fields.assignee?.displayName ?? tr("Unassigned")}</span></td>
                <td><StatusLozenge status={i.fields.status} /></td>
                <td className="num nowrap">{i.estimate.changed ? <><s className="muted">{i.estimate.initial ?? '-'}</s> → {i.estimate.final ?? '-'}</> : (i.estimate.final ?? '-')}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={6} className="muted small">{tr("Total")}</td><td className="num"><strong>{total}</strong></td></tr></tfoot>
        </table>
      )}
    </section>
  );
}

function EventLog({ burndown, metric }) {
  const key = metric === 'points' ? 'remaining' : 'remainingIssues';
  let prev = metric === 'points' ? burndown.startValue : burndown.startIssues;
  return (
    <table className="table">
      <thead><tr><th>{tr("Date")}</th><th>{tr("Issue")}</th><th>{tr("Event type")}</th><th>{tr("Event detail")}</th><th className="num">{tr("Inc.")}</th><th className="num">{tr("Dec.")}</th><th className="num">{tr("Remaining")}</th></tr></thead>
      <tbody>
        <tr><td>{new Date(burndown.startTime).toLocaleString(locale())}</td><td colSpan={5}>{tr("Sprint start")}</td><td className="num">{prev}</td></tr>
        {burndown.events.map((e, i) => {
          const delta = e[key] - prev;
          prev = e[key];
          return (
            <tr key={i}>
              <td className="nowrap">{new Date(e.time).toLocaleString(locale())}</td>
              <td><Link to={`/browse/${e.key}`}>{e.key}</Link> <span className="muted small">{e.summary}</span></td>
              <td>{e.eventType}</td><td>{e.detail}</td>
              <td className="num">{delta > 0 ? delta : ''}</td><td className="num">{delta < 0 ? -delta : ''}</td>
              <td className="num">{e[key]}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
