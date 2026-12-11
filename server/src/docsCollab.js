// Live co-editing for Docs: everyone editing a page types into one shared Yjs document (TipTap's Collaboration
// extension on the client, Hocuspocus here). The socket is /rest/docs/1.0/collab; it signs in with the Trackr token.
// The session is kept in doc_collab, so unpublished changes survive restarts and are there for the next person.
// Publishing still makes a version from the editor's HTML (routes/docs.js); the session then carries on from it.
import { Hocuspocus } from '@hocuspocus/server';
import { hasFeature } from './userTypes.js';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import { db, now, bus } from './db.js';
import { getPageRow, canEdit, setLiveEditors } from './docs.js';

const NAME = /^page\.(\d+)$/;
const pageIdOf = (name) => Number(NAME.exec(name)?.[1]);
const userForToken = (token) => (token ? db.prepare(
  'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1',
).get(token) : null);

/** Which connection fills an empty session with the published page (only one may, or the text would be doubled). */
const seeders = new Map(); // documentName -> socketId

function store(documentName, document) {
  const id = pageIdOf(documentName);
  if (!document.getMap('meta').get('seeded')) return; // nothing typed yet
  const state = Buffer.from(Y.encodeStateAsUpdate(document));
  const version = Number(document.getMap('meta').get('version')) || 1;
  db.prepare(`INSERT INTO doc_collab (page_id, state, base_version, updated_at) VALUES (?,?,?,?)
    ON CONFLICT(page_id) DO UPDATE SET state = excluded.state, base_version = excluded.base_version, updated_at = excluded.updated_at`)
    .run(id, state, version, now());
  // a new page's title shows in the tree before it's published
  const title = document.getText('title').toString().replace(/\s+/g, ' ').trim().slice(0, 255);
  if (title) db.prepare("UPDATE doc_pages SET title = ? WHERE id = ? AND status = 'draft' AND title != ?").run(title, id, title);
}

export function createDocsCollab() {
  const hocuspocus = new Hocuspocus({
    quiet: true,
    debounce: 1000,
    maxDebounce: 5000,

    async onAuthenticate({ documentName, token, requestHeaders }) {
      const origin = requestHeaders.get('origin');
      if (origin && new URL(origin).host !== requestHeaders.get('host')) throw new Error('Wrong origin');
      const user = userForToken(token);
      if (!user) throw new Error('Not signed in');
      const id = pageIdOf(documentName);
      let page;
      try { page = getPageRow(id); } catch { throw new Error('Page not found'); }
      if (page.status === 'trashed' || !canEdit(user, page) || !hasFeature(user, 'docs')) throw new Error('You cannot edit this page');
      return { user };
    },

    async onLoadDocument({ documentName, document }) {
      const id = pageIdOf(documentName);
      const page = getPageRow(id);
      const row = db.prepare('SELECT state, base_version FROM doc_collab WHERE page_id = ?').get(id);
      // a session that started from an older version than the published one is stale (the page was changed elsewhere
      // while nobody was editing): start again from the page
      if (row && (row.base_version === page.version || page.status === 'draft')) Y.applyUpdate(document, new Uint8Array(row.state));
      else if (row) db.prepare('DELETE FROM doc_collab WHERE page_id = ?').run(id);
      const meta = document.getMap('meta');
      if (!meta.get('version')) document.transact(() => meta.set('version', page.version));
      return document;
    },

    async onStoreDocument({ documentName, document }) {
      try { store(documentName, document); } catch (e) { if (!/FOREIGN KEY/.test(e.message)) throw e; } // the page was deleted
    },

    // the first editor of an empty session asks to fill it; the others get the text from them
    async onStateless({ connection, documentName, document, payload }) {
      let msg;
      try { msg = JSON.parse(payload); } catch { return; }
      if (msg.type !== 'claim-seed' || document.getMap('meta').get('seeded')) return;
      const holder = seeders.get(documentName);
      if (holder && document.getConnections().some((c) => c.socketId === holder)) return;
      seeders.set(documentName, connection.socketId);
      connection.sendStateless(JSON.stringify({ type: 'seed' }));
    },

    async afterUnloadDocument({ documentName }) { seeders.delete(documentName); },
  });

  // the page was published or changed while (or before) people edit it
  bus.on('doc_page_changed', ({ pageId, version, fromEditor, by }) => {
    const live = hocuspocus.documents.get(`page.${pageId}`);
    if (live) {
      // published from the session: everyone's next publish starts from this version. Changed elsewhere: the
      // editors find out when they publish (and may publish theirs anyway)
      if (fromEditor) live.transact(() => { live.getMap('meta').set('version', version); live.getMap('meta').set('publishedBy', by ?? ''); });
      return;
    }
    if (fromEditor) db.prepare('UPDATE doc_collab SET base_version = ? WHERE page_id = ?').run(version, pageId);
    else db.prepare('DELETE FROM doc_collab WHERE page_id = ?').run(pageId);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 20 * 1024 * 1024 });
  function upgrade(req, socket, head) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const connection = hocuspocus.handleConnection(ws, new Request(`http://localhost${req.url}`, { headers }));
      ws.on('message', (data) => connection.handleMessage(new Uint8Array(Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data))));
      ws.on('pong', () => connection.touch?.());
      ws.on('close', (code, reason) => connection.handleClose({ code, reason: reason.toString() }));
    });
  }
  async function close() {
    for (const d of hocuspocus.documents.values()) { try { store(d.name, d); } catch (e) { console.error('Saving a page being edited failed:', e); } }
    hocuspocus.closeConnections();
  }
  /** People in a page's live session (for the page view's "being edited" note). */
  const editorsOf = (pageId) => {
    const d = hocuspocus.documents.get(`page.${pageId}`);
    if (!d) return [];
    const seen = new Map();
    for (const c of d.getConnections()) if (c.context?.user) seen.set(c.context.user.id, c.context.user);
    return [...seen.values()];
  };
  setLiveEditors(editorsOf);
  return { hocuspocus, upgrade, close, editorsOf };
}
