import { type LoaderFunctionArgs, type MetaFunction, useLoaderData } from 'react-router'
import { useEffect, useState } from 'react'
import { createUserSession, safeRedirect } from '~/utility/Session.server'
import { readTicket, trackrSession } from '~/utility/Trackr.server'
import { BASE } from '~/utility/BasePath'

export const meta: MetaFunction = () => [{ title: 'Signing in - SparkyTC' }]

/**
 * Inside Trackr: signs in with a ticket from Trackr (/sso?ticket=…&next=…). Without one (the session ran out), the
 * page asks Trackr for a ticket with the Trackr session this browser has, and comes back.
 */
export async function loader({ request }: LoaderFunctionArgs) {
	const url = new URL(request.url)
	const next = url.searchParams.get('next') ?? '/'
	const ticket = url.searchParams.get('ticket')
	if (!ticket) return { next, error: null }
	const person = readTicket(ticket)
	if (!person) return { next, error: 'This sign-in link has expired. Reload the page to try again.' }
	try {
		return createUserSession(await trackrSession(person), safeRedirect(next.startsWith(`${BASE}/`) ? next.slice(BASE.length) : next))
	} catch (error) {
		return { next, error: error instanceof Error ? error.message : 'Signing in with Trackr failed' }
	}
}

export default function TrackrSignIn() {
	const { next, error } = useLoaderData<typeof loader>()
	const [problem, setProblem] = useState(error)
	useEffect(() => {
		if (error) return
		const token = localStorage.getItem('trackr.token')
		if (!token) {
			;(window.top ?? window).location.href = '/login'
			return
		}
		fetch('/rest/sparkytc/1.0/session', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
			body: JSON.stringify({ next: `${BASE}${next.startsWith('/') ? next : '/'}` }),
		})
			.then(async (r) => {
				const data = await r.json().catch(() => ({}))
				if (r.status === 401) (window.top ?? window).location.href = '/login'
				else if (!r.ok) setProblem(data.errorMessages?.join(' ') || 'Signing in with Trackr failed')
				else window.location.replace(data.url)
			})
			.catch(() => setProblem("Trackr can't be reached"))
	}, [error, next])
	return (
		<div className="flex h-app items-center justify-center p-6 text-sm text-gray-600" role="status">
			{problem ?? 'Signing in…'}
		</div>
	)
}
