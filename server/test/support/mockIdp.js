// A small stand-in for Google (or any OpenID Connect provider), for Trackr's tests: discovery, published keys, an
// authorize page and a token endpoint that checks the client, the redirect and PKCE, and signs ID tokens with RS256.
// `next(claims, { tamper })` makes the next /authorize answer at once as that account; without it, /authorize shows
// a form to pick an account (for browser tests).
import http from 'node:http';
import crypto from 'node:crypto';

export async function startMockIdp({ clientId, clientSecret, port = 0 }) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const rogue = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey; // for a forged signature
  const kid = 'test-key-1';
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };
  const codes = new Map();
  let queued = null;
  const state = { tokenRequests: 0 };

  const sign = (claims, key = privateKey) => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
  };
  const issue = (q, claims, tamper = {}) => {
    const code = crypto.randomBytes(16).toString('hex');
    codes.set(code, { q, claims, tamper });
    const back = new URL(q.redirect_uri);
    back.searchParams.set('code', code);
    back.searchParams.set('state', q.state);
    return back.toString();
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const body = async () => { let b = ''; for await (const c of req) b += c; return Object.fromEntries(new URLSearchParams(b)); };
    if (url.pathname === '/.well-known/openid-configuration') {
      return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
        response_types_supported: ['code'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'] });
    }
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] });
    if (url.pathname === '/authorize' && req.method === 'GET') {
      const q = Object.fromEntries(url.searchParams);
      if (q.client_id !== clientId) return json(400, { error: 'invalid_client' });
      if (queued) { const { claims, tamper } = queued; queued = null; res.writeHead(302, { location: issue(q, claims, tamper) }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(`<!doctype html><title>Mock sign-in</title><h1>Choose an account</h1>
        <form method="post" action="/authorize">
          ${Object.entries(q).map(([k, v]) => `<input type="hidden" name="${k}" value="${String(v).replace(/"/g, '&quot;')}">`).join('')}
          <label>Email <input name="email" aria-label="Email"></label>
          <label>Name <input name="name" aria-label="Name"></label>
          <label>Workspace domain <input name="hd" aria-label="Workspace domain"></label>
          <button>Continue</button> <button name="deny" value="1">Cancel</button>
        </form>`);
    }
    if (url.pathname === '/authorize' && req.method === 'POST') {
      const f = await body();
      if (f.deny) { const back = new URL(f.redirect_uri); back.searchParams.set('error', 'access_denied'); back.searchParams.set('state', f.state); res.writeHead(302, { location: back.toString() }); return res.end(); }
      const claims = { sub: `sub-${f.email}`, email: f.email, email_verified: true, name: f.name || undefined, ...(f.hd ? { hd: f.hd } : {}) };
      res.writeHead(302, { location: issue(f, claims) });
      return res.end();
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      state.tokenRequests++;
      const f = await body();
      const c = codes.get(f.code);
      codes.delete(f.code);
      if (f.client_id !== clientId || f.client_secret !== clientSecret) return json(401, { error: 'invalid_client' });
      if (!c || f.redirect_uri !== c.q.redirect_uri || f.grant_type !== 'authorization_code') return json(400, { error: 'invalid_grant' });
      if (crypto.createHash('sha256').update(f.code_verifier ?? '').digest('base64url') !== c.q.code_challenge) return json(400, { error: 'invalid_grant', error_description: 'PKCE check failed' });
      const t = Math.floor(Date.now() / 1000);
      const claims = { iss: issuer, aud: clientId, iat: t, exp: t + 3600, nonce: c.q.nonce, ...c.claims };
      if (c.tamper.aud) claims.aud = 'someone-else';
      if (c.tamper.expired) { claims.iat = t - 7200; claims.exp = t - 3600; }
      if (c.tamper.nonce) claims.nonce = 'wrong';
      if (c.tamper.iss) claims.iss = 'https://evil.example';
      return json(200, { access_token: 'at', token_type: 'Bearer', expires_in: 3600, id_token: sign(claims, c.tamper.forged ? rogue : privateKey) });
    }
    json(404, { error: 'not_found' });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const issuer = `http://127.0.0.1:${server.address().port}`;
  return {
    issuer, state,
    next: (claims, tamper = {}) => { queued = { claims, tamper }; },
    close: () => new Promise((r) => server.close(r)),
  };
}
