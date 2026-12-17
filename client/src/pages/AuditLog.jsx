import { useCallback, useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../api.js';
import { ErrorBanner, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import DatePicker from '../components/DatePicker.jsx';
import { tr, locale } from '../i18n.js';

const CATEGORIES = ['Sign-in', 'People', 'Groups', 'Projects', 'Permissions', 'Workflows', 'Fields', 'Automation', 'Docs', 'Settings', 'Tokens', 'Issues', 'Imports'];
const FAILED = /^(Failed|Sign-in blocked|Password sign-in refused)/;

/**
 * The audit log: who changed what in administration and permissions, and who signed in. System settings show all of
 * it (with `projectKey` unset); Project settings show the lines about that project.
 */
export default function AuditLog({ projectKey }) {
  const [filters, setFilters] = useState({ category: '', q: '', from: '', to: '' });
  const [rows, setRows] = useState(null);
  const [more, setMore] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const typing = useRef(null);
  const query = useCallback((extra = {}) => ({ ...(projectKey ? { project: projectKey } : {}), ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), ...extra }), [filters, projectKey]);
  const load = useCallback(() => {
    setError(null);
    api.auditLog(query()).then((r) => { setRows(r.entries); setMore(r.nextBefore); }).catch(setError);
  }, [query]);
  useEffect(() => { clearTimeout(typing.current); typing.current = setTimeout(load, 250); return () => clearTimeout(typing.current); }, [load]);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const loadMore = () => api.auditLog(query({ before: more })).then((r) => { setRows((x) => [...x, ...r.entries]); setMore(r.nextBefore); }).catch(setError);
  const csv = async () => {
    try {
      const blob = await api.auditCsv(query());
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `trackr-audit${projectKey ? `-${projectKey}` : ''}-${new Date().toISOString().slice(0, 10)}.csv` });
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) { setError(e); }
  };
  return (
    <div className="audit">
      <p className="muted">{projectKey
        ? tr("Changes to this project's settings, access, permissions, workflow, fields, security levels and automation, and deleted issues.")
        : tr("Sign-ins (and failed attempts), people, groups, projects, permissions, settings, tokens, webhooks, imports and deletions. Secret values are never written down. Lines are kept for 400 days.")}</p>
      <div className="toolbar audit-filters">
        <input type="search" placeholder={tr("Search who, what or where")} aria-label={tr("Search the audit log")} value={filters.q} onChange={set('q')} style={{ width: 240 }} />
        <Select value={filters.category} onChange={set('category')} aria-label={tr("Category")} style={{ width: 'auto' }}>
          <option value="">{tr("All categories")}</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{tr(c)}</option>)}
        </Select>
        <DatePicker value={filters.from} onChange={set('from')} aria-label={tr("From")} placeholder={tr("From")} max={filters.to || undefined} />
        <DatePicker value={filters.to} onChange={set('to')} aria-label={tr("To")} placeholder={tr("To")} min={filters.from || undefined} />
        <span className="grow" />
        <button type="button" className="btn" onClick={csv}><Download size={15} /> {tr("Download CSV")}</button>
      </div>
      <ErrorBanner error={error} />
      {!rows ? <Spinner /> : !rows.length ? <p className="muted">{tr("Nothing here")}{Object.values(filters).some(Boolean) ? tr(" matches.") : tr(" yet.")}</p> : (
        <table className="table audit-table">
          <thead><tr><th>{tr("When")}</th><th>{tr("Who")}</th><th>{tr("Category")}</th><th>{tr("What")}</th><th>{tr("To")}</th>{!projectKey && <th>{tr("Project")}</th>}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={open === r.id ? 'open' : ''} onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                <td className="small nowrap" title={new Date(r.at).toLocaleString(locale())}>{timeAgo(r.at)}</td>
                <td className="small">{r.actor}{r.ip && <div className="muted">{r.ip}</div>}</td>
                <td><span className="lozenge">{r.category}</span></td>
                <td className={FAILED.test(r.action) ? 'text-danger' : ''}>{r.action}{open === r.id && r.details && <div className="muted small audit-details">{r.details}</div>}</td>
                <td className="small">{r.target}</td>
                {!projectKey && <td className="small">{r.project}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more && <button type="button" className="btn" onClick={loadMore}>{tr("Show older")}</button>}
    </div>
  );
}
