import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { Avatar, Spinner } from '../components/ui.jsx';

export default function Filters() {
  const { user, toast } = useApp();
  const [filters, setFilters] = useState(null);
  const load = () => api.filters().then(setFilters);
  useEffect(() => { load(); }, []);
  if (!filters) return <div className="page"><Spinner /></div>;
  return (
    <div className="page">
      <div className="page-head"><h1>Filters</h1><Link className="btn btn-primary" to="/issues">Create filter</Link></div>
      <table className="table">
        <thead><tr><th>Name</th><th>JQL</th><th>Owner</th><th>Shared</th><th /></tr></thead>
        <tbody>
          {filters.map((f) => (
            <tr key={f.id}>
              <td><Link to={`/issues?jql=${encodeURIComponent(f.jql)}&filter=${f.id}`}>{f.name}</Link></td>
              <td><code className="small">{f.jql}</code></td>
              <td><span className="cell-user"><Avatar user={f.owner} size={20} /> {f.owner?.displayName}</span></td>
              <td>{f.shared ? 'Everyone' : 'Private'}</td>
              <td>{(f.owner?.accountId === user.accountId || user.role === 'admin') && (
                <button className="link-btn" onClick={async () => { if (confirm(`Delete filter "${f.name}"?`)) { await api.deleteFilter(f.id); toast('Filter deleted'); load(); } }}>Delete</button>
              )}</td>
            </tr>
          ))}
          {!filters.length && <tr><td colSpan={5} className="muted empty">No saved filters yet. Run a search and click “Save filter”.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
