import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeTicket, readTicket, usernameFor } from '../src/routes/trackr.js'
import { Client, setupAdmin, startEnv, type TestEnv } from './helpers.js'

const SECRET = 'test-secret-shared-with-trackr'

describe('sign-in from Trackr', () => {
	let env: TestEnv
	beforeAll(async () => {
		env = await startEnv({ config: { trackrSsoSecret: SECRET } })
	})
	afterAll(() => env.stop())

	it('reads only tickets signed with the secret and not expired', () => {
		const t = makeTicket(SECRET, { sub: '7', email: 'ana@x.io', name: 'Ana', admin: false })
		expect(readTicket(SECRET, t)?.email).toBe('ana@x.io')
		expect(readTicket('other', t)).toBeNull()
		expect(readTicket(SECRET, `${t.split('.')[0]}x.${t.split('.')[1]}`)).toBeNull()
		expect(readTicket(SECRET, makeTicket(SECRET, { sub: '7', email: 'a@x.io', name: 'A', admin: false, exp: Date.now() - 1 }))).toBeNull()
		expect(usernameFor('ana.lopez+qa@x.io', '7')).toBe('ana.lopezqa')
		expect(usernameFor('a@x.io', '7')).toBe('user-7')
	})

	it('creates the account, signs in, keeps it in step and never takes over another account', async () => {
		await setupAdmin(env) // a co-bord admin named "admin" already exists
		const browser = new Client(env)
		const open = async (ticket: string) => {
			const r = await env.app.inject({ method: 'GET', url: `/api/auth/trackr?ticket=${encodeURIComponent(ticket)}` })
			browser.cookie = String(r.headers['set-cookie']).split(';')[0]
		}
		const ticket = makeTicket(SECRET, { sub: '42', email: 'admin@example.com', name: 'Trackr Admin', admin: true })
		const res = await env.app.inject({ method: 'GET', url: `/api/auth/trackr?ticket=${encodeURIComponent(ticket)}&next=/cobord/boards/x` })
		expect(res.statusCode).toBe(302)
		expect(res.headers.location).toBe('/cobord/boards/x')
		const cookie = String(res.headers['set-cookie']).split(';')[0]
		const me = await env.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })
		expect(me.json().user.displayName).toBe('Trackr Admin')
		expect(me.json().user.isAdmin).toBe(true)
		expect(me.json().user.username).not.toBe('admin') // the existing co-bord "admin" is someone else
		// the same ticket can't be used twice
		expect((await env.app.inject({ method: 'GET', url: `/api/auth/trackr?ticket=${encodeURIComponent(ticket)}` })).statusCode).toBe(401)
		// the next sign-in updates the name and role of the same account
		await open(makeTicket(SECRET, { sub: '42', email: 'admin@example.com', name: 'Renamed', admin: false }))
		const again = await browser.get('/api/auth/me')
		expect(again.body.user.id).toBe(me.json().user.id)
		expect(again.body.user.displayName).toBe('Renamed')
		expect(again.body.user.isAdmin).toBe(false)
		// never redirects to another site
		const away = await env.app.inject({ method: 'GET', url: `/api/auth/trackr?ticket=${encodeURIComponent(makeTicket(SECRET, { sub: '43', email: 'b@x.io', name: 'B', admin: false }))}&next=//evil.example` })
		expect(away.headers.location).toBe('/')
	})
})
