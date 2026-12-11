import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, Spinner } from '../components/ui.jsx';
import FilterForm, { FilterStar, sharingText } from '../components/FilterForm.jsx';

const TABS = [
  ['starred', 'Starred', (f) => f.favourite],
  ['mine', 'My filters', (f, me) => f.owner?.accountId === me.accountId],
  ['all', 'All filters', () => true],
];

export default function Filters() {
  const { user, toast } = useApp();
  const [filters, setFilters] = useState(null);
  const [tab, setTab] = useState(null);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const load = () => api.filters().then((fs) => {
    setFilters(fs);
    // open on Starred when you have some
    setTab((t) => t ?? (fs.some((f) => f.favourite) ? 'starred' : 'all'));
  });
  useEffect(() => { load(); }, []);
  if (!filters) return <div className="page"><Spinner /></div>;
  const replace = (f) => setFilters((fs) => fs.map((x) => (x.id === f.id ? f : x)));
  const [, , pick] = TABS.find(([k]) => k === tab);
  const shown = filters.filter((f) => pick(f, user) && (!q || f.name.toLowerCase().includes(q.toLowerCase())));

  return (
    <div className="page">
      <div className="page-head"><h1>Filters</h1><Link className="btn btn-primary" to="/issues">Create filter</Link></div>
      <div className="tabs filter-tabs" role="tablist">
        {TABS.map(([k, label, f]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label} <span className="count">{filters.filter((x) => f(x, user)).length}</span>
          </button>
        ))}
        <span className="spacer" />
        <input className="filter-search" placeholder="Search filters" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search filters" />
      </div>
      <div className="table-wrap">
        <table className="table filters-table">
          <thead><tr><th aria-label="Starred" /><th>Name</th><th>Owner</th><th>Shared with</th><th>Starred by</th><th /></tr></thead>
          <tbody>
            {shown.map((f) => (
              <tr key={f.id}>
                <td><FilterStar filter={f} onChange={replace} /></td>
                <td>
                  <Link to={`/issues?jql=${encodeURIComponent(f.jql)}&filter=${f.id}`}>{f.name}</Link>
                  {f.description && <div className="muted small">{f.description}</div>}
                  <div><code className="small muted">{f.jql}</code></div>
                </td>
                <td><span className="cell-user"><Avatar user={f.owner} size={20} /> {f.owner?.displayName}</span></td>
                <td className="small">{sharingText(f)}</td>
                <td className="small">{f.favouritedCount} {f.favouritedCount === 1 ? 'person' : 'people'}</td>
                <td>{f.editable && (<span className="row-actions filter-actions">
                  <button className="link-btn" onClick={() => setEditing(f)}>Edit</button>
                  <button className="link-btn danger" onClick={async () => { if (confirm(`Delete filter "${f.name}"?`)) { await api.deleteFilter(f.id); toast('Filter deleted'); load(); } }}>Delete</button>
                </span>)}</td>
              </tr>
            ))}
            {!shown.length && (
              <tr><td colSpan={6} className="muted empty">
                {q ? 'No filters match.' : tab === 'starred' ? 'Star a filter to keep it here and in the Filters menu.' : tab === 'mine' ? 'You have no saved filters yet. Run a search and click “Save filter”.' : 'No saved filters yet. Run a search and click “Save filter”.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {editing && <FilterForm filter={editing} onClose={() => setEditing(null)} onSaved={(f) => { replace(f); setEditing(null); toast(`Filter "${f.name}" saved.`, 'success'); }} />}
    </div>
  );
}
