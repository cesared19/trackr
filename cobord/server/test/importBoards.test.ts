import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { importBoards } from '../src/importBoards.js'
import { makeTicket } from '../src/routes/trackr.js'
import { Client, createUser, setupAdmin, startEnv, type TestEnv } from './helpers.js'

let from: TestEnv
let to: TestEnv
const SECRET = 'secret-the-old-server-shared-with-trackr'
beforeAll(async () => {
	from = await startEnv({ config: { trackrSsoSecret: SECRET } })
	to = await startEnv({ config: { trackrSsoSecret: 'the-new-one' } })
})
afterAll(async () => {
	await from?.stop()
	await to?.stop()
})

const ada = { sub: '1', email: 'ada@x.io', name: 'Ada Admin', admin: true }
const eddie = { sub: '7', email: 'eddie@x.io', name: 'Eddie Editor', admin: false }

describe('copying boards from another co-bord', () => {
	it('copies projects, boards with their content, files, members and comments, once', async () => {
		const admin = await setupAdmin(from)
		const { id: eddieId, client: eddieClient } = await createUser(from, admin, 'eddie')
		await createUser(from, admin, 'olga')
		const project = (await admin.post('/api/projects', { name: 'Mobile app', description: 'iOS and Android' })).body.project
		await admin.put(`/api/projects/${project.id}/members/${eddieId}`, { role: 'editor' })
		const board = (await admin.post(`/api/projects/${project.id}/boards`, { name: 'Checkout flow' })).body.board

		const form = new FormData()
		form.append('file', new Blob(['%PDF-1.4 spec'], { type: 'application/pdf' }), 'spec é.pdf')
		const asset = (
			await (
				await fetch(`${from.url}/api/boards/${board.id}/assets`, { method: 'POST', headers: { cookie: admin.cookie }, body: form })
			).json()
		).asset

		const doc = new Y.Doc()
		const elements = doc.getMap('elements')
		elements.set('n1', { id: 'n1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, z: 1, text: 'Pay with card' })
		elements.set('m1', {
			id: 'm1',
			type: 'media',
			kind: 'pdf',
			assetId: asset.id,
			src: `/api/assets/${asset.id}`,
			x: 300,
			y: 0,
			w: 400,
			h: 300,
			z: 2,
		})
		await from.db.query('UPDATE boards SET document = $2 WHERE id = $1', [board.id, Buffer.from(Y.encodeStateAsUpdate(doc))])
		await eddieClient.post(`/api/boards/${board.id}/comments`, { elementId: 'n1', x: 10, y: 10, text: 'Which cards?' })

		const steps: string[] = []
		const result = await importBoards(
			to.ctx,
			{ url: from.url, username: 'admin', password: 'password123' },
			{
				actor: ada,
				people: [ada, eddie],
				onProgress: (p) => steps.push(p.step),
			},
		)
		expect(result).toMatchObject({ projects: 1, boards: 1, files: 1, comments: 1, skipped: 0 })
		expect(result.warnings.join(' ')).toContain('not added to projects: Admin')
		expect(steps.at(-1)).toBe('Done')

		// the board keeps its id and content
		const { rows } = await to.db.query(
			'SELECT b.name, b.document, p.name AS project FROM boards b JOIN projects p ON p.id = b.project_id WHERE b.id = $1',
			[board.id],
		)
		expect(rows[0]).toMatchObject({ name: 'Checkout flow', project: 'Mobile app' })
		const copy = new Y.Doc()
		Y.applyUpdate(copy, new Uint8Array(rows[0].document))
		expect((copy.getMap('elements').get('n1') as { text: string }).text).toBe('Pay with card')
		// no trace left on the other server
		expect((await admin.get(`/api/boards/${board.id}/versions`)).body.versions).toEqual([])

		// Ada (Trackr sign-in) owns it, Eddie is an editor; the file and the comment came along
		const signIn = async (person: typeof ada) => {
			const c = new Client(to)
			const r = await to.app.inject({
				method: 'GET',
				url: `/api/auth/trackr?ticket=${encodeURIComponent(makeTicket('the-new-one', person))}`,
			})
			c.cookie = String(r.headers['set-cookie']).split(';')[0]
			return c
		}
		const adaNew = await signIn(ada)
		const eddieNew = await signIn(eddie)
		const projects = (await eddieNew.get('/api/projects')).body.projects
		expect(projects).toEqual([expect.objectContaining({ name: 'Mobile app', role: 'editor', boardCount: 1 })])
		expect(
			(await adaNew.get(`/api/projects/${projects[0].id}/members`)).body.members
				.map((m: { displayName: string; role: string }) => [m.displayName, m.role])
				.sort(),
		).toEqual([
			['Ada Admin', 'owner'],
			['Eddie Editor', 'editor'],
		])
		const file = await fetch(`${to.url}/api/assets/${asset.id}`, { headers: { cookie: eddieNew.cookie } })
		expect(file.status).toBe(200)
		expect(await file.text()).toBe('%PDF-1.4 spec')
		expect(file.headers.get('content-disposition')).toContain(encodeURIComponent('spec é.pdf'))
		const threads = (await eddieNew.get(`/api/boards/${board.id}/comments`)).body.threads
		expect(threads[0]).toMatchObject({
			elementId: 'n1',
			comments: [expect.objectContaining({ author: 'Eddie Editor', text: 'Which cards?' })],
		})

		// copying again only adds what's new
		await admin.post(`/api/projects/${project.id}/boards`, { name: 'Retro' })
		const again = await importBoards(
			to.ctx,
			{ url: from.url, username: 'admin', password: 'password123' },
			{ actor: ada, people: [ada, eddie] },
		)
		expect(again).toMatchObject({ projects: 0, boards: 1, skipped: 1 })
		expect((await to.db.query('SELECT count(*)::int AS n FROM projects')).rows[0].n).toBe(1)
	})

	it('signs in with the shared Trackr secret, and says clearly what went wrong', async () => {
		const viaTicket = await importBoards(to.ctx, { url: from.url, ticketSecret: SECRET }, { actor: ada, people: [ada] })
		expect(viaTicket).toMatchObject({ projects: 0, boards: 0, skipped: 2 })
		await expect(importBoards(to.ctx, { url: from.url, username: 'admin', password: 'nope' }, { actor: ada, people: [] })).rejects.toThrow(
			'Wrong username or password',
		)
		await expect(
			importBoards(to.ctx, { url: 'http://127.0.0.1:9', username: 'a', password: 'b' }, { actor: ada, people: [] }),
		).rejects.toThrow(/Can't reach/)
		await expect(importBoards(to.ctx, { url: 'not a url' }, { actor: ada, people: [] })).rejects.toThrow('Use the address')
	})
})
