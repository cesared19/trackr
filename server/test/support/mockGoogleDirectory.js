// A stand-in for Google's token endpoint and Admin SDK Directory API (groups and members), for Trackr's tests:
// checks the service account's signed JWT (issuer, subject = the admin it acts as, scope, audience) before answering.
import http from 'node:http';
import crypto from 'node:crypto';

export async function startMockDirectory() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const state = {
    groups: [], // [{ id, email, name, description, members: [{ email, type, status }] }]
    allowedAdmin: 'admin@acme.com',
    tokens: new Set(),
    pageSize: 2, // small pages, to exercise paging
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, base);
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/token' && req.method === 'POST') {
      let b = ''; for await (const c of req) b += c;
      const f = Object.fromEntries(new URLSearchParams(b));
      if (f.grant_type !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return json(400, { error: 'unsupported_grant_type' });
      const [h, p, s] = String(f.assertion).split('.');
      if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s ?? '', 'base64url'))) return json(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
      const c = JSON.parse(Buffer.from(p, 'base64url').toString());
      if (c.aud !== `${base}/token` || c.iss !== 'trackr-sync@proj.iam.gserviceaccount.com') return json(400, { error: 'invalid_grant' });
      if (c.sub !== state.allowedAdmin || !String(c.scope).includes('admin.directory.group.readonly')) return json(401, { error: 'unauthorized_client', error_description: 'Client is unauthorized to retrieve access tokens using this method.' });
      const t = crypto.randomBytes(12).toString('hex');
      state.tokens.add(t);
      return json(200, { access_token: t, token_type: 'Bearer', expires_in: 3600 });
    }
    if (!state.tokens.has(String(req.headers.authorization).replace('Bearer ', ''))) return json(401, { error: { message: 'Login Required.' } });
    const page = (items, key) => {
      const start = Number(url.searchParams.get('pageToken') || 0);
      const slice = items.slice(start, start + state.pageSize);
      return json(200, { [key]: slice, ...(start + state.pageSize < items.length ? { nextPageToken: String(start + state.pageSize) } : {}) });
    };
    let m;
    if (url.pathname === '/admin/directory/v1/groups') {
      if (url.searchParams.get('customer') !== 'my_customer') return json(400, { error: { message: 'Bad Request' } });
      return page(state.groups.map(({ members, ...g }) => ({ ...g, directMembersCount: String(members.length) })), 'groups');
    }
    if ((m = url.pathname.match(/^\/admin\/directory\/v1\/groups\/([^/]+)\/members$/))) {
      const g = state.groups.find((x) => x.id === decodeURIComponent(m[1]));
      if (!g) return json(404, { error: { message: 'Resource Not Found: groupKey' } });
      if (url.searchParams.get('includeDerivedMembership') !== 'true') return json(400, { error: { message: 'test expects derived membership' } });
      return page(g.members.map((x) => ({ kind: 'admin#directory#member', status: 'ACTIVE', type: 'USER', ...x })), 'members');
    }
    json(404, { error: { message: 'Not Found' } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const keyFile = {
    type: 'service_account', project_id: 'proj', private_key_id: 'k1', client_id: '1234567890',
    client_email: 'trackr-sync@proj.iam.gserviceaccount.com', token_uri: `${base}/token`,
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
  return { base, state, keyFile, close: () => new Promise((r) => server.close(r)) };
}
