import type { FastifyInstance } from 'fastify'
import { atLeast, boardAccess } from '../access.js'
import { type Ctx, requireUser } from '../context.js'
import { badRequest, forbidden, HttpError, notFound } from '../errors.js'
import { isUuid } from '../validate.js'

/** Hosts whose short links co-bord follows, and the hosts they may lead to. */
const SHORT_LINK = /^(vm|vt)\.tiktok\.com$|^fb\.watch$/
const SHORT_PATH = { 'tiktok.com': /^\/t\//, 'facebook.com': /^\/share\// } as Record<string, RegExp>
const FOLLOWED = /^((www|m|vm|vt)\.)?tiktok\.com$|^((www|m|web)\.)?facebook\.com$|^fb\.watch$/
const MAX_HOPS = 5

const bare = (host: string) => host.replace(/^(www|m|web)\./, '')

/** Whether a link is a short link co-bord may follow: only TikTok's and Facebook's, over https. */
export function isShortLink(raw: string): boolean {
	let url: URL
	try {
		url = new URL(raw)
	} catch {
		return false
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
	return SHORT_LINK.test(url.hostname) || !!SHORT_PATH[bare(url.hostname)]?.test(url.pathname)
}

/**
 * Follows a TikTok or Facebook short link to the page it stands for. Each step must stay on TikTok or Facebook
 * (so this can't be used to reach anything else); the body is never read. Null when it doesn't get there.
 */
export async function followShortLink(raw: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
	if (!isShortLink(raw)) return null
	let url = new URL(raw)
	if (url.protocol === 'http:') url.protocol = 'https:'
	for (let hop = 0; hop < MAX_HOPS; hop++) {
		const res = await fetchImpl(url, {
			method: 'GET',
			redirect: 'manual',
			signal: AbortSignal.timeout(5000),
			headers: { Accept: 'text/html' },
		})
		await res.body?.cancel().catch(() => {})
		const location = res.headers.get('location')
		if (res.status < 300 || res.status >= 400 || !location) break
		const next = new URL(location, url)
		if (next.protocol !== 'https:' || !FOLLOWED.test(next.hostname)) return null
		url = next
	}
	// still a short link, or a sign-in page: it didn't get to the post or video
	if (isShortLink(url.toString()) || /^\/(login|checkpoint)/.test(url.pathname)) return null
	return url.toString()
}

/** Short links of TikTok videos and Facebook posts, followed for editors adding them to a board. */
export function mediaRoutes(app: FastifyInstance, ctx: Ctx, fetchImpl: typeof fetch = fetch) {
	app.post<{ Params: { id: string } }>('/api/boards/:id/media/resolve', async (req) => {
		const user = await requireUser(ctx, req)
		if (!isUuid(req.params.id)) throw notFound('Board not found')
		const access = await boardAccess(ctx.db, user, req.params.id)
		if (!atLeast(access.role, 'editor')) throw forbidden()
		const raw = (req.body as { url?: unknown } | null)?.url
		if (typeof raw !== 'string' || raw.length > 2000) throw badRequest('url must be a web address')
		if (!isShortLink(raw)) throw badRequest('Only TikTok and Facebook short links are followed')
		const url = await followShortLink(raw, ctx.config.mediaFetch ?? fetchImpl).catch(() => null)
		if (!url) throw new HttpError(422, "This link couldn't be followed to a post or video")
		return { url }
	})
}
