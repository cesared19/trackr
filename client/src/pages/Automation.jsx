import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, History, Pencil, Play, Plus, Trash2, Zap } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, IssueTypeIcon, Modal, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { tr, trn, locale } from '../i18n.js';

const TRIGGERS = [['created', tr("An issue is created")], ['transitioned', tr("An issue changes status")], ['fieldChanged', tr("A field changes")], ['commented', tr("Someone comments")], ['scheduled', tr("On a schedule")]];
const ACTIONS = [
  ['transition', tr("Move the issue to a status")], ['assign', tr("Assign the issue")], ['setPriority', tr("Set its priority")], ['addLabel', tr("Add a label")],
  ['removeLabel', tr("Remove a label")], ['dueInDays', tr("Set its due date")], ['comment', tr("Add a comment")], ['transitionSubtasks', tr("Move its sub-tasks")],
  ['transitionParent', tr("Move its parent once all sub-tasks are done")], ['email', tr("Send an email")],
];
const FIELDS = ['priority', 'assignee', 'labels', 'summary', 'description', 'duedate', 'Fix Version', 'Component', 'Severity', 'Story Points', 'resolution', 'Sprint'];
const TYPES = ['Epic', 'Story', 'Task', 'Bug', 'Subtask'];
const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
// weekday names in Trackr's language, Sunday first (0) as the server counts them
const dayName = (i) => new Date(2024, 0, 7 + i).toLocaleDateString(locale(), { weekday: 'long' });
const blank = () => ({ name: '', enabled: true, trigger: { type: 'created', issueTypes: [] }, condition: '', actions: [{ type: 'comment', body: '' }] });

/** Plain words for a rule: "When an issue is created (bugs), if priority = High: assign to its reporter, add label urgent." */
function describe(r, statusName, userName) {
  const t = r.trigger;
  const when = {
    created: tr('an issue is created'), commented: tr('someone comments'), fieldChanged: tr('{0} changes', [t.field]),
    transitioned: t.from && t.to ? tr('an issue moves from {0} to {1}', [tr(statusName(t.from)), tr(statusName(t.to))])
      : t.from ? tr('an issue moves from {0}', [tr(statusName(t.from))]) : t.to ? tr('an issue moves to {0}', [tr(statusName(t.to))]) : tr('an issue moves'),
    scheduled: t.every === 'hour' ? tr('every hour') : t.every === 'week' ? tr('every {0} at {1}:00', [dayName(t.weekday), t.hour]) : tr('every day at {0}:00', [t.hour]),
  }[t.type];
  const types = t.issueTypes?.length ? ` (${t.issueTypes.map((x) => tr(x)).join(', ')})` : '';
  const what = r.actions.map((a) => ({
    transition: tr('move to {0}', [tr(statusName(a.to))]), transitionSubtasks: tr('move sub-tasks to {0}', [tr(statusName(a.to))]),
    transitionParent: tr('move the parent to {0} once sub-tasks are done', [tr(statusName(a.to))]),
    assign: a.to === 'reporter' ? tr('assign to its reporter') : a.to === 'trigger' ? tr('assign to whoever triggered it') : a.to === 'none' ? tr('unassign') : tr('assign to {0}', [userName(a.to)]),
    setPriority: tr('priority {0}', [tr(a.value)]), addLabel: tr('add label {0}', [a.value]), removeLabel: tr('remove label {0}', [a.value]),
    dueInDays: trn(a.value, 'due in {0} day', 'due in {0} days'),
    comment: tr('comment'), email: tr('email {0}', [a.to]),
  })[a.type]).join(', ');
  return r.condition ? tr('When {0}{1}, if {2}: {3}.', [when, types, r.condition, what]) : tr('When {0}{1}: {2}.', [when, types, what]);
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
      <p className="muted">{tr("Rules act on issues when something happens, or on a schedule. They run as the")} <strong>{tr("Automation")}</strong> {tr("account and don't set each other off.")}</p>
      <ErrorBanner error={error} />
      <div className="btn-row"><button className="btn btn-primary" onClick={() => setEditing(blank())}><Plus size={15} /> {tr("Add rule")}</button></div>
      {data.rules.length === 0 ? (
        <div className="empty-state small"><Zap size={28} /><p className="muted">{tr("No rules yet.")}</p></div>
      ) : (
        <ul className="rule-list">
          {data.rules.map((r) => (
            <li key={r.id} className={`rule-card${r.enabled ? '' : ' off'}`}>
              <div className="rule-head">
                <label className="switch-label"><input type="checkbox" role="switch" checked={r.enabled} aria-label={tr("Rule {0} on", [r.name])}
                  onChange={(e) => act(() => api.saveAutomationRule(projectKey, r.id, { enabled: e.target.checked }), e.target.checked ? `${r.name} is on.` : `${r.name} is off.`)} /></label>
                <strong className="grow">{r.name}</strong>
                <button className="icon-btn" aria-label={tr("Run log of {0}", [r.name])} title={tr("Run log")} onClick={async () => setLog({ rule: r, runs: (await api.automationRuns(projectKey, r.id)).runs })}><History size={16} /></button>
                <button className="icon-btn" aria-label={tr("Run {0} now", [r.name])} title={tr("Run now")} onClick={async () => {
                  const issueKey = r.trigger.type === 'scheduled' ? null : prompt(tr("Run \"{0}\" on which issue? (its key)", [r.name]));
                  if (r.trigger.type !== 'scheduled' && !issueKey) return;
                  await act(() => api.runAutomationRule(projectKey, r.id, issueKey ? { issueKey: issueKey.trim().toUpperCase() } : {}), tr("Ran. See its run log for what it did."));
                }}><Play size={16} /></button>
                <button className="icon-btn" aria-label={tr("Edit {0}", [r.name])} title={tr("Edit")} onClick={() => setEditing({ ...r })}><Pencil size={16} /></button>
                <button className="icon-btn" aria-label={tr("Delete {0}", [r.name])} title={tr("Delete")} onClick={() => confirm(tr("Delete the rule \"{0}\"?", [r.name])) && act(() => api.deleteAutomationRule(projectKey, r.id), tr("Rule deleted."))}><Trash2 size={16} /></button>
              </div>
              <div className="muted small">{describe(r, statusName, userName)}</div>
              <div className="muted small">{r.lastRun ? tr("Last ran {0}", [timeAgo(r.lastRun)]) : tr("Not run yet")}{r.runs.success ? tr(" · {0} done", [r.runs.success]) : ''}{r.runs.error ? <span className="danger-text"> · {r.runs.error} {tr("failed")}</span> : null}</div>
            </li>
          ))}
        </ul>
      )}
      {editing && <RuleEditor rule={editing} statuses={statuses} users={users} onClose={() => setEditing(null)}
        onSave={async (r) => { await (r.id ? api.saveAutomationRule(projectKey, r.id, r) : api.createAutomationRule(projectKey, r)); setEditing(null); toast(tr("Rule saved."), 'success'); load(); }} />}
      {log && (
        <Modal title={tr("Run log: {0}", [log.rule.name])} onClose={() => setLog(null)} width={640}>
          {log.runs.length === 0 ? <p className="muted">{tr("Not run yet.")}</p> : (
            <table className="table"><thead><tr><th>{tr("When")}</th><th>{tr("Issue")}</th><th>{tr("Result")}</th></tr></thead>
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
      {statuses.map((s) => <option key={s.id} value={s.id}>{tr(s.name)}</option>)}
    </Select>
  );
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await onSave(r); } catch (err) { setError(err); setBusy(false); }
  };
  return (
    <Modal title={r.id ? tr("Edit rule: {0}", [rule.name]) : tr("New rule")} onClose={onClose} width={680}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="rule-form" disabled={busy}>{tr("Save rule")}</button></>}>
      <form id="rule-form" className="form rule-form" onSubmit={save}>
        <ErrorBanner error={error} />
        <label>{tr("Name")}<input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder={tr("Triage urgent bugs")} maxLength={120} required /></label>
        <fieldset>
          <legend>{tr("When")}</legend>
          <Select value={t.type} onChange={(e) => setT({ type: e.target.value })} aria-label={tr("When")}>{TRIGGERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          {t.type === 'transitioned' && (
            <div className="form-row-2">
              <label>{tr("From")}{statusSelect(t.from, (v) => setT({ from: v }), tr("From status"), tr("Any status"))}</label>
              <label>{tr("To")}{statusSelect(t.to, (v) => setT({ to: v }), tr("To status"), tr("Any status"))}</label>
            </div>
          )}
          {t.type === 'fieldChanged' && (
            <label>{tr("Field")}<Select value={t.field ?? ''} onChange={(e) => setT({ field: e.target.value })} aria-label={tr("Field")}>
              <option value="">{tr("Choose a field…")}</option>{FIELDS.map((f) => <option key={f} value={f}>{tr(f)}</option>)}
            </Select></label>
          )}
          {t.type === 'scheduled' && (
            <div className="form-row-3">
              <label>{tr("Every")}<Select value={t.every ?? 'day'} onChange={(e) => setT({ every: e.target.value })} aria-label={tr("Every")}><option value="hour">{tr("Hour")}</option><option value="day">{tr("Day")}</option><option value="week">{tr("Week")}</option></Select></label>
              {t.every === 'week' && <label>{tr("On")}<Select value={String(t.weekday ?? 1)} onChange={(e) => setT({ weekday: Number(e.target.value) })} aria-label={tr("Weekday")}>{[0, 1, 2, 3, 4, 5, 6].map((i) => <option key={i} value={i}>{dayName(i)}</option>)}</Select></label>}
              {t.every !== 'hour' && <label>{tr("At")}<Select value={String(t.hour ?? 9)} onChange={(e) => setT({ hour: Number(e.target.value) })} aria-label={tr("Hour")}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${h}:00`}</option>)}</Select></label>}
            </div>
          )}
          <div className="type-picker" role="group" aria-label={tr("Issue types")}>
            <span className="muted small">{tr("For")}</span>
            {TYPES.map((x) => {
              const on = t.issueTypes?.includes(x);
              return <button key={x} type="button" className={`chip small-chip${on ? ' on' : ''}`} aria-pressed={!!on} onClick={() => setT({ issueTypes: on ? t.issueTypes.filter((y) => y !== x) : [...(t.issueTypes ?? []), x] })}><IssueTypeIcon type={x} size={13} /> {x === 'Subtask' ? 'Sub-task' : x}</button>;
            })}
            <span className="muted small">{t.issueTypes?.length ? '' : tr("(every type)")}</span>
          </div>
        </fieldset>
        <fieldset>
          <legend>{tr("If (optional)")}</legend>
          <label>{tr("The issue matches this JQL")}
            <input value={r.condition} onChange={(e) => setR({ ...r, condition: e.target.value })} placeholder={t.type === 'scheduled' ? tr("updated < -30d AND status != Done") : tr("priority in (Highest, High)")} aria-label={tr("Condition")} />
            <span className="muted small">{t.type === 'scheduled' ? tr("The rule runs on every issue of the project this finds.") : tr("Leave empty to run on every issue the trigger fires for.")}</span>
          </label>
        </fieldset>
        <fieldset>
          <legend>{tr("Then")}</legend>
          {r.actions.map((a, i) => (
            <div key={i} className="rule-action">
              <div className="rule-action-head">
                <Select value={a.type} onChange={(e) => setA(i, { type: e.target.value })} aria-label={tr("Action {0}", [i + 1])}>{ACTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
                <button type="button" className="icon-btn" aria-label={tr("Move up")} disabled={i === 0} onClick={() => setR((x) => { const n = [...x.actions]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return { ...x, actions: n }; })}><ArrowUp size={14} /></button>
                <button type="button" className="icon-btn" aria-label={tr("Move down")} disabled={i === r.actions.length - 1} onClick={() => setR((x) => { const n = [...x.actions]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; return { ...x, actions: n }; })}><ArrowDown size={14} /></button>
                <button type="button" className="icon-btn" aria-label={tr("Remove action {0}", [i + 1])} disabled={r.actions.length === 1} onClick={() => setR((x) => ({ ...x, actions: x.actions.filter((_, n) => n !== i) }))}><Trash2 size={14} /></button>
              </div>
              {['transition', 'transitionSubtasks', 'transitionParent'].includes(a.type) && statusSelect(a.to, (v) => setA(i, { to: v }), tr("Status for action {0}", [i + 1]))}
              {a.type === 'assign' && (
                <Select value={a.to ?? 'reporter'} onChange={(e) => setA(i, { to: e.target.value })} searchable aria-label={tr("Assignee for action {0}", [i + 1])}>
                  <option value="reporter">{tr("Its reporter")}</option><option value="trigger">{tr("Whoever triggered the rule")}</option><option value="none">{tr("Nobody (unassign)")}</option>
                  {users.filter((u) => u.active !== false).map((u) => <option key={u.accountId} value={u.accountId}>{u.displayName}</option>)}
                </Select>
              )}
              {a.type === 'setPriority' && <Select value={a.value ?? 'High'} onChange={(e) => setA(i, { value: e.target.value })} aria-label={tr("Priority for action {0}", [i + 1])}>{PRIORITIES.map((p) => <option key={p} value={p}>{tr(p)}</option>)}</Select>}
              {(a.type === 'addLabel' || a.type === 'removeLabel') && <input value={a.value ?? ''} onChange={(e) => setA(i, { value: e.target.value })} placeholder="label" aria-label={tr("Label for action {0}", [i + 1])} />}
              {a.type === 'dueInDays' && <label className="inline-label">{tr("Due in")} <input type="number" min="0" max="3650" value={a.value ?? 7} onChange={(e) => setA(i, { value: Number(e.target.value) })} aria-label={tr("Days for action {0}", [i + 1])} style={{ width: 90 }} /> {tr("days")}</label>}
              {a.type === 'comment' && <textarea rows={3} value={a.body ?? ''} onChange={(e) => setA(i, { body: e.target.value })} placeholder={tr("Thanks {{actor}}! {{issue.key}} is now {{issue.status}}.")} aria-label={tr("Comment for action {0}", [i + 1])} />}
              {a.type === 'email' && (
                <div className="form">
                  <Select value={['assignee', 'reporter', 'watchers'].includes(a.to) ? a.to : 'address'} onChange={(e) => setA(i, { to: e.target.value === 'address' ? '' : e.target.value })} aria-label={tr("Email to for action {0}", [i + 1])}>
                    <option value="assignee">{tr("Its assignee")}</option><option value="reporter">{tr("Its reporter")}</option><option value="watchers">{tr("Its watchers")}</option><option value="address">{tr("An address…")}</option>
                  </Select>
                  {!['assignee', 'reporter', 'watchers'].includes(a.to) && <input value={a.to ?? ''} onChange={(e) => setA(i, { to: e.target.value })} placeholder={tr("team@example.com")} aria-label={tr("Email address for action {0}", [i + 1])} />}
                  <input value={a.subject ?? ''} onChange={(e) => setA(i, { subject: e.target.value })} placeholder={tr("{{issue.key}} needs a look")} aria-label={tr("Email subject for action {0}", [i + 1])} />
                  <textarea rows={3} value={a.body ?? ''} onChange={(e) => setA(i, { body: e.target.value })} placeholder={tr("{{issue.summary}} ({{issue.url}})")} aria-label={tr("Email text for action {0}", [i + 1])} />
                </div>
              )}
            </div>
          ))}
          <div><button type="button" className="btn btn-subtle" onClick={() => setR((x) => ({ ...x, actions: [...x.actions, { type: 'addLabel', value: '' }] }))}><Plus size={14} /> {tr("Add action")}</button></div>
          <p className="muted small">{tr("Comments and emails can use")} {tr("{{issue.key}}")}, {tr("{{issue.summary}}")}, {tr("{{issue.status}}")}, {tr("{{issue.type}}")}, {tr("{{issue.assignee}}")}, {tr("{{issue.reporter}}")}, {tr("{{issue.url}}")} {tr("and")} {tr("{{actor}}")}.</p>
        </fieldset>
      </form>
    </Modal>
  );
}
