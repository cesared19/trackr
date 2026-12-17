// co-bord inside Trackr: built with base /cobord/ (COBORD_BASE), it shares Trackr's origin, sign-in and theme.
import { useEffect } from 'react'

/** Built to run inside Trackr (served at /cobord/). */
export const inTrackr = import.meta.env.BASE_URL.startsWith('/cobord')
/** Shown in Trackr's Whiteboards frame (Trackr gives the navigation, theme switch and account menu). */
export const embedded = inTrackr && window.self !== window.top
/** Router basename: /cobord inside Trackr, nothing on its own. */
export const basename = import.meta.env.BASE_URL.replace(/\/$/, '')

/** Trackr's session, which the same origin can read. */
export const trackrToken = () => {
	try {
		return localStorage.getItem('trackr.token')
	} catch {
		return null
	}
}

async function trackr<T>(method: string, path: string, body?: unknown): Promise<T> {
	const token = trackrToken()
	const res = await fetch(path, {
		method,
		headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	const data = await res.json().catch(() => ({}))
	if (!res.ok) throw new Error(data.errorMessages?.join(' ') || `Trackr answered ${res.status}`)
	return data as T
}

/**
 * Signs in to co-bord with the Trackr session (a one-minute ticket), then comes back to `next`;
 * without a Trackr session, goes to Trackr's sign-in.
 */
export async function signInThroughTrackr(next: string) {
	const top = window.top ?? window
	if (!trackrToken()) {
		top.location.href = '/login'
		return
	}
	try {
		const { url } = await trackr<{ url: string }>('POST', '/rest/cobord/1.0/session', { next })
		window.location.replace(url)
	} catch {
		top.location.href = '/login'
	}
}

/**
 * A Trackr API token for this person, to connect a co-bord project to Trackr's Jira-compatible API
 * (the address is this Trackr, the account is their email).
 */
export async function trackrJiraCredentials(): Promise<{ url: string; email: string; token: string }> {
	const me = await trackr<{ emailAddress: string }>('GET', '/rest/api/2/myself')
	const { token } = await trackr<{ token: string }>('POST', '/rest/api/2/myself/tokens', { label: 'co-bord' })
	return { url: window.location.origin, email: me.emailAddress, token }
}

/** Follows Trackr's light/dark choice (both keep it in localStorage "theme" on the same origin). */
export function useTrackrTheme() {
	useEffect(() => {
		if (!inTrackr) return
		const onStorage = (e: StorageEvent) => {
			if (e.key !== 'theme') return
			const dark = e.newValue === 'dark' || (e.newValue !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
			document.documentElement.classList.toggle('dark', dark)
			window.dispatchEvent(new Event('themechange'))
		}
		window.addEventListener('storage', onStorage)
		return () => window.removeEventListener('storage', onStorage)
	}, [])
}

/**
 * Inside Trackr, the tools co-bord connects to are Trackr's own: Jira is Trackr (its issues), Confluence is Trackr's
 * Docs and SparkyTC is Trackr's Tests. Text that names them says so there; on its own, co-bord's text is unchanged.
 */
export function named(text: string): string {
	if (!inTrackr) return text
	return text
		.replace(/\bJira issues\b/g, 'Trackr issues')
		.replace(/\bJira issue\b/g, 'Trackr issue')
		.replace(/\bJira\b/g, 'Trackr')
		.replace(/\bConfluence pages\b/g, 'Docs pages')
		.replace(/\bConfluence page\b/g, 'Docs page')
		.replace(/\bConfluence\b/g, 'Docs')
		.replace(/\bSparkyTC\b/g, 'Tests')
}
