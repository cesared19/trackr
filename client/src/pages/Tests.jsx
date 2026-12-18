import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import { tr } from '../i18n.js';

/**
 * Test management: SparkyTC, built in. Its own web client (served at /sparkytc/) in a frame inside Trackr's shell,
 * signed in with the Trackr session through a one-minute ticket. /tests/<path> opens that SparkyTC page.
 */
export default function Tests({ target }) {
  const location = useLocation();
  const [state, setState] = useState({ loading: true });
  const rest = location.pathname.replace(/^\/tests/, '') || '/';
  // `target`: a page inside SparkyTC to open instead (a project's own Tests: /projects/<code>)
  // inside a project, Tests leaves out its own top bar, project list and title (Trackr's sidebar has them); on Trackr's
  // Tests page they're back (an empty inProject)
  const inProject = target?.match(/^\/projects\/([^/?#]+)/)?.[1] ?? '';
  const query = new URLSearchParams(target ? '' : location.search);
  query.set('inProject', inProject);
  const next = target ? `/sparkytc${target}?${query}` : `/sparkytc${rest}?${query}${location.hash}`;

  useEffect(() => {
    let alive = true;
    let timer;
    const go = async () => {
      try {
        const config = await api.sparkyConfig();
        if (!alive) return;
        if (config.status === 'starting' || config.status === 'importing') {
          setState({ starting: config.status });
          timer = setTimeout(go, 3000);
          return;
        }
        if (!config.enabled) { setState({ off: config }); return; }
        const { url } = await api.sparkySession(next);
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
        <h1>{tr("Tests")}</h1>
        <div className="empty-state">
          <p>{tr("Test management (SparkyTC) isn't running on this server.")}</p>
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
          <p>{state.starting === 'importing' ? tr("Copying in the data from your SparkyTC server…") : tr("Test management is starting (about half a minute after Trackr starts)…")}</p>
        </div>
      )}
      {!state.url && !state.starting && <Spinner />}
      {state.url && <iframe title={tr("Tests (SparkyTC)")} src={state.url} allow="clipboard-read; clipboard-write; fullscreen" />}
    </div>
  );
}
