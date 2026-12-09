import { useSearchParams } from 'react-router-dom';
import IssueDetail from './IssueDetail.jsx';

/** Opens the issue selected via ?selectedIssue=KEY in a large modal (same URL pattern as Jira boards). */
export default function IssueModal({ onChanged }) {
  const [params, setParams] = useSearchParams();
  const key = params.get('selectedIssue');
  if (!key) return null;
  const close = () => { params.delete('selectedIssue'); setParams(params, { replace: true }); };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal modal-issue" role="dialog" aria-label={key}>
        <IssueDetail key={key} issueKey={key} onClose={close} onChanged={onChanged} />
      </div>
    </div>
  );
}

export function useSelectIssue() {
  const [params, setParams] = useSearchParams();
  return (key) => { params.set('selectedIssue', key); setParams(params); };
}
