import { AsyncLocalStorage } from 'node:async_hooks'
import crypto from 'node:crypto'
import type { Db } from './db.js'
import { HttpError } from './errors.js'

/**
 * co-bord inside Trackr calls Trackr (as its Jira and Confluence) as the person who is using the board, not with a
 * stored account: Trackr then applies that person's permissions, and what is created is theirs. Each request
 * notes who is signed in; work without a request, like a board rule, runs as the person it belongs to (runAs).
 * The pass Trackr accepts is short-lived and signed with the secret co-bord and Trackr share for sign-in.
 *
 * On its own (not inside Trackr) none of this applies: Jira and Confluence get the stored email and API token.
 */
const store = new AsyncLocalStorage<{ userId?: number }>()
let inTrackr: { secret: string; url: string; db: Db } | null = null

const bare = (url: string) => url.replace(/\/+$/, '')

/** Inside Trackr: its address as co-bord reaches it, and the shared secret. */
export function actInTrackr(db: Db, secret: string | undefined, url: string | undefined) {
	inTrackr = secret && url ? { secret, url: bare(url), db } : null
}

/** Whether an address is the Trackr co-bord runs inside. */
export const isTrackr = (url: string) => !!inTrackr && bare(url) === inTrackr.url

/** Starts a request's record of who is acting (the request's handler runs inside `done`). */
export function actingScope(done: () => void) {
	store.run({}, done)
}

/** The signed-in person of this request. */
export function actingAs(userId: number) {
	const s = store.getStore()
	if (s) s.userId = userId
}

/** Runs work without a request as someone, e.g. a rule as the person who made it. */
export function runAs<T>(userId: number | null | undefined, fn: () => Promise<T>): Promise<T> {
	return store.run({ userId: userId ?? undefined }, fn)
}

export const actingUserId = () => store.getStore()?.userId

/** The credentials for a call: inside Trackr a pass for the acting person instead of the stored ones. */
export async function credentialsFor<A extends { url: string; email: string; token: string }>(auth: A): Promise<A> {
	if (!inTrackr || !isTrackr(auth.url)) return auth
	const userId = actingUserId()
	if (!userId) throw new HttpError(403, 'Sign in to do this: Trackr is used as the person using the board.')
	const { rows } = await inTrackr.db.query<{ trackr_account_id: string | null }>('SELECT trackr_account_id FROM users WHERE id = $1', [
		userId,
	])
	const sub = rows[0]?.trackr_account_id
	if (!sub) throw new HttpError(403, 'Only people who sign in with Trackr can use Trackr from a board.')
	const payload = Buffer.from(JSON.stringify({ sub, exp: Date.now() + 60_000 })).toString('base64url')
	const mac = crypto.createHmac('sha256', inTrackr.secret).update(`act-as.${payload}`).digest('base64url')
	return { ...auth, email: `act-${sub}`, token: `trkas.${payload}.${mac}` }
}
