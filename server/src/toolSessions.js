// When Trackr deactivates someone, the built-in tools end their sessions too: Tests (SparkyTC, whose sessions Stock
// uses as well) deactivates their account, and Whiteboards (co-bord) signs them out. Trackr's own sessions end where
// the deactivation happens; it gives them no new tickets, the only way into the tools.
import { builtinSparky } from './builtinSparky.js';
import { cobordUrl, cobordSecret } from './cobord.js';

async function tell(url, secret, accountId) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-trackr-secret': secret },
    body: JSON.stringify({ accountId: String(accountId) }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
}

/** Ends someone's sessions in the built-in tools (in the background; problems are logged, never thrown). */
export function signOutOfTools(userId) {
  const tasks = [];
  const sparky = builtinSparky();
  if (sparky?.secret) tasks.push(tell(`${sparky.backendUrl}/api/trackr/v1/deactivate`, sparky.secret, userId));
  const cobord = cobordUrl();
  const secret = cobordSecret();
  if (cobord && secret) tasks.push(tell(`${cobord}/api/auth/trackr/deactivate`, secret, userId));
  return Promise.allSettled(tasks).then((results) => {
    for (const r of results) if (r.status === 'rejected') console.error(`Signing someone out of a tool failed: ${r.reason?.message ?? r.reason}`);
  });
}
