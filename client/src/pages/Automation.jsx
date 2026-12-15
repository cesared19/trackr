import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, History, Pencil, Play, Plus, Trash2, Zap } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, IssueTypeIcon, Modal, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';

const TRIGGERS = [['created', 'An issue is created'], ['transitioned', 'An issue changes status'], ['fieldChanged', 'A field changes'], ['commented', 'Someone comments'], ['scheduled', 'On a schedule']];
const ACTIONS = [
  ['transition', 'Move the issue to a status'], ['assign', 'Assign the issue'], ['setPriority', 'Set its priority'], ['addLabel', 'Add a label'],
  ['removeLabel', 'Remove a label'], ['dueInDays', 'Set its due date'], ['comment', 'Add a comment'], ['transitionSubtasks', 'Move its sub-tasks'],
  ['transitionParent', 'Move its parent once all sub-tasks are done'], ['email', 'Send an email'],
];
const FIELDS = ['priority', 'assignee', 'labels', 'summary', 'description', 'duedate', 'Fix Version', 'Component', 'Severity', 'Story Points', 'resolution', 'Sprint'];
const TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const blank = () => ({ name: '', enabled: true, trigger: { type: 'created', issueTypes: [] }, condition: '', actions: [{ type: 'comment', body: '' }] });

/** Plain words for a rule: "When an issue is created (bugs), if priority = High: assign to its reporter, add label urgent." */
function describe(r, statusName, userName) {
  const t = r.trigger;
  const when = {
    created: 'an issue is created', commented: 'someone comments', fieldChanged: `${t.field} changes`,
    transitioned: `an issue moves${t.from ? ` from ${statusName(t.from)}` : ''}${t.to ? ` to ${statusName(t.to)}` : ''}`,
    scheduled: t.every === 'hour' ? 'every hour' : t.every === 'week' ? `every ${DAYS[t.weekday]} at ${t.hour}:00` : `every day at ${t.hour}:00`,
  }[t.type];
  const types = t.issueTypes?.length ? ` (${t.issueTypes.join(', ')})` : '';
  const what = r.actions.map((a) => ({
    transition: `move to ${statusName(a.to)}`, transitionSubtasks: `move sub-tasks to ${statusName(a.to)}`, transitionParent: `move the parent to ${statusName(a.to)} once sub-tasks are done`,
    assign: a.to === 'reporter' ? 'assign to its reporter' : a.to === 'trigger' ? 'assign to whoever triggered it' : a.to === 'none' ? 'unassign' : `assign to ${userName(a.to)}`,
    setPriority: `priority ${a.value}`, addLabel: `add label ${a.value}`, removeLabel: `remove label ${a.value}`, dueInDays: `due in ${a.value} day${a.value === 1 ? '' : 's'}`,
    comment: 'comment', email: `email ${a.to}`,
  })[a.type]).join(', ');
  return `When ${when}${types}${r.condition ? `, if ${r.condition}` : ''}: ${what}.`;
}

/** Project settings → Automation: rules that act on issues when something happens, or on a schedule. */
export default function Automation({ projectKey }) {
  const { toast, statuses, users } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // a rule being made or changed
  const [log, setLog] = useState(null); // { rule, runs }
  const load = () => api.automation(projectKey).then(setData).catch(setError);
  useEffect(() => { load(); }, [projectKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return error ? <ErrorBanner error={error} /> : <Spinner />;
  const statusName = (id) => statuses.find((s) => s.id === String(id))?.name ?? id;
  const userName = (id) => users.find((u) => u.accountId === String(id))?.displayName ?? 'someone';
  const act = async (fn, msg) => { try { await fn(); if (msg) toast(msg, 'success'); setError(null); await load(); } catch (e) { setError(e); } };

  return (
    <div className="automation narrow-col">
      <p className="muted">Rules do routine work for you: when something happens to an issue (or on a schedule) and it matches a condition, they move, assign, label, comment or email. They act as the <strong>Automation</strong> account; what they change doesn't start other rules, so rules can't loop. Workflow rules on required fields still apply.</p>
      <ErrorBanner error={error} />
      <div className="btn-row"><button className="btn btn-primary" onClick={() => setEditing(blank())}><Plus size={15} /> Add rule</button></div>
      {data.rules.length === 0 ? (
        <div className="empty-state small"><Zap size={28} /><p className="muted">No rules yet. For example: when a bug is created with high priority, assign it to the lead and add a comment; when an issue is done, close its sub-tasks; every Monday, label issues that haven't moved in a month.</p></div>
      ) : (
        <ul className="rule-list">
          {data.rules.map((r) => (
            <li key={r.id} className={`rule-card${r.enabled ? '' : ' off'}`}>
              <div className="rule-head">
                <label className="switch-label"><input type="checkbox" role="switch" checked={r.enabled} aria-label={`Rule ${r.name} on`}
                  onChange={(e) => act(() => api.saveAutomationRule(projectKey, r.id, { enabled: e.target.checked }), e.target.checked ? `${r.name} is on.` : `${r.name} is off.`)} /></label>
                <strong className="grow">{r.name}</strong>
                <button className="icon-btn" aria-label={`Run log of ${r.name}`} title="Run log" onClick={async () => setLog({ rule: r, runs: (await api.automationRuns(projectKey, r.id)).runs })}><History size={16} /></button>
                <button className="icon-btn" aria-label={`Run ${r.name} now`} title="Run now" onClick={async () => {
                  const issueKey = r.trigger.type === 'scheduled' ? null : prompt(`Run "${r.name}" on which issue? (its key)`);
                  if (r.trigger.type !== 'scheduled' && !issueKey) return;
                  await act(() => api.runAutomationRule(projectKey, r.id, issueKey ? { issueKey: issueKey.trim().toUpperCase() } : {}), 'Ran. See its run log for what it did.');
                }}><Play size={16} /></button>
                <button className="icon-btn" aria-label={`Edit ${r.name}`} title="Edit" onClick={() => setEditing({ ...r })}><Pencil size={16} /></button>
                <button className="icon-btn" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => confirm(`Delete the rule "${r.name}"?`) && act(() => api.deleteAutomationRule(projectKey, r.id), 'Rule deleted.')}><Trash2 size={16} /></button>
              </div>
              <div className="muted small">{describe(r, statusName, userName)}</div>
              <div className="muted small">{r.lastRun ? `Last ran ${timeAgo(r.lastRun)}` : 'Not run yet'}{r.runs.success ? ` · ${r.runs.success} done` : ''}{r.runs.error ? <span className="danger-text"> · {r.runs.error} failed</span> : null}</div>
            </li>
          ))}
        </ul>
      )}
      {editing && <RuleEditor rule={editing} statuses={statuses} users={users} onClose={() => setEditing(null)}
        onSave={async (r) => { await (r.id ? api.saveAutomationRule(projectKey, r.id, r) : api.createAutomationRule(projectKey, r)); setEditing(null); toast('Rule saved.', 'success'); load(); }} />}
      {log && (
        <Modal title={`Run log: ${log.rule.name}`} onClose={() => setLog(null)} width={640}>
          {log.runs.length === 0 ? <p className="muted">Not run yet.</p> : (
            <table className="table"><thead><tr><th>When</th><th>Issue</th><th>Result</th></tr></thead>
              <tbody>{log.runs.map((x, i) => (
                <tr key={i}><td className="nowrap small">{timeAgo(x.at)}</td><td className="small">{x.issueKey ?? '—'}</td>
                  <td className="small"><span className={`run-status ${x.status}`}>{{ success: 'Done', error: 'Failed', 'no-match': "Didn't match" }[x.status]}</span> {x.message}</td></tr>
              ))}</tbody></table>
          )}
        </Modal>
      )}
    </div>
  );
}

function RuleEditor({ rule, statuses, users, onClose, onSave }) {
  const [r, setR] = useState(JSON.parse(JSON.stringify(rule)));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const t = r.trigger;
  const setT = (patch) => setR((x) => ({ ...x, trigger: { ...x.trigger, ...patch } }));
  const setA = (i, patch) => setR((x) => ({ ...x, actions: x.actions.map((a, n) => (n === i ? { ...a, ...patch } : a)) }));
  const statusSelect = (value, onChange, label, any) => (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={label}>
      {any && <option value="">{any}</option>}
      {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </Select>
  );
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await onSave(r); } catch (err) { setError(err); setBusy(false); }
  };
  return (
    <Modal title={r.id ? `Edit rule: ${rule.name}` : 'New rule'} onClose={onClose} width={680}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="rule-form" disabled={busy}>Save rule</button></>}>
      <form id="rule-form" className="form rule-form" onSubmit={save}>
        <ErrorBanner error={error} />
        <label>Name<input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="Triage urgent bugs" maxLength={120} required /></label>
        <fieldset>
          <legend>When</legend>
          <Select value={t.type} onChange={(e) => setT({ type: e.target.value })} aria-label="When">{TRIGGERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          {t.type === 'transitioned' && (
            <div className="form-row-2">
              <label>From{statusSelect(t.from, (v) => setT({ from: v }), 'From status', 'Any status')}</label>
              <label>To{statusSelect(t.to, (v) => setT({ to: v }), 'To status', 'Any status')}</label>
            </div>
          )}
          {t.type === 'fieldChanged' && (
            <label>Field<Select value={t.field ?? ''} onChange={(e) => setT({ field: e.target.value })} aria-label="Field">
              <option value="">Choose a field…</option>{FIELDS.map((f) => <option key={f} value={f}>{f}</option>)}
            </Select></label>
          )}
          {t.type === 'scheduled' && (
            <div className="form-row-3">
              <label>Every<Select value={t.every ?? 'day'} onChange={(e) => setT({ every: e.target.value })} aria-label="Every"><option value="hour">Hour</option><option value="day">Day</option><option value="week">Week</option></Select></label>
              {t.every === 'week' && <label>On<Select value={String(t.weekday ?? 1)} onChange={(e) => setT({ weekday: Number(e.target.value) })} aria-label="Weekday">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select></label>}
              {t.every !== 'hour' && <label>At<Select value={String(t.hour ?? 9)} onChange={(e) => setT({ hour: Number(e.target.value) })} aria-label="Hour">{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${h}:00`}</option>)}</Select></label>}
            </div>
          )}
          <div className="type-picker" role="group" aria-label="Issue types">
            <span className="muted small">For</span>
            {TYPES.map((x) => {
              const on = t.issueTypes?.includes(x);
              return <button key={x} type="button" className={`chip small-chip${on ? ' on' : ''}`} aria-pressed={!!on} onClick={() => setT({ issueTypes: on ? t.issueTypes.filter((y) => y !== x) : [...(t.issueTypes ?? []), x] })}><IssueTypeIcon type={x} size={13} /> {x === 'Subtask' ? 'Sub-task' : x}</button>;
            })}
            <span className="muted small">{t.issueTypes?.length ? '' : '(every type)'}</span>
          </div>
        </fieldset>
        <fieldset>
          <legend>If (optional)</legend>
          <label>The issue matches this JQL
            <input value={r.condition} onChange={(e) => setR({ ...r, condition: e.target.value })} placeholder={t.type === 'scheduled' ? 'updated < -30d AND status != Done' : 'priority in (Highest, High)'} aria-label="Condition" />
            <span className="muted small">{t.type === 'scheduled' ? 'The rule runs on every issue of the project this finds.' : 'Leave empty to run on every issue the trigger fires for.'}</span>
          </label>
        </fieldset>
        <fieldset>
          <legend>Then</legend>
          {r.actions.map((a, i) => (
            <div key={i} className="rule-action">
              <div className="rule-action-head">
                <Select value={a.type} onChange={(e) => setA(i, { type: e.target.value })} aria-label={`Action ${i + 1}`}>{ACTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
                <button type="button" className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => setR((x) => { const n = [...x.actions]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return { ...x, actions: n }; })}><ArrowUp size={14} /></button>
                <button type="button" className="icon-btn" aria-label="Move down" disabled={i === r.actions.length - 1} onClick={() => setR((x) => { const n = [...x.actions]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return { ...x, actions: n }; })}><ArrowDown size={14} /></button>
                <button type="button" className="icon-btn" aria-label={`Remove action ${i + 1}`} disabled={r.actions.length === 1} onClick={() => setR((x) => ({ ...x, actions: x.actions.filter((_, n) => n !== i) }))}><Trash2 size={14} /></button>
              </div>
              {['transition', 'transitionSubtasks', 'transitionParent'].includes(a.type) && statusSelect(a.to, (v) => setA(i, { to: v }), `Status for action ${i + 1}`)}
              {a.type === 'assign' && (
                <Select value={a.to ?? 'reporter'} onChange={(e) => setA(i, { to: e.target.value })} searchable aria-label={`Assignee for action ${i + 1}`}>
                  <option value="reporter">Its reporter</option><option value="trigger">Whoever triggered the rule</option><option value="none">Nobody (unassign)</option>
                  {users.filter((u) => u.active !== false).map((u) => <option key={u.accountId} value={u.accountId}>{u.displayName}</option>)}
                </Select>
              )}
              {a.type === 'setPriority' && <Select value={a.value ?? 'High'} onChange={(e) => setA(i, { value: e.target.value })} aria-label={`Priority for action ${i + 1}`}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</Select>}
              {(a.type === 'addLabel' || a.type === 'removeLabel') && <input value={a.value ?? ''} onChange={(e) => setA(i, { value: e.target.value })} placeholder="label" aria-label={`Label for action ${i + 1}`} />}
              {a.type === 'dueInDays' && <label className="inline-label">Due in <input type="number" min="0" max="3650" value={a.value ?? 7} onChange={(e) => setA(i, { value: Number(e.target.value) })} aria-label={`Days for action ${i + 1}`} style={{ width: 90 }} /> days</label>}
              {a.type === 'comment' && <textarea rows={3} value={a.body ?? ''} onChange={(e) => setA(i, { body: e.target.value })} placeholder="Thanks {{actor}}! {{issue.key}} is now {{issue.status}}." aria-label={`Comment for action ${i + 1}`} />}
              {a.type === 'email' && (
                <div className="form">
                  <Select value={['assignee', 'reporter', 'watchers'].includes(a.to) ? a.to : 'address'} onChange={(e) => setA(i, { to: e.target.value === 'address' ? '' : e.target.value })} aria-label={`Email to for action ${i + 1}`}>
                    <option value="assignee">Its assignee</option><option value="reporter">Its reporter</option><option value="watchers">Its watchers</option><option value="address">An address…</option>
                  </Select>
                  {!['assignee', 'reporter', 'watchers'].includes(a.to) && <input value={a.to ?? ''} onChange={(e) => setA(i, { to: e.target.value })} placeholder="team@example.com" aria-label={`Email address for action ${i + 1}`} />}
                  <input value={a.subject ?? ''} onChange={(e) => setA(i, { subject: e.target.value })} placeholder="{{issue.key}} needs a look" aria-label={`Email subject for action ${i + 1}`} />
                  <textarea rows={3} value={a.body ?? ''} onChange={(e) => setA(i, { body: e.target.value })} placeholder="{{issue.summary}} ({{issue.url}})" aria-label={`Email text for action ${i + 1}`} />
                </div>
              )}
            </div>
          ))}
          <div><button type="button" className="btn btn-subtle" onClick={() => setR((x) => ({ ...x, actions: [...x.actions, { type: 'addLabel', value: '' }] }))}><Plus size={14} /> Add action</button></div>
          <p className="muted small">Comments and emails can use {'{{issue.key}}'}, {'{{issue.summary}}'}, {'{{issue.status}}'}, {'{{issue.type}}'}, {'{{issue.assignee}}'}, {'{{issue.reporter}}'}, {'{{issue.url}}'} and {'{{actor}}'}.</p>
        </fieldset>
      </form>
    </Modal>
  );
}
