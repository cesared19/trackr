import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Modal, Spinner, StatusLozenge } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const CATEGORIES = [['todo', 'To do'], ['inprogress', 'In progress'], ['done', 'Done']];
const CAT_KEY = { todo: 'new', inprogress: 'indeterminate', done: 'done' };
/** A status in the shape StatusLozenge expects. */
const lozenge = (s) => ({ ...s, statusCategory: s.statusCategory ?? { key: CAT_KEY[s.category] } });

/** Draft from the server's workflow: statuses carry a ref (their id, or "new:<n>"); transitions refer to refs. */
function toDraft(wf) {
  return {
    statuses: wf.statuses.map((s) => ({ ...s, ref: s.id })),
    transitions: wf.transitions.map((t) => ({ from: t.from, to: t.to, name: t.name })),
  };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Project settings → Workflow: the statuses the project uses (in board order) and which moves between them are
 * allowed, as a grid: a row per "from" status (and one for "any status"), a column per target.
 */
export default function Workflow({ projectKey, canEdit }) {
  const { toast, loadMeta } = useApp();
  const [wf, setWf] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState({ name: '', category: 'inprogress' });
  const [moves, setMoves] = useState(null); // statuses being dropped that still hold issues
  const [busy, setBusy] = useState(false);
  const load = () => api.workflow(projectKey).then((w) => { setWf(w); setDraft(toDraft(w)); }).catch(setError);
  useEffect(() => { load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = useMemo(() => wf && draft && !same(toDraft(wf), draft), [wf, draft]);
  if (!draft) return error ? <ErrorBanner error={error} /> : <Spinner />;

  const { statuses, transitions } = draft;
  const setStatuses = (fn) => setDraft((d) => ({ ...d, statuses: fn(d.statuses) }));
  const setTransitions = (fn) => setDraft((d) => ({ ...d, transitions: fn(d.transitions) }));
  const has = (from, to) => transitions.some((t) => t.from === from && t.to === to);
  const nameOf = (ref) => statuses.find((s) => s.ref === ref)?.name;
  const toggle = (from, to) => setTransitions((ts) => (ts.some((t) => t.from === from && t.to === to)
    ? ts.filter((t) => !(t.from === from && t.to === to))
    : [...ts, { from, to, name: nameOf(to) }]));
  const move = (i, d) => setStatuses((ss) => { const n = [...ss]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const remove = (ref) => {
    setStatuses((ss) => ss.filter((s) => s.ref !== ref));
    setTransitions((ts) => ts.filter((t) => t.from !== ref && t.to !== ref));
  };
  const existing = wf.allStatuses.filter((s) => !statuses.some((x) => x.id === s.id));
  const add = (e) => {
    e.preventDefault();
    const name = adding.name.trim();
    if (!name) return;
    if (statuses.some((s) => s.name.toLowerCase() === name.toLowerCase())) { toast(`${name} is already in the workflow.`, 'error'); return; }
    const known = wf.allStatuses.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const s = known ? { ...known, ref: known.id, issueCount: 0 } : { ref: `new:${name}`, name, category: adding.category, issueCount: 0, shared: false };
    setStatuses((ss) => [...ss, s]);
    // reachable from anywhere to start with, so the new column is usable at once
    setTransitions((ts) => [...ts, { from: null, to: s.ref, name: s.name }]);
    setAdding({ name: '', category: adding.category });
  };
  const preset = (kind) => {
    const refs = statuses.map((s) => s.ref);
    if (kind === 'any') setTransitions(() => refs.map((to) => ({ from: null, to, name: nameOf(to) })));
    if (kind === 'steps') {
      setTransitions(() => refs.flatMap((r, i) => [
        ...(i + 1 < refs.length ? [{ from: r, to: refs[i + 1], name: nameOf(refs[i + 1]) }] : []),
        ...(i > 0 ? [{ from: r, to: refs[i - 1], name: nameOf(refs[i - 1]) }] : []),
      ]));
    }
  };
  const save = async (withMoves) => {
    setBusy(true);
    const ref = (r) => (r == null ? null : String(r).startsWith('new:') ? String(r).slice(4) : r);
    const body = {
      statuses: statuses.map((s) => (String(s.ref).startsWith('new:') ? { name: s.name, category: s.category } : { id: s.id, category: s.category })),
      transitions: transitions.map((t) => ({ from: ref(t.from), to: ref(t.to), name: t.name })),
      ...(withMoves ? { moves: withMoves } : {}),
    };
    try {
      const w = await api.saveWorkflow(projectKey, body);
      setWf(w); setDraft(toDraft(w)); setError(null); setMoves(null);
      toast('Workflow saved. Boards and issues follow it now.', 'success');
      loadMeta?.();
    } catch (e) {
      if (e.status === 409 && e.fields?.moves) setMoves(JSON.parse(e.fields.moves).map((m) => ({ ...m, to: '' })));
      else setError(e);
    } finally { setBusy(false); }
  };
  const reset = async () => {
    if (!confirm('Go back to the default workflow? Every status is used and any status can move to any other.')) return;
    try { const w = await api.resetWorkflow(projectKey); setWf(w); setDraft(toDraft(w)); toast('Back to the default workflow.', 'success'); } catch (e) { setError(e); }
  };
  const fromRows = [{ ref: null, name: 'Any status' }, ...statuses];
  const enabled = transitions.filter((t) => statuses.some((s) => s.ref === t.to));

  return (
    <div className="workflow-editor">
      <ErrorBanner error={error} />
      <p className="muted small">
        {wf.custom ? 'This project has its own workflow.' : 'This project uses the default workflow: every status, and any status can move to any other. Change it below to make it the project\'s own.'}
        {' '}Statuses are the board's columns, in this order; new issues start in the first. Transitions are the moves people can make, on the board and in the issue's status menu; the APIs follow them too.
      </p>

      <h2>Statuses</h2>
      <ol className="wf-statuses">
        {statuses.map((s, i) => (
          <li key={s.ref} className="wf-status">
            <div className="wf-order">
              <button type="button" className="icon-btn" aria-label={`Move ${s.name} up`} disabled={!canEdit || i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
              <button type="button" className="icon-btn" aria-label={`Move ${s.name} down`} disabled={!canEdit || i === statuses.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
            </div>
            <StatusLozenge status={lozenge(s)} />
            {i === 0 && <span className="muted small">new issues start here</span>}
            <span className="spacer" />
            <span className="muted small">{s.issueCount ? `${s.issueCount} issue${s.issueCount === 1 ? '' : 's'}` : ''}</span>
            {s.shared || s.id ? (
              <span className="muted small wf-cat" title={s.shared ? 'A shared status: its category is the same in every project.' : undefined}>{CATEGORIES.find(([k]) => k === s.category)?.[1]}</span>
            ) : (
              <Select value={s.category} disabled={!canEdit} onChange={(e) => setStatuses((ss) => ss.map((x) => (x.ref === s.ref ? { ...x, category: e.target.value } : x)))} aria-label={`Category of ${s.name}`}>
                {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            )}
            <button type="button" className="icon-btn" aria-label={`Remove ${s.name}`} disabled={!canEdit || statuses.length === 1} onClick={() => remove(s.ref)}><Trash2 size={15} /></button>
          </li>
        ))}
      </ol>
      {canEdit && (
        <form className="add-member wf-add" onSubmit={add}>
          <input className="input" list="wf-known" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="Add a status, e.g. Ready for QA" aria-label="New status" maxLength={60} />
          <datalist id="wf-known">{existing.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          {!wf.allStatuses.some((s) => s.name.toLowerCase() === adding.name.trim().toLowerCase()) && (
            <Select value={adding.category} onChange={(e) => setAdding({ ...adding, category: e.target.value })} aria-label="Category of the new status">
              {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          )}
          <button className="btn" disabled={!adding.name.trim()}><Plus size={15} /> Add status</button>
        </form>
      )}
      <p className="muted small">A status's category decides how it counts: done statuses resolve the issue and count as finished in reports and sprints.</p>

      <h2>Transitions</h2>
      <p className="muted small">Tick where an issue may go (columns) from where it is (rows). "Any status" lets every status move there.</p>
      {canEdit && (
        <div className="btn-row" style={{ marginTop: 0 }}>
          <button type="button" className="btn btn-subtle" onClick={() => preset('any')}>Any status to any other</button>
          <button type="button" className="btn btn-subtle" onClick={() => preset('steps')}>Step by step (next and back)</button>
        </div>
      )}
      <div className="table-wrap">
        <table className="table wf-grid">
          <thead>
            <tr><th scope="col">From ↓ / To →</th>{statuses.map((s) => <th key={s.ref} scope="col"><StatusLozenge status={lozenge(s)} /></th>)}</tr>
          </thead>
          <tbody>
            {fromRows.map((f) => (
              <tr key={f.ref ?? 'any'} className={f.ref == null ? 'wf-any' : ''}>
                <th scope="row">{f.ref == null ? <strong>Any status</strong> : <StatusLozenge status={lozenge(f)} />}</th>
                {statuses.map((s) => {
                  const self = f.ref === s.ref;
                  const implied = f.ref != null && has(null, s.ref);
                  const on = has(f.ref, s.ref);
                  return (
                    <td key={s.ref} className="wf-cell">
                      {self ? <span className="muted">—</span> : (
                        <input type="checkbox" checked={on || implied} disabled={!canEdit || (implied && !on)}
                          title={implied && !on ? `Any status can already move to ${s.name}` : undefined}
                          aria-label={`${f.ref == null ? 'Any status' : f.name} to ${s.name}`} onChange={() => toggle(f.ref, s.ref)} />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {enabled.length > 0 && (
        <details className="wf-names">
          <summary>Transition names <span className="muted small">— the words on the status menu, e.g. “Start work”</span></summary>
          <ul>
            {enabled.map((t) => (
              <li key={`${t.from}>${t.to}`}>
                <span className="wf-route">{t.from == null ? 'Any status' : nameOf(t.from)} <ArrowRight size={13} /> {nameOf(t.to)}</span>
                <input className="input" value={t.name} disabled={!canEdit} maxLength={60} aria-label={`Name of ${t.from == null ? 'any status' : nameOf(t.from)} to ${nameOf(t.to)}`}
                  onChange={(e) => setTransitions((ts) => ts.map((x) => (x.from === t.from && x.to === t.to ? { ...x, name: e.target.value } : x)))} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {canEdit && (
        <div className="btn-row wf-actions">
          <button className="btn btn-primary" disabled={!dirty || busy} onClick={() => save()}>Save workflow</button>
          <button className="btn btn-subtle" disabled={!dirty} onClick={() => setDraft(toDraft(wf))}>Discard changes</button>
          <span className="spacer" />
          {wf.custom && <button className="btn btn-subtle" onClick={reset}><RotateCcw size={14} /> Use the default workflow</button>}
        </div>
      )}

      {moves && (
        <Modal title="Move issues out of removed statuses" onClose={() => setMoves(null)} width={520}
          footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={() => setMoves(null)}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || moves.some((m) => !m.to)} onClick={() => save(Object.fromEntries(moves.map((m) => [m.id, m.to])))}>Move and save</button></>}>
          <div className="form">
            <p>Some issues are in statuses the new workflow doesn't have. Choose where each group goes; their history records the move.</p>
            {moves.map((m) => (
              <label key={m.id}>{m.issueCount} issue{m.issueCount === 1 ? '' : 's'} in {m.name} go to
                <Select value={m.to} onChange={(e) => setMoves((ms) => ms.map((x) => (x.id === m.id ? { ...x, to: e.target.value } : x)))} aria-label={`New status for issues in ${m.name}`}>
                  <option value="">Choose a status…</option>
                  {statuses.filter((s) => s.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </label>
            ))}
            {statuses.some((s) => !s.id) && <p className="muted small">Issues can go to statuses that already exist; save new statuses first to move issues into them.</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
