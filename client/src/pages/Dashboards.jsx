import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, MoreHorizontal, Settings2, X } from 'lucide-react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { GADGETS, Gadget, GadgetConfigForm } from '../components/Gadgets.jsx';
import { Avatar, Dropdown, ErrorBanner, Modal, Spinner } from '../components/ui.jsx';
import { StarButton } from '../components/StarButton.jsx';

const LAYOUTS = { A: [1], AA: [1, 1], AB: [1, 2], BA: [2, 1], AAA: [1, 1, 1] };
const LAYOUT_NAMES = { A: 'One column', AA: 'Two equal columns', AB: 'Narrow + wide', BA: 'Wide + narrow', AAA: 'Three columns' };

export default function Dashboards() {
  const { dashboardId, projectKey } = useParams();
  // in a project (its sidebar → Dashboards): the project's dashboards, under /projects/KEY/dashboards
  const root = projectKey ? `/projects/${projectKey}/dashboards` : '/dashboards';
  const nav = useNavigate();
  const { toast } = useApp();
  const [list, setList] = useState(null);
  const [dash, setDash] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [configuring, setConfiguring] = useState(null);
  const [details, setDetails] = useState(null); // 'create' | 'edit'
  const [refresh, setRefresh] = useState(0);

  const loadList = useCallback(() => api.dashboards(projectKey).then((r) => setList(r.dashboards), (e) => { setError(e); setList([]); }), [projectKey]);
  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => {
    if (!dashboardId) return;
    setDash(null); setEditing(false);
    api.dashboard(dashboardId).then(setDash).catch(setError);
  }, [dashboardId]);

  const save = async (patch) => {
    const next = { ...dash, ...patch };
    setDash(next);
    try { setDash(await api.updateDashboard(dash.id, patch)); } catch (e) { toast(e.message, 'error'); }
  };
  const setGadgets = (gadgets) => save({ gadgets });

  if (!list) return <div className="page"><Spinner /></div>;
  if (error && !dashboardId) return <div className="page"><h1>Dashboards</h1><ErrorBanner error={error} /></div>;
  if (!dashboardId && !list.length) {
    return (
      <div className="page">
        <h1>Dashboards</h1>
        <div className="empty-state"><p>This project has no dashboards yet. A new one starts with the project's status, recent work, created vs resolved and workload.</p>
          <button type="button" className="btn btn-primary" onClick={() => setDetails('create')}>Create dashboard</button></div>
        {details && <DashboardDetails mode="create" projectKey={projectKey} onClose={() => setDetails(null)}
          onSaved={async (d) => { setDetails(null); await loadList(); nav(`${root}/${d.id}`); }} />}
      </div>
    );
  }
  if (!dashboardId) return <Navigate to={`${root}/${list[0].id}`} replace />;
  if (error) return <div className="page"><ErrorBanner error={error} /></div>;
  if (!dash) return <div className="page"><Spinner /></div>;

  const cols = LAYOUTS[dash.layout];
  const byCol = cols.map((_, i) => dash.gadgets.filter((g) => Math.min(g.column, cols.length - 1) === i));
  const move = (g, dCol, dRow) => {
    const gs = dash.gadgets.map((x) => ({ ...x, column: Math.min(x.column, cols.length - 1) }));
    const idx = gs.findIndex((x) => x.id === g.id);
    const item = gs[idx];
    if (dCol) { item.column = Math.max(0, Math.min(cols.length - 1, item.column + dCol)); gs.splice(idx, 1); gs.push(item); }
    if (dRow) {
      const same = gs.filter((x) => x.column === item.column);
      const pos = same.indexOf(item), swap = same[pos + dRow];
      if (!swap) return;
      const a = gs.indexOf(item), b = gs.indexOf(swap);
      [gs[a], gs[b]] = [gs[b], gs[a]];
    }
    setGadgets(gs);
  };

  return (
    <div className="page page-wide">
      <div className="page-head">
        <div className="dash-title">
          <div className="dash-title-row">
          <Dropdown trigger={({ toggle }) => <button className="dash-picker" onClick={toggle}><h1>{dash.name}</h1> <span className="muted">▾</span></button>}>
            <div className="menu-heading">Dashboards</div>
            {list.map((d) => (
              <button key={d.id} data-close className="menu-item" onClick={() => nav(`${root}/${d.id}`)}>
                {d.name} {!d.editable && <span className="muted small">· {d.owner?.displayName}</span>}{d.shared && <span className="muted small"> · shared</span>}
              </button>
            ))}
            <div className="menu-sep" />
            <button data-close className="menu-item" onClick={() => setDetails('create')}>Create dashboard</button>
          </Dropdown>
          <StarButton kind="dashboard" id={dash.id} name={dash.name} starred={dash.isFavourite} onChange={(on) => setDash((d) => ({ ...d, isFavourite: on }))} />
          </div>
          {dash.description && <div className="muted small">{dash.description}</div>}
        </div>
        <div className="head-actions">
          {!dash.editable && <span className="muted small cell-user"><Avatar user={dash.owner} size={20} /> Owned by {dash.owner?.displayName}</span>}
          <button className="btn btn-subtle" onClick={() => setRefresh((r) => r + 1)} title="Refresh all gadgets">↻</button>
          {dash.editable && (editing
            ? <><button className="btn" onClick={() => setAdding(true)}>Add gadget</button><button className="btn btn-primary" onClick={() => setEditing(false)}>Done</button></>
            : <button className="btn" onClick={() => setEditing(true)}>Edit</button>)}
          <Dropdown align="right" trigger={({ toggle }) => <button className="btn btn-subtle" onClick={toggle} aria-label="Dashboard actions"><MoreHorizontal size={16} /></button>}>
            {dash.editable && <button data-close className="menu-item" onClick={() => setDetails('edit')}>Rename, layout & sharing</button>}
            <button data-close className="menu-item" onClick={async () => { const d = await api.copyDashboard(dash.id); await loadList(); nav(`${root}/${d.id}`); toast('Dashboard copied', 'success'); }}>Copy dashboard</button>
            <button data-close className="menu-item" onClick={() => setDetails('create')}>Create dashboard</button>
            {dash.editable && list.filter((d) => d.editable).length > 1 && (
              <button data-close className="menu-item danger" onClick={async () => {
                if (!confirm(`Delete dashboard "${dash.name}"?`)) return;
                await api.deleteDashboard(dash.id); await loadList(); nav(root);
              }}>Delete dashboard</button>
            )}
          </Dropdown>
        </div>
      </div>

      <div className={`dash-grid ${editing ? 'editing' : ''}`} style={{ gridTemplateColumns: cols.map((w) => `minmax(0, ${w}fr)`).join(' ') }}>
        {byCol.map((gs, ci) => (
          <div key={ci} className="dash-col">
            {gs.map((g, gi) => (
              <div key={g.id} className="gadget">
                <div className="gadget-head">
                  <strong className="grow">{g.title || GADGETS[g.type]?.name}</strong>
                  {editing && (
                    <div className="gadget-tools">
                      <button className="icon-btn" disabled={ci === 0} onClick={() => move(g, -1, 0)} title="Move left">←</button>
                      <button className="icon-btn" disabled={ci === cols.length - 1} onClick={() => move(g, 1, 0)} title="Move right">→</button>
                      <button className="icon-btn" disabled={gi === 0} onClick={() => move(g, 0, -1)} title="Move up" aria-label="Move up"><ArrowUp size={15} /></button>
                      <button className="icon-btn" disabled={gi === gs.length - 1} onClick={() => move(g, 0, 1)} title="Move down" aria-label="Move down"><ArrowDown size={15} /></button>
                      <button className="icon-btn" onClick={() => setConfiguring(g)} title="Configure" aria-label="Configure"><Settings2 size={15} /></button>
                      <button className="icon-btn" onClick={() => confirm(`Remove "${g.title || GADGETS[g.type].name}"?`) && setGadgets(dash.gadgets.filter((x) => x.id !== g.id))} title="Remove" aria-label="Remove"><X size={15} /></button>
                    </div>
                  )}
                </div>
                <div className="gadget-body"><Gadget gadget={g} refreshKey={refresh} /></div>
              </div>
            ))}
            {editing && <button className="gadget-add" onClick={() => setAdding(ci + 1)}>＋ Add gadget here</button>}
          </div>
        ))}
      </div>
      {!dash.gadgets.length && !editing && (
        <div className="empty-state"><h2>This dashboard is empty</h2>{dash.editable && <button className="btn btn-primary" onClick={() => { setEditing(true); setAdding(true); }}>Add a gadget</button>}</div>
      )}

      {adding && (
        <AddGadget onClose={() => setAdding(false)} onAdd={(type) => {
          const g = { id: Math.random().toString(36).slice(2, 10), type, column: typeof adding === 'number' ? adding - 1 : 0, title: '', config: { ...GADGETS[type].defaults } };
          setAdding(false);
          setGadgets([...dash.gadgets, g]).then(() => setConfiguring(g));
        }} />
      )}
      {configuring && (
        <ConfigureGadget gadget={configuring} onClose={() => setConfiguring(null)}
          onSave={(g) => { setConfiguring(null); setGadgets(dash.gadgets.map((x) => (x.id === g.id ? g : x))); }} />
      )}
      {details && (
        <DashboardDetails mode={details} dash={details === 'edit' ? dash : null} projectKey={projectKey} onClose={() => setDetails(null)}
          onSaved={async (d) => { setDetails(null); await loadList(); if (details === 'create') nav(`${root}/${d.id}`); else setDash(d); }} />
      )}
    </div>
  );
}

function AddGadget({ onClose, onAdd }) {
  const [q, setQ] = useState('');
  const items = Object.entries(GADGETS).filter(([, g]) => `${g.name} ${g.desc}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Add a gadget" onClose={onClose} width={720}>
      <input className="search-input" autoFocus placeholder="Search gadgets" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 12 }} />
      <div className="gadget-directory">
        {items.map(([type, g]) => (
          <div key={type} className="gadget-entry">
            <div className="grow"><strong>{g.name}</strong><div className="muted small">{g.desc}</div></div>
            <button className="btn" onClick={() => onAdd(type)}>Add</button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function ConfigureGadget({ gadget, onClose, onSave }) {
  const [g, setG] = useState(gadget);
  return (
    <Modal title={`Configure: ${GADGETS[g.type].name}`} onClose={onClose} width={560}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(g)}>Save</button></>}>
      <GadgetConfigForm gadget={g} onChange={setG} />
    </Modal>
  );
}

function DashboardDetails({ mode, dash, projectKey, onClose, onSaved }) {
  const [f, setF] = useState({ name: dash?.name ?? '', description: dash?.description ?? '', layout: dash?.layout ?? 'AA', shared: dash?.shared ?? false });
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    try { onSaved(mode === 'create' ? await api.createDashboard({ ...f, ...(projectKey ? { projectKey } : {}) }) : await api.updateDashboard(dash.id, f)); } catch (err) { setError(err); }
  };
  return (
    <Modal title={mode === 'create' ? 'Create dashboard' : 'Dashboard details'} onClose={onClose} width={520}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="dd">{mode === 'create' ? 'Create' : 'Save'}</button></>}>
      <form id="dd" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <label>Name <input autoFocus required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Description <textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
        <div>
          <div className="small muted" style={{ fontWeight: 600, marginBottom: 6 }}>Layout</div>
          <div className="layout-pick">
            {Object.entries(LAYOUTS).map(([k, ws]) => (
              <button type="button" key={k} className={`layout-opt ${f.layout === k ? 'selected' : ''}`} onClick={() => setF({ ...f, layout: k })} title={LAYOUT_NAMES[k]}>
                {ws.map((w, i) => <span key={i} style={{ flex: w }} />)}
              </button>
            ))}
          </div>
        </div>
        <label className="checkbox"><input type="checkbox" checked={f.shared} onChange={(e) => setF({ ...f, shared: e.target.checked })} /> Share with everyone (they can view and copy it)</label>
      </form>
    </Modal>
  );
}
