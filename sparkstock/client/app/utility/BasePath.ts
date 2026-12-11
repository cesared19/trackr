/**
 * SparkStock inside Trackr is built for /sparkstock/ (SPARKSTOCK_BASE): the router adds the prefix to links and forms,
 * and `withBase` adds it to the plain URLs the browser opens or the server redirects to.
 */
export const BASE = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')

/** Built to run inside Trackr: people sign in with their Trackr account and Trackr's theme applies. */
export const inTrackr = BASE !== ''

export function withBase(path: string) {
	return path.startsWith('/') && !path.startsWith('//') && !path.startsWith(`${BASE}/`) && path !== BASE ? `${BASE}${path}` : path
}

/** The path without the prefix, as the router and redirects expect it. */
export function withoutBase(path: string) {
	return BASE && (path === BASE || path.startsWith(`${BASE}/`)) ? path.slice(BASE.length) || '/' : path
}
