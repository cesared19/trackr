import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { followShortLink, isShortLink } from '../src/routes/media.js'
import { createUser, setupAdmin, startEnv, type TestEnv } from './helpers.js'

/** A fetch that answers from a table of redirects, recording what was asked. */
function fakeFetch(redirects: Record<string, string>, asked: string[] = []): typeof fetch {
	return (async (input: string | URL | Request) => {
		const url = input.toString()
		asked.push(url)
		const to = redirects[url]
		return to ? new Response(null, { status: 302, headers: { location: to } }) : new Response('page', { status: 200 })
	}) as typeof fetch
}

describe('short links of TikTok and Facebook', () => {
	it('follows only TikTok and Facebook short links, and only to TikTok and Facebook', async () => {
		expect(isShortLink('https://vm.tiktok.com/ZMabc123/')).toBe(true)
		expect(isShortLink('https://www.tiktok.com/t/ZTabc/')).toBe(true)
		expect(isShortLink('https://fb.watch/abcDEF/')).toBe(true)
		expect(isShortLink('https://www.facebook.com/share/v/1AbC/')).toBe(true)
		expect(isShortLink('https://www.tiktok.com/@ana/video/7312345678901234567')).toBe(false)
		expect(isShortLink('https://example.com/t/x')).toBe(false)
		expect(isShortLink('http://169.254.169.254/latest')).toBe(false)

		const video = 'https://www.tiktok.com/@ana/video/7312345678901234567?is_from_webapp=1'
		const asked: string[] = []
		const fetchImpl = fakeFetch(
			{
				'https://vm.tiktok.com/ZMabc123/': 'https://m.tiktok.com/v/7312345678901234567.html',
				'https://m.tiktok.com/v/7312345678901234567.html': video,
				'https://fb.watch/evil/': 'https://example.com/steal',
				'https://fb.watch/login/': 'https://www.facebook.com/login/?next=x',
				'https://fb.watch/abcDEF/': 'https://www.facebook.com/watch/?v=123456789',
				'https://www.facebook.com/share/v/1AbC/': '/reel/987654321/',
			},
			asked,
		)
		expect(await followShortLink('https://vm.tiktok.com/ZMabc123/', fetchImpl)).toBe(video)
		expect(await followShortLink('https://fb.watch/abcDEF/', fetchImpl)).toBe('https://www.facebook.com/watch/?v=123456789')
		// relative redirects stay on the same site
		expect(await followShortLink('https://www.facebook.com/share/v/1AbC/', fetchImpl)).toBe('https://www.facebook.com/reel/987654321/')
		// anywhere else, or a sign-in page, isn't followed
		expect(await followShortLink('https://fb.watch/evil/', fetchImpl)).toBeNull()
		expect(asked).not.toContain('https://example.com/steal')
		expect(await followShortLink('https://fb.watch/login/', fetchImpl)).toBeNull()
		expect(await followShortLink('https://example.com/x', fetchImpl)).toBeNull()
	})

	describe('the route', () => {
		let env: TestEnv
		beforeAll(async () => {
			env = await startEnv()
		})
		afterAll(async () => env.stop())

		it('lets editors follow short links, and nothing else', async () => {
			const admin = await setupAdmin(env)
			const { client: eddie, id: eddieId } = await createUser(env, admin, 'eddie')
			const { client: vera, id: veraId } = await createUser(env, admin, 'vera')
			const project = (await admin.post('/api/projects', { name: 'Social' })).body.project
			await admin.put(`/api/projects/${project.id}/members/${eddieId}`, { role: 'editor' })
			await admin.put(`/api/projects/${project.id}/members/${veraId}`, { role: 'viewer' })
			const board = (await eddie.post(`/api/projects/${project.id}/boards`, { name: 'Campaign' })).body.board
			env.ctx.config.mediaFetch = fakeFetch({ 'https://vm.tiktok.com/ZMabc123/': 'https://www.tiktok.com/@ana/video/7312345678901234567' })
			const path = `/api/boards/${board.id}/media/resolve`

			expect((await eddie.post(path, { url: 'https://vm.tiktok.com/ZMabc123/' })).body).toEqual({
				url: 'https://www.tiktok.com/@ana/video/7312345678901234567',
			})
			expect((await vera.post(path, { url: 'https://vm.tiktok.com/ZMabc123/' })).status).toBe(403)
			expect((await eddie.post(path, { url: 'http://localhost:5432/' })).status).toBe(400)
			expect((await eddie.post(path, { url: 'https://vm.tiktok.com/unknown/' })).status).toBe(422)
		})
	})
})
