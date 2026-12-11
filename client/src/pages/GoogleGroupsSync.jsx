// System settings → Sign-in → Google groups: keep chosen Google Workspace groups in step with Trackr groups, so project
// access follows Google. Server side: server/src/directory.js.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, RefreshCw } from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';
import { ErrorBanner, Spinner, timeAgo } from '../components/ui.jsx';
import Select from '../components/Select.jsx';
import { GoogleMark } from './Login.jsx';
import { GroupIcon, flatTree, groupTree } from './Groups.jsx';

export default function GoogleGroupsSync() {
  const { toast } = useApp();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [f, setF] = useState({ key: '', adminEmail: '' });
  const [google, setGoogle] = useState(null); // groups in Google, once loaded
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [choices, setChoices] = useState({}); // google id → { as: '' | 'team' | 'group' | 'g:<trackr id>', parentId }
  const [trackrGroups, setTrackrGroups] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const loadTrackr = () => api.groups().then((x) => setTrackrGroups(flatTree(groupTree(x.groups)))).catch(() => {});
  useEffect(() => {
    api.directory().then((x) => { setD(x); setF({ key: '', adminEmail: x.adminEmail }); }).catch(setError);
    loadTrackr();
  }, []);
  if (!d) return error ? <ErrorBanner error={error} /> : <Spinner />;

  const saveConnection = async (e) => {
    e.preventDefault();
    try {
      const x = await api.saveDirectory({ adminEmail: f.adminEmail, ...(f.key ? { key: f.key } : {}) });
      setD(x); setF({ key: '', adminEmail: x.adminEmail }); setError(null);
      toast('Google connection saved.', 'success');
    } catch (err) { setError(err); }
  };
  const readFile = async (e) => {
    const file = e.target.files?.[0];
    if (file) { const text = await file.text(); setF((x) => ({ ...x, key: text })); }
  };
  const loadGoogle = async () => {
    setLoadingGoogle(true);
    try { setGoogle((await api.googleGroups()).groups); setError(null); } catch (err) { setError(err); } finally { setLoadingGoogle(false); }
  };
  const linkedIds = new Set(d.linked.map((l) => l.sourceId));
  const chosen = Object.entries(choices).filter(([, c]) => c.as);
  const link = async () => {
    const links = chosen.map(([id, c]) => {
      const gg = google.find((x) => x.id === id);
      return c.as.startsWith('g:')
        ? { sourceId: id, email: gg.email, groupId: c.as.slice(2) }
        : { sourceId: id, email: gg.email, name: gg.name, kind: c.as, parentId: c.parentId || null };
    });
    try {
      setD(await api.linkGoogleGroups(links)); setChoices({}); loadTrackr();
      toast(`${links.length} Google group${links.length === 1 ? '' : 's'} linked. Sync to bring their people in.`, 'success');
    } catch (err) { setError(err); }
  };
  const sync = async () => {
    setSyncing(true);
    try { const x = await api.syncDirectory(); setD(x); loadTrackr(); toast(x.result.ok ? 'Synced with Google.' : 'The sync failed; see below.', x.result.ok ? 'success' : 'error'); } catch (err) { setError(err); } finally { setSyncing(false); }
  };
  const setDaily = async (on) => { try { setD(await api.saveDirectory({ enabled: on })); } catch (err) { setError(err); } };
  const r = d.lastResult;
  const parents = (kind) => trackrGroups.filter((p) => (kind === 'team' ? p.kind === 'org' : p.kind !== 'group'));

  return (
    <section className="settings-card">
      <h2><GoogleMark size={20} /> Google groups</h2>
      <p className="muted small">
        Keep Google Workspace groups in step with Trackr's <Link to="/admin/groups">groups and teams</Link>: their names and who is in them.
        Give such a group a role in a project, and project access follows Google. Someone added to the Google group gets access at the next sync; someone removed loses it.
      </p>
      <ErrorBanner error={error} />
      <details open={!d.serviceAccount}>
        <summary className="small">How to connect Google (once, by a Workspace super-admin)</summary>
        <ol className="steps small">
          <li>In Google Cloud Console, in any project: enable the <strong>Admin SDK API</strong>, then create a <strong>service account</strong> and a <strong>JSON key</strong> for it.</li>
          <li>In the Google Admin console, open <strong>Security → Access and data control → API controls → Domain-wide delegation</strong>, add the service account's client ID{d.serviceAccount?.clientId && <> (<code>{d.serviceAccount.clientId}</code>)</>} with this scope:
            <div className="copy-field" style={{ marginTop: 4 }}>
              <input readOnly value={d.scope} onFocus={(e) => e.target.select()} aria-label="Scope" />
              <button type="button" className="btn" onClick={() => { navigator.clipboard?.writeText(d.scope); toast('Copied'); }} aria-label="Copy scope"><Copy size={15} /></button>
            </div>
          </li>
          <li>Below, add the JSON key and the email of a Workspace administrator for Trackr to act as (it only reads groups).</li>
        </ol>
      </details>
      <form className="form" onSubmit={saveConnection}>
        <label>Service account key (JSON)
          <input type="file" accept="application/json,.json" onChange={readFile} aria-label="Service account key file" />
          <span className="muted small">{f.key ? 'Key ready to save.' : d.serviceAccount ? `Saved: ${d.serviceAccount.email}. Choose a file to replace it.` : 'Not added yet.'}</span>
        </label>
        <label>Act as this Workspace administrator <input type="email" value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} placeholder="admin@acme.com" /></label>
        <div className="form-actions">
          <button className="btn btn-primary">Save connection</button>
          <button type="button" className="btn" disabled={!d.serviceAccount || !d.adminEmail || loadingGoogle} onClick={loadGoogle}>
            {loadingGoogle ? 'Loading…' : 'Choose groups to sync'}
          </button>
        </div>
      </form>

      {google && (
        <>
          <h3>Groups in Google</h3>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Google group</th><th>In Trackr</th><th>Sits in</th></tr></thead>
              <tbody>
                {google.map((gg) => {
                  const c = choices[gg.id] ?? { as: '', parentId: '' };
                  const set = (patch) => setChoices({ ...choices, [gg.id]: { ...c, ...patch } });
                  return (
                    <tr key={gg.id}>
                      <td><strong>{gg.name}</strong><div className="muted small">{gg.email} · {gg.directMembersCount} direct member{gg.directMembersCount === 1 ? '' : 's'}</div></td>
                      <td>{linkedIds.has(gg.id) ? <span className="muted small">Synced</span> : (
                        <Select value={c.as} onChange={(e) => set({ as: e.target.value, parentId: '' })} aria-label={`Sync ${gg.name} as`}>
                          <option value="">Don't sync</option>
                          <option value="team" icon={<GroupIcon kind="team" />}>New team</option>
                          <option value="group" icon={<GroupIcon kind="group" />}>New group</option>
                          {trackrGroups.filter((t) => !t.source).length > 0 && (
                            <optgroup label="An existing Trackr group">
                              {trackrGroups.filter((t) => !t.source).map((t) => <option key={t.id} value={`g:${t.id}`} icon={<GroupIcon kind={t.kind} />}>{t.name}</option>)}
                            </optgroup>
                          )}
                        </Select>
                      )}</td>
                      <td>{(c.as === 'team' || c.as === 'group') && (
                        <Select value={c.parentId} onChange={(e) => set({ parentId: e.target.value })} aria-label={`Where ${gg.name} sits`}>
                          <option value="">Nothing (on its own)</option>
                          {parents(c.as).map((p) => <option key={p.id} value={p.id} icon={<GroupIcon kind={p.kind} />}>{p.name}</option>)}
                        </Select>
                      )}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">Linking an existing Trackr group hands its people over to Google: the next sync replaces them with the Google group's members.</p>
          <div className="form-actions"><button className="btn btn-primary" disabled={!chosen.length} onClick={link}>Link {chosen.length || ''} group{chosen.length === 1 ? '' : 's'}</button></div>
        </>
      )}

      <h3>Synced groups</h3>
      {d.linked.length ? (
        <table className="table members-table">
          <tbody>
            {d.linked.map((l) => (
              <tr key={l.id}>
                <td><span className="cell-user"><GroupIcon kind={l.kind} /> <Link to={`/admin/groups?group=${l.id}`}>{l.name}</Link></span><div className="muted small">{l.email}</div></td>
                <td className="small">{l.members} {l.members === 1 ? 'person' : 'people'}</td>
                <td><button className="link-btn danger" onClick={async () => { setD(await api.unlinkGoogleGroup(l.id)); loadTrackr(); }}
                  title="It stays, with its people, as a group you manage in Trackr">Stop syncing</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted small">None yet. Choose groups above.</p>}
      <div className="form-actions" style={{ marginTop: 10 }}>
        <button className="btn" disabled={!d.linked.length || syncing} onClick={sync}><RefreshCw size={15} /> {syncing ? 'Syncing…' : 'Sync now'}</button>
        <label className="checkbox"><input type="checkbox" checked={!!d.enabled} disabled={!d.serviceAccount} onChange={(e) => setDaily(e.target.checked)} /> Sync every day</label>
      </div>
      {r && (
        <div className={`test-result ${r.ok ? 'ok' : 'bad'}`} role="status" style={{ marginTop: 10 }}>
          <strong>{r.ok ? 'Last sync' : 'Last sync failed'}</strong> <span className="muted">{timeAgo(r.at)}{r.trigger === 'daily' ? ' (daily)' : ''}</span>
          {r.ok ? (
            <p className="small">
              {r.groups} group{r.groups === 1 ? '' : 's'}: {r.added} added, {r.removed} removed{r.created ? `, ${r.created} new account${r.created === 1 ? '' : 's'}` : ''}.
              {r.unlinked.length > 0 && ` No longer in Google, kept as hand-made groups: ${r.unlinked.join(', ')}.`}
              {r.notInTrackr.length > 0 && <> Not in Trackr yet ({r.notInTrackr.length}): {r.notInTrackr.slice(0, 8).join(', ')}{r.notInTrackr.length > 8 ? '…' : ''}. Add them in People, or let Google sign-in create accounts.</>}
            </p>
          ) : <p className="small">{r.error}</p>}
        </div>
      )}
    </section>
  );
}
