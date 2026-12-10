import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { remindDueTopics } from '../src/routes/topics.js'
import { startFakeConfluence } from './fakeConfluence.js'
import { startFakeJira } from './fakeJira.js'
import { createUser, setupAdmin, startEnv, type TestEnv } from './helpers.js'

let env: TestEnv
let jira: Awaited<ReturnType<typeof startFakeJira>>
let confluence: Awaited<ReturnType<typeof startFakeConfluence>>

beforeAll(async () => {
	env = await startEnv()
	jira = await startFakeJira()
	confluence = await startFakeConfluence()
})
afterAll(async () => {
	await env.stop()
	await jira.app.close()
	await confluence.app.close()
})

interface Topic {
	id: number
	kind: string
	title: string
	status: string
	priority: string
	ownerId: number | null
	ownerName: string | null
	dueDate: string | null
	parentId: number | null
	jira: { key: string; status: string; category: string } | null
	notes: { id: number; day: string; text: string; author: string }[]
}

describe('daily follow-up', () => {
	it('tracks topics and agreements with owners, due dates and notes per daily, for editors to change', async () => {
		const admin = await setupAdmin(env)
		const { client: eddie, id: eddieId } = await createUser(env, admin, 'eddie')
		const { client: vera, id: veraId } = await createUser(env, admin, 'vera')
		const { id: ottoId } = await createUser(env, admin, 'otto')
		const projectId = (await admin.post('/api/projects', { name: 'Team' })).body.project.id
		await admin.put(`/api/projects/${projectId}/members/${eddieId}`, { role: 'editor' })
		await admin.put(`/api/projects/${projectId}/members/${veraId}`, { role: 'viewer' })
		const board = (await eddie.post(`/api/projects/${projectId}/boards`, { name: 'Daily' })).body.board
		const base = `/api/boards/${board.id}`
		const list = async (): Promise<Topic[]> => (await vera.get(`${base}/topics`)).body.topics

		// viewers read; editors change; owners must be in the project
		expect((await vera.post(`${base}/topics`, { title: 'Nope' })).status).toBe(403)
		expect((await eddie.post(`${base}/topics`, { title: 'X', ownerId: ottoId })).body.error).toContain('member of the project')
		expect((await eddie.post(`${base}/topics`, { title: 'X', dueDate: '01/12/2026' })).status).toBe(400)
		expect((await eddie.post(`${base}/topics`, { title: 'X', status: 'maybe' })).status).toBe(400)

		const topic = (
			await eddie.post(`${base}/topics`, {
				title: 'Release date of the lift module',
				priority: 'high',
				note: 'Waiting for the supplier',
				day: '2026-12-01',
			})
		).body.id
		const agreement = (
			await eddie.post(`${base}/topics`, {
				kind: 'agreement',
				title: 'Vera asks the supplier',
				ownerId: veraId,
				dueDate: '2026-12-03',
				parentId: topic,
			})
		).body.id
		let topics = await list()
		expect(topics).toEqual([
			expect.objectContaining({
				id: topic,
				kind: 'topic',
				status: 'open',
				priority: 'high',
				notes: [expect.objectContaining({ day: '2026-12-01', text: 'Waiting for the supplier', author: 'EDDIE' })],
			}),
			expect.objectContaining({
				id: agreement,
				kind: 'agreement',
				ownerId: veraId,
				ownerName: 'VERA',
				dueDate: '2026-12-03',
				parentId: topic,
			}),
		])

		// assigning someone tells them
		const notes = async () =>
			(await vera.get('/api/notifications')).body.notifications as { kind: string; text: string; elementId: string }[]
		expect((await notes())[0]).toMatchObject({ kind: 'topic', elementId: `topic:${agreement}` })
		expect((await notes())[0].text).toContain('Assigned you an agreement')

		// the next daily: a note and a new status
		expect((await eddie.post(`${base}/topics/${agreement}/notes`, { day: '2026-12-02', text: 'Supplier answered: Friday' })).status).toBe(
			200,
		)
		expect((await eddie.put(`${base}/topics/${topic}`, { status: 'blocked', dueDate: '2026-12-05' })).status).toBe(200)
		expect((await eddie.post(`${base}/dailies`, { day: '2026-12-02', frameId: 'frame-2' })).status).toBe(200)
		const read = (await vera.get(`${base}/topics`)).body
		expect(read.dailies).toEqual([{ day: '2026-12-02', frameId: 'frame-2' }])
		topics = read.topics
		expect(topics[0]).toMatchObject({ status: 'blocked', dueDate: '2026-12-05' })
		expect(topics[1].notes.map((n) => n.day)).toEqual(['2026-12-02'])

		// only the author edits a note; editors delete
		const noteId = topics[1].notes[0].id
		expect((await admin.put(`${base}/topic-notes/${noteId}`, { text: 'Changed' })).status).toBe(403)
		expect((await eddie.put(`${base}/topic-notes/${noteId}`, { text: 'Supplier answered: Friday 10:00' })).status).toBe(200)

		// due today: the owner is reminded once
		expect(await remindDueTopics(env.db, '2026-12-03')).toBe(1)
		expect(await remindDueTopics(env.db, '2026-12-04')).toBe(0)
		expect((await notes())[0].text).toBe('Agreement due 2026-12-03: Vera asks the supplier')
		// a new due date reminds again
		await eddie.put(`${base}/topics/${agreement}`, { dueDate: '2026-12-10' })
		expect(await remindDueTopics(env.db, '2026-12-10')).toBe(1)
		// done items aren't reminded
		await eddie.put(`${base}/topics/${agreement}`, { status: 'done', dueDate: '2026-12-11' })
		expect(await remindDueTopics(env.db, '2026-12-12')).toBe(0)
		await eddie.put(`${base}/topics/${agreement}`, { status: 'open' })

		// an agreement becomes a Jira issue, and closes when the issue is done
		const jiraBase = `/api/projects/${projectId}/jira`
		expect((await eddie.post(`${base}/topics/${agreement}/jira`, {})).body.error).toContain('not connected to Jira')
		await admin.put(jiraBase, { url: jira.url, email: 'bot@example.com', token: 'atl_good', projectKey: 'QA', issueType: 'Task' })
		expect((await vera.post(`${base}/topics/${agreement}/jira`, {})).status).toBe(403)
		const issue = (await eddie.post(`${base}/topics/${agreement}/jira`, { boardUrl: 'http://cobord.test/boards/x' })).body
		expect(issue.key).toMatch(/^QA-/)
		expect((await eddie.post(`${base}/topics/${agreement}/jira`, {})).status).toBe(409)
		const created = jira.issues.get(issue.key)!
		expect(created.summary).toBe('Vera asks the supplier')
		expect(JSON.stringify(created.description)).toContain('2026-12-02: Supplier answered: Friday 10:00')
		await fetch(`${jira.url}/_test/issues/${issue.key}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ status: 'Done', category: 'done' }),
		})
		// the status is checked again on reading (at most every 5 minutes; every time in tests)
		const readAgain = async () => {
			for (let i = 0; i < 40; i++) {
				const t = (await list()).find((x) => x.id === agreement)!
				if (t.status === 'done') return t
				await new Promise((r) => setTimeout(r, 100))
			}
			return (await list()).find((x) => x.id === agreement)!
		}
		const closed = await readAgain()
		expect(closed).toMatchObject({ status: 'done', jira: { key: issue.key, status: 'Done', category: 'done' } })

		// the minutes of a daily, in Confluence
		const cbase = `/api/projects/${projectId}/confluence`
		await admin.put(cbase, { url: `${confluence.url}/wiki/home`, email: 'bot@example.com', token: 'atl_good', spaceKey: 'QA' })
		expect((await vera.post(`${base}/dailies/2026-12-02/confluence`, { boardUrl: 'http://cobord.test/boards/x' })).status).toBe(403)
		const published = (await eddie.post(`${base}/dailies/2026-12-02/confluence`, { boardUrl: 'http://cobord.test/boards/x' })).body
		expect(published.updated).toBe(false)
		const page = [...confluence.pages.values()].find((p) => p.title === 'Daily: daily 2026-12-02')!
		expect(page.storage).toContain('Supplier answered: Friday 10:00')
		expect(page.storage).toContain('<h2>Still open</h2>')
		expect(page.storage).toContain('Release date of the lift module')
		// publishing the same day again updates the page
		expect((await eddie.post(`${base}/dailies/2026-12-02/confluence`, { boardUrl: 'http://cobord.test/boards/x' })).body.updated).toBe(true)

		// deleting a topic keeps its agreements, without the topic
		expect((await eddie.delete(`${base}/topics/${topic}`)).status).toBe(200)
		expect((await list()).map((t) => [t.id, t.parentId])).toEqual([[agreement, null]])
		// someone else's board is out of reach
		const other = (
			await admin.post(`/api/projects/${(await admin.post('/api/projects', { name: 'Other' })).body.project.id}/boards`, { name: 'X' })
		).body.board
		expect((await eddie.get(`/api/boards/${other.id}/topics`)).status).toBe(404)
	})
})
