import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { createSession, hashPassword, pickColor } from '../auth.js'
import { type Ctx, setSessionCookie } from '../context.js'
import type { Db } from '../db.js'
import { HttpError, notFound } from '../errors.js'

/**
 * Sign-in from Trackr, when co-bord runs inside it. Trackr gives the signed-in person a ticket signed with the
 * shared TRACKR_SSO_SECRET; opening /api/auth/trackr with it creates (or updates) the matching co-bord account,
 * starts a session and goes on to the page asked for. Trackr admins are co-bord admins.
 */
export interface TrackrTicket {
	/** Trackr's account id. */
	sub: string
	email: string
	name: string
	admin: boolean
	/** Expiry, in ms since the epoch. */
	exp: number
	nonce: string
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url')
const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest()

/** A ticket as Trackr makes it (used by tests; Trackr's server has its own copy). */
export function makeTicket(secret: string, t: Omit<TrackrTicket, 'exp' | 'nonce'> & { exp?: number }): string {
	const payload = b64(JSON.stringify({ ...t, exp: t.exp ?? Date.now() + 60_000, nonce: randomBytes(12).toString('base64url') }))
	return `${payload}.${b64(sign(secret, payload))}`
}

export function readTicket(secret: string, ticket: string): TrackrTicket | null {
	const [payload, mac] = ticket.split('.')
	if (!payload || !mac) return null
	const expected = sign(secret, payload)
	const given = Buffer.from(mac, 'base64url')
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
	try {
		const t = JSON.parse(Buffer.from(payload, 'base64url').toString()) as TrackrTicket
		if (typeof t.sub !== 'string' || typeof t.email !== 'string' || typeof t.name !== 'string' || typeof t.exp !== 'number') return null
		return t.exp > Date.now() ? t : null
	} catch {
		return null
	}
}

/** A username co-bord accepts (3 to 40 letters, digits, dots, dashes, underscores), from the email. */
export function usernameFor(email: string, accountId: string): string {
	let base = email
		.split('@')[0]
		.replace(/[^a-zA-Z0-9._-]/g, '')
		.slice(0, 30)
	if (base.length < 3) base = `user-${accountId}`
	return base
}

/** The co-bord account of a Trackr person: found by Trackr's account id, or made (name and admin kept up to date). */
export async function trackrUser(db: Db, person: Pick<TrackrTicket, 'sub' | 'email' | 'name' | 'admin'>): Promise<number> {
	const name = person.name.trim().slice(0, 80) || person.email
	const existing = await db.query<{ id: number }>('SELECT id FROM users WHERE trackr_account_id = $1', [person.sub])
	if (existing.rows[0]) {
		await db.query('UPDATE users SET display_name = $2, is_admin = $3 WHERE id = $1', [existing.rows[0].id, name, person.admin])
		return existing.rows[0].id
	}
	// a co-bord account with the same username belongs to someone else: never take it over
	let username = usernameFor(person.email, person.sub)
	const taken = await db.query('SELECT 1 FROM users WHERE lower(username) = lower($1)', [username])
	if (taken.rows.length) username = `${username.slice(0, 28)}-t${person.sub}`.slice(0, 40)
	const count = await db.query<{ count: string }>('SELECT count(*) FROM users')
	const inserted = await db.query<{ id: number }>(
		`INSERT INTO users (username, display_name, password_hash, is_admin, color, trackr_account_id)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
		// no password: these accounts only sign in through Trackr
		[
			username,
			name,
			await hashPassword(randomBytes(32).toString('base64url')),
			person.admin,
			pickColor(Number(count.rows[0].count)),
			person.sub,
		],
	)
	return inserted.rows[0].id
}

/** Only paths inside this site: never another host. */
const safeNext = (next: unknown) =>
	typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/'

export function trackrRoutes(app: FastifyInstance, ctx: Ctx) {
	const { db, config } = ctx
	// tickets are good for a minute; each one opens a single session
	const used = new Map<string, number>()

	app.get<{ Querystring: { ticket?: string; next?: string } }>('/api/auth/trackr', async (req, reply) => {
		if (!config.trackrSsoSecret) throw notFound('Not found')
		const ticket = readTicket(config.trackrSsoSecret, String(req.query.ticket ?? ''))
		for (const [nonce, exp] of used) if (exp < Date.now()) used.delete(nonce)
		if (!ticket || used.has(ticket.nonce)) throw new HttpError(401, 'This sign-in link has expired. Open co-bord from Trackr again.')
		used.set(ticket.nonce, ticket.exp)

		const userId = await trackrUser(db, ticket)
		const session = await createSession(db, userId, config.sessionDays)
		setSessionCookie(ctx, reply, session.token, session.expiresAt)
		return reply.redirect(safeNext(req.query.next), 302)
	})

	/**
	 * Someone Trackr deactivated: their co-bord sessions end and their live connections close (Trackr gives them no
	 * more tickets, the only way back in). Only Trackr, with the shared secret, may ask.
	 */
	app.post<{ Body: { accountId?: string } }>('/api/auth/trackr/deactivate', async (req) => {
		const secret = config.trackrSsoSecret
		const given = String(req.headers['x-trackr-secret'] ?? '')
		if (!secret || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) throw notFound('Not found')
		const accountId = String(req.body?.accountId ?? '')
		const { rows } = await db.query<{ id: number }>('SELECT id FROM users WHERE trackr_account_id = $1', [accountId])
		if (!rows[0]) return { signedOut: false }
		await db.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].id])
		await ctx.onAccessChanged?.(rows[0].id)
		return { signedOut: true }
	})
}
