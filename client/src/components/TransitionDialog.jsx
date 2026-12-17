import { useState } from 'react';
import { api } from '../api.js';
import { ErrorBanner, Modal, UserSelect } from './ui.jsx';
import Select from './Select.jsx';
import DatePicker from './DatePicker.jsx';
import ChipPicker from './ChipPicker.jsx';
import LabelsInput from './LabelsInput.jsx';
import { CustomFieldInput, SeveritySelect, componentOptions, versionOptions } from './IssueFields.jsx';
import { useFieldMeta, severityOptions } from '../fieldsMeta.js';
import { tr } from '../i18n.js';

/**
 * The small form a transition asks for (its screen and required fields, and a comment), shown from the issue's status
 * menu and when a card is dropped on a board. Sends the move with the values; the server checks the rules again.
 */
export default function TransitionDialog({ issue, transition, onClose, onDone }) {
  const projectKey = issue.fields.project.key;
  const meta = useFieldMeta(projectKey);
  const [v, setV] = useState({});
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (val) => setV((x) => ({ ...x, [k]: val?.target ? val.target.value : val }));
  const entries = Object.entries(transition.fields ?? {}).filter(([k]) => k !== 'comment');
  const wantsComment = !!transition.fields?.comment;
  const label = (k, f) => <>{f.name}{f.required && <span className="req"> *</span>}</>;

  const input = (k, f) => {
    const id = `tr-${k}`;
    switch (k) {
      case 'resolution': return <Select id={id} value={v.resolution ?? ''} onChange={set('resolution')} aria-label={tr("Resolution")}><option value="">{tr("Choose…")}</option>{(meta?.resolutions ?? []).map((r) => <option key={r} value={r}>{tr(r)}</option>)}</Select>;
      case 'assignee': return <UserSelect value={v.assignee ?? null} onChange={set('assignee')} />;
      case 'fixVersions': case 'versions': return <ChipPicker id={id} options={versionOptions(meta)} value={v[k] ?? []} onChange={set(k)} placeholder={tr("Choose versions…")} />;
      case 'components': return <ChipPicker id={id} options={componentOptions(meta)} value={v.components ?? []} onChange={set('components')} placeholder={tr("Choose components…")} />;
      case 'labels': return <LabelsInput id={id} project={projectKey} value={v.labels ?? []} onChange={set('labels')} />;
      case 'duedate': case 'startDate': return <DatePicker value={v[k] ?? ''} onChange={set(k)} />;
      case 'storyPoints': return <input id={id} type="number" min="0" step="0.5" value={v.storyPoints ?? ''} onChange={set('storyPoints')} />;
      case 'timetracking': return <input id={id} value={v.timetracking ?? ''} placeholder="2d 4h" onChange={set('timetracking')} />;
      case 'severity': return <SeveritySelect id={id} value={v.severity ?? null} options={severityOptions(meta)} onChange={set('severity')} />;
      case 'description': case 'environment': return <textarea id={id} rows={3} value={v[k] ?? ''} onChange={set(k)} />;
      default: {
        const def = meta?.custom?.find((c) => c.key === k);
        return def ? <CustomFieldInput id={id} field={def} value={v[k]} onChange={set(k)} /> : <input id={id} value={v[k] ?? ''} onChange={set(k)} />;
      }
    }
  };
  const body = () => {
    const out = {};
    for (const [k] of entries) {
      const val = v[k];
      if (val == null || val === '' || (Array.isArray(val) && !val.length)) continue;
      if (k === 'fixVersions' || k === 'versions' || k === 'components') out[k] = val.map((id) => ({ id }));
      else if (k === 'assignee') out.assignee = { accountId: val };
      else if (k === 'timetracking') out.timetracking = { originalEstimate: val };
      else if (k === 'storyPoints') out.storyPoints = Number(val);
      else out[k] = val;
    }
    return out;
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await api.transition(issue.key, transition.id, { fields: body(), comment: comment.trim() || undefined }); onDone?.(); }
    catch (err) { setError(err); setBusy(false); }
  };
  return (
    <Modal title={`${transition.name}: ${issue.key}`} onClose={onClose} width={520}
      footer={<><span className="spacer" /><button className="btn btn-subtle" onClick={onClose}>{tr("Cancel")}</button><button className="btn btn-primary" form="transition-form" disabled={busy}>{transition.name}</button></>}>
      <form id="transition-form" className="form" onSubmit={submit}>
        <ErrorBanner error={error} />
        <p className="muted small">{issue.fields.summary} {tr("moves to")} <strong>{transition.to?.name}</strong>.</p>
        {entries.map(([k, f]) => <label key={k} htmlFor={`tr-${k}`}><span>{label(k, f)}</span>{input(k, f)}</label>)}
        {wantsComment && <label><span>{label('comment', transition.fields.comment)}</span><textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} aria-label={tr("Comment")} /></label>}
      </form>
    </Modal>
  );
}
