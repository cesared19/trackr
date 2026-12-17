import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBanner, Spinner } from '../components/ui.jsx';
import { tr } from '../i18n.js';

/**
 * co-bord, built in: its own client (served at /cobord/) in a frame inside Trackr's shell, signed in with the
 * Trackr session through a one-minute ticket. /whiteboards/boards/<id> opens a board directly.
 */
export default function Whiteboards({ target }) {
  const location = useLocation();
  const [state, setState] = useState({ loading: true });
  const frame = useRef(null);
  const rest = location.pathname.replace(/^\/whiteboards/, '') || '/';
  // `target`: a page inside co-bord to open instead (a project's own Whiteboards: /projects/<id>)
  const next = target ? `/cobord${target}` : `/cobord${rest}${location.search}`;

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { enabled } = await api.cobordConfig();
        if (!enabled) return alive && setState({ disabled: true });
        const { url } = await api.cobordSession(next);
        if (alive) setState({ url });
      } catch (e) {
        if (alive) setState({ error: e });
      }
    })();
    return () => { alive = false; };
    // the frame keeps its own navigation; only a new deep link signs in again
  }, [next]);

  if (state.disabled) {
    return (
      <div className="page">
        <h1>{tr("Whiteboards")}</h1>
        <div className="empty-state">
          <p>{tr("co-bord isn't set up on this server yet.")}</p>
          <p className="muted">{tr("An administrator sets")} <code>COBORD_URL</code> {tr("and")} <code>COBORD_SSO_SECRET</code> {tr("for Trackr (see the README), and runs co-bord's server next to it.")}</p>
        </div>
      </div>
    );
  }
  if (state.error) return <div className="page"><ErrorBanner error={state.error} /></div>;
  return (
    <div className="whiteboards">
      {!state.url && <Spinner />}
      {state.url && <iframe ref={frame} title={tr("Whiteboards (co-bord)")} src={state.url} allow="fullscreen; clipboard-read; clipboard-write; autoplay" />}
    </div>
  );
}
