import { useParams } from 'react-router-dom';
import IssueDetail from '../components/IssueDetail.jsx';

export default function IssuePage() {
  const { issueKey } = useParams();
  return <div className="page page-wide"><IssueDetail key={issueKey} issueKey={issueKey} /></div>;
}
