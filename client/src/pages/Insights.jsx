import { lazy, Suspense } from 'react';
import { useParams } from 'react-router-dom';
import { Spinner } from '../components/ui.jsx';
import { useApp } from '../App.jsx';

// ProDash, built in: loaded on demand so the rest of Trackr stays light
const InsightsApp = lazy(() => import('../insights/InsightsApp.tsx'));

export default function Insights() {
  const { projectKey } = useParams();
  const { user } = useApp();
  return (
    <div className="page page-wide insights-page">
      <Suspense fallback={<Spinner />}>
        <InsightsApp projectKey={projectKey} lang={user?.language === 'es' ? 'es' : 'en'} />
      </Suspense>
    </div>
  );
}
