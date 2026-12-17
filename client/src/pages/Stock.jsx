import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import { tr } from '../i18n.js';

/**
 * Stock: SparkStock (device stock), built in. Its own web client (served at /sparkstock/) in a frame inside Trackr's
 * shell, signed in with the Trackr session through a one-minute ticket. /stock/<path> opens that SparkStock page.
 */
export default function Stock() {
  const location = useLocation();
  const [state, setState] = useState({ loading: true });
  const next = `${location.pathname.replace(/^\/stock/, '') || '/'}${location.search}${location.hash}`;

  useEffect(() => {
    let alive = true;
    let timer;
    const go = async () => {
      try {
        const config = await api.stockConfig();
        if (!alive) return;
        if (config.status === 'starting') {
          setState({ starting: config.status });
          timer = setTimeout(go, 3000);
          return;
        }
        if (!config.enabled) { setState({ off: config }); return; }
        const { url } = await api.stockSession(next);
        if (alive) setState({ url });
      } catch (e) {
        if (alive) setState({ error: e });
      }
    };
    go();
    return () => { alive = false; clearTimeout(timer); };
    // the frame keeps its own navigation; only a new deep link signs in again
  }, [next]);

  if (state.off) {
    return (
      <div className="page">
        <h1>{tr("Stock")}</h1>
        <div className="empty-state">
          <p>{tr("Device stock (SparkStock) isn't running on this server. It runs together with Tests (SparkyTC).")}</p>
          <p className="muted">{state.off.error ? tr("It could not start: {0}", [state.off.error]) : state.off.reason}</p>
        </div>
      </div>
    );
  }
  if (state.error) return <div className="page"><ErrorBanner error={state.error} /></div>;
  return (
    <div className="whiteboards">
      {state.starting && (
        <div className="page empty-state" role="status">
          <Spinner />
          <p>{tr("Stock is starting (it starts after Tests, about a minute after Trackr)…")}</p>
        </div>
      )}
      {!state.url && !state.starting && <Spinner />}
      {state.url && <iframe title={tr("Stock (SparkStock)")} src={state.url} allow="clipboard-read; clipboard-write; fullscreen" />}
    </div>
  );
}
