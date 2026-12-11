/**
 * SparkyTC inside Trackr is built for /sparkytc/ (SPARKYTC_BASE): the router adds the prefix to links, forms and
 * redirects by itself, and `withBase` adds it to the plain URLs the browser fetches or opens (attachments, fetch).
 */
export const BASE = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')

/** Built to run inside Trackr: people sign in with their Trackr account and Trackr's theme applies. */
export const inTrackr = BASE !== ''

export function withBase(path: string) {
	return path.startsWith('/') && !path.startsWith('//') && !path.startsWith(`${BASE}/`) ? `${BASE}${path}` : path
}

/** The path without the prefix, as the router and redirects expect it. */
export function withoutBase(path: string) {
	return BASE && (path === BASE || path.startsWith(`${BASE}/`)) ? path.slice(BASE.length) || '/' : path
}
