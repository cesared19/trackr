// Slows down guessing: counts attempts per key (an email address, an IP address) in a sliding window, in memory.
// Behind a reverse proxy every request may come from the proxy's address, so per-address limits are generous and the
// per-account limit on wrong passwords does the real work.
const buckets = new Map(); // name → Map(key → [timestamps])

export function limiter(name, { max, windowMs }) {
  if (!buckets.has(name)) buckets.set(name, new Map());
  const map = buckets.get(name);
  const recent = (key) => {
    const now = Date.now();
    const list = (map.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length) map.set(key, list); else map.delete(key);
    return list;
  };
  return {
    /** Seconds to wait, or 0 when another attempt is allowed. */
    blocked(key) {
      const list = recent(key);
      return list.length >= max ? Math.ceil((list[0] + windowMs - Date.now()) / 1000) : 0;
    },
    hit(key) { const list = recent(key); list.push(Date.now()); map.set(key, list); },
    clear(key) { map.delete(key); },
  };
}
export const minutes = (s) => `${Math.max(1, Math.ceil(s / 60))} minute${Math.ceil(s / 60) === 1 ? '' : 's'}`;
/** For tests. */
export const resetLimits = () => { for (const m of buckets.values()) m.clear(); };

// shared by password sign-in (session.js) and scripts' Basic sign-in (auth.js)
export const wrongPasswordByAccount = limiter('wrong-password-account', { max: 10, windowMs: 15 * 60_000 });
export const wrongPasswordByAddress = limiter('wrong-password-address', { max: 100, windowMs: 15 * 60_000 });
