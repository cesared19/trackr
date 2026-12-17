import { createHmac, timingSafeEqual } from 'node:crypto'
import { fetchBackend } from './APIClient'

/** Someone Trackr signed in, from its one-minute ticket: base64url(JSON).base64url(HMAC-SHA256), like co-bord's. */
export interface TrackrPerson {
	sub: string
	email: string
	name: string
	admin: boolean
	// the Tests projects Trackr lets them open, and whether they may edit test cases there
	projects?: { code: string; canEditTestCases: boolean }[]
}

// tickets already used (each works once), forgotten once they've expired
const used = new Map<string, number>()

export function readTicket(ticket: string): TrackrPerson | null {
	const secret = process.env.TRACKR_SSO_SECRET
	if (!secret) return null
	const [payload, mac] = ticket.split('.')
	if (!payload || !mac) return null
	const expected = createHmac('sha256', secret).update(payload).digest()
	const given = Buffer.from(mac, 'base64url')
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
	let data: TrackrPerson & { exp: number; nonce: string }
	try {
		data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
	} catch {
		return null
	}
	const now = Date.now()
	for (const [nonce, exp] of used) if (exp < now) used.delete(nonce)
	if (!data.exp || data.exp < now || !data.nonce || used.has(data.nonce)) return null
	used.set(data.nonce, data.exp)
	const projects = Array.isArray(data.projects)
		? data.projects
				.filter((p) => typeof p?.code === 'string')
				.map((p) => ({ code: p.code, canEditTestCases: !!p.canEditTestCases }))
		: undefined
	return { sub: String(data.sub), email: data.email ?? '', name: data.name ?? '', admin: !!data.admin, projects }
}

/** A SparkyTC session for them, from the backend (which shares the secret). */
export async function trackrSession(person: TrackrPerson) {
	const response = await fetchBackend(`${process.env.VITE_API_URL}/api/trackr/v1/session`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Trackr-Secret': process.env.TRACKR_SSO_SECRET ?? '' },
		body: JSON.stringify({
			accountId: person.sub,
			email: person.email,
			name: person.name,
			admin: person.admin,
			...(person.projects ? { projects: person.projects } : {}),
		}),
	})
	const data = await response.json()
	if (!response.ok || data.status !== 'SUCCESS') throw new Error(data.message || 'Signing in with Trackr failed')
	return data.data.token as string
}
