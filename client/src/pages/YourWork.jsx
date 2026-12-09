import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ProjectAvatar } from '../components/Layout.jsx';
import { IssueTypeIcon, PriorityIcon, Spinner, StatusLozenge, timeAgo } from '../components/ui.jsx';

const TABS = {
  assigned: { label: 'Assigned to me', jql: 'assignee = currentUser() AND resolution = Unresolved ORDER BY priority DESC, updated DESC' },
  worked: { label: 'Worked on', jql: '(assignee = currentUser() OR reporter = currentUser()) AND updated >= -14d ORDER BY updated DESC' },
  watching: { label: 'Watching', jql: 'watcher = currentUser() ORDER BY updated DESC' },
};

export default function YourWork() {
  const { projects, version } = useApp();
  const [tab, setTab] = useState('assigned');
  const [data, setData] = useState(null);
  useEffect(() => { setData(null); api.search(TABS[tab].jql, 0, 100).then(setData); }, [tab, version]);

  return (
    <div className="page">
      <h1>Your work</h1>
      <div className="section-head"><h3>Recent projects</h3><Link to="/projects">View all projects</Link></div>
      <div className="project-cards">
        {projects.slice(0, 6).map((p) => (
          <Link key={p.key} to={`/projects/${p.key}`} className="project-card">
            <div className="project-card-head"><ProjectAvatar project={p} size={28} /><div><strong>{p.name}</strong><div className="muted small">{p.projectTypeKey === 'scrum' ? 'Scrum' : 'Kanban'} project</div></div></div>
            <div className="small">{p.openIssueCount} open issues</div>
          </Link>
        ))}
      </div>
      <div className="tabs">
        {Object.entries(TABS).map(([k, t]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
            {t.label}{tab === k && data ? <span className="count">{data.total}</span> : null}
          </button>
        ))}
      </div>
      {!data ? <Spinner /> : data.issues.length === 0 ? <p className="muted empty">Nothing here yet.</p> : (
        <div className="work-list">
          {data.issues.map((i) => (
            <Link key={i.key} to={`/browse/${i.key}`} className="work-row">
              <IssueTypeIcon type={i.fields.issuetype.name} />
              <div className="grow">
                <div>{i.fields.summary}</div>
                <div className="muted small">{i.key} · {i.fields.project.name}</div>
              </div>
              <PriorityIcon priority={i.fields.priority.name} />
              <StatusLozenge status={i.fields.status} />
              <span className="muted small nowrap">Updated {timeAgo(i.fields.updated)}</span>
            </Link>
          ))}
        </div>
      )}
      <p className="muted small"><Link to={`/issues?jql=${encodeURIComponent(TABS[tab].jql)}`}>Open in issue search →</Link></p>
    </div>
  );
}
