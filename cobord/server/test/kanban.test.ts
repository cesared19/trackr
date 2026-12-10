import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startFakeJira } from './fakeJira.js'
import { createUser, setupAdmin, startEnv, type TestEnv } from './helpers.js'

let env: TestEnv
let jira: Awaited<ReturnType<typeof startFakeJira>>

beforeAll(async () => {
	env = await startEnv()
	jira = await startFakeJira()
})
afterAll(async () => {
	await env.stop()
	await jira.app.close()
})

/** Puts elements on a board as if someone had added them (the board isn't open, so the saved document is read). */
async function placeElements(boardId: string, elements: Record<string, unknown>[]) {
	const doc = new Y.Doc()
	const map = doc.getMap('elements')
	for (const el of elements) map.set(el.id as string, el)
	await env.db.query('UPDATE boards SET document = $2 WHERE id = $1', [boardId, Buffer.from(Y.encodeStateAsUpdate(doc))])
}

const kanbanBlock = (id: string, jiraBoard: number, jql = '') => ({
	id,
	type: 'media',
	kind: 'kanban',
	src: String(jiraBoard),
	name: 'QA',
	...(jql ? { jql } : {}),
	x: 0,
	y: 0,
	w: 900,
	h: 500,
	z: 1,
})

const newIssue = async (body: Record<string, unknown>) =>
	(
		(await (
			await fetch(`${jira.url}/_test/new-issue`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
			})
		).json()) as { key: string }
	).key

interface Kanban {
	board: { id: number; name: string; type: string; projectKey: string }
	sprint: { id: number; name: string } | null
	noActiveSprint: boolean
	columns: { name: string; statuses: { id: string; name: string }[] }[]
	issues: { key: string; summary: string; status: string; statusId: string; assignee: { name: string } | null }[]
}

describe('Jira board on a board', () => {
	it('shows the sprint as a Kanban that editors change: moves, assignee, comments and new issues', async () => {
		const admin = await setupAdmin(env)
		const { client: eddie, id: eddieId } = await createUser(env, admin, 'eddie')
		const { client: vera, id: veraId } = await createUser(env, admin, 'vera')
		const projectId = (await admin.post('/api/projects', { name: 'Team' })).body.project.id
		await admin.put(`/api/projects/${projectId}/members/${eddieId}`, { role: 'editor' })
		await admin.put(`/api/projects/${projectId}/members/${veraId}`, { role: 'viewer' })
		const board = (await eddie.post(`/api/projects/${projectId}/boards`, { name: 'Daily' })).body.board
		const base = `/api/boards/${board.id}`

		// nothing without a Jira connection
		expect((await eddie.get(`${base}/jira/boards`)).status).toBe(409)
		await admin.put(`/api/projects/${projectId}/jira`, {
			url: jira.url,
			email: 'bot@example.com',
			token: 'atl_good',
			projectKey: 'QA',
			issueType: 'Task',
		})

		// editors pick a Jira board; viewers can't list them
		expect((await vera.get(`${base}/jira/boards`)).status).toBe(403)
		const boards = (await eddie.get(`${base}/jira/boards?q=sprint`)).body.boards
		expect(boards).toEqual([{ id: 1, name: 'QA sprint board', type: 'scrum', projectKey: 'QA' }])

		const lift = await newIssue({ summary: 'Lift module API', status: 'To Do', assignee: 'acc-alice' })
		const doors = await newIssue({ summary: 'Doors sensor', status: 'In Review' })
		const later = await newIssue({ summary: 'Not in the sprint', sprint: null })
		const bug = await newIssue({ summary: 'Crash on start', status: 'Done', issueType: 'Bug' })

		// only blocks on the board can be read
		expect((await vera.get(`${base}/kanban/k1`)).status).toBe(404)
		await placeElements(board.id, [
			kanbanBlock('k1', 1),
			kanbanBlock('k2', 2, 'issuetype = Bug'),
			{ id: 'n1', type: 'sticky', x: 0, y: 0, w: 1, h: 1, z: 2 },
		])
		expect((await vera.get(`${base}/kanban/n1`)).status).toBe(404)

		const read = async (id = 'k1'): Promise<Kanban> => (await vera.get(`${base}/kanban/${id}?fresh=1`)).body
		let k = await read()
		expect(k.board).toMatchObject({ name: 'QA sprint board', type: 'scrum' })
		expect(k.sprint).toMatchObject({ name: 'Sprint 7' })
		expect(k.columns.map((c) => [c.name, c.statuses.map((s) => s.name)])).toEqual([
			['To Do', ['To Do']],
			['In Progress', ['In Progress', 'In Review']],
			['Done', ['Done']],
		])
		expect(k.issues.map((i) => i.key).sort()).toEqual([lift, doors, bug].sort())
		expect(k.issues.find((i) => i.key === lift)).toMatchObject({
			summary: 'Lift module API',
			status: 'To Do',
			assignee: { name: 'Alice Doe' },
		})
		// the kanban board, filtered: only bugs
		expect((await read('k2')).issues.map((i) => i.key)).toEqual([bug])

		// viewers can't change anything, nor touch issues outside the block
		expect((await vera.post(`${base}/kanban/k1/issues/${lift}/move`, { column: 'Done' })).status).toBe(403)
		expect((await eddie.post(`${base}/kanban/k1/issues/${later}/move`, { column: 'Done' })).status).toBe(404)
		expect((await eddie.post(`${base}/kanban/k2/issues/${lift}/move`, { column: 'Done' })).status).toBe(404)

		// one transition leads to Done: it's done, with a comment saying who
		const boardUrl = `http://cobord.test/boards/${board.id}`
		expect((await eddie.post(`${base}/kanban/k1/issues/${lift}/move`, { column: 'Done', boardUrl })).body).toMatchObject({
			moved: true,
			status: { name: 'Done' },
		})
		expect(jira.issues.get(lift)).toMatchObject({ status: 'Done', category: 'done' })
		expect(jira.issues.get(lift)!.comments.at(-1)!.text).toBe(`Moved to Done by EDDIE in co-bord.\nOpen in co-bord`)

		// two lead to In Progress: choose
		const choice = (await eddie.post(`${base}/kanban/k1/issues/${lift}/move`, { column: 'In Progress' })).body
		expect(choice.moved).toBe(false)
		expect(choice.choose.map((t: { to: { name: string } }) => t.to.name)).toEqual(['In Progress', 'In Review'])
		const review = choice.choose.find((t: { to: { name: string } }) => t.to.name === 'In Review').id
		expect((await eddie.post(`${base}/kanban/k1/issues/${lift}/move`, { column: 'In Progress', transitionId: review })).body.moved).toBe(
			true,
		)
		expect(jira.issues.get(lift)!.status).toBe('In Review')
		// from the issue panel: any transition Jira offers, without a column
		expect((await eddie.post(`${base}/kanban/k1/issues/${lift}/move`, {})).status).toBe(400)
		expect((await eddie.post(`${base}/kanban/k1/issues/${lift}/move`, { transitionId: 't3' })).status).toBe(400) // already there
		expect((await eddie.post(`${base}/kanban/k1/issues/${lift}/move`, { transitionId: 't2' })).body.moved).toBe(true)
		expect((await eddie.post(`${base}/kanban/k1/issues/${lift}/move`, { transitionId: 't3' })).body.moved).toBe(true)
		// a workflow without the way there
		jira.issues.get(doors)!.transitions = ['2']
		expect((await eddie.post(`${base}/kanban/k1/issues/${doors}/move`, { column: 'Done' })).body.error).toContain('no transition')

		// the read is shared for a few seconds, and fresh after a change
		k = (await vera.get(`${base}/kanban/k1`)).body
		expect(k.issues.find((i) => i.key === lift)!.status).toBe('In Review')

		// assignee
		expect((await eddie.get(`${base}/kanban/k1/assignable?key=${doors}&q=bo`)).body.users).toEqual([
			{ accountId: 'acc-bob', name: 'Bob Ray' },
		])
		expect((await eddie.put(`${base}/kanban/k1/issues/${doors}/assignee`, { accountId: 'acc-bob', name: 'Bob Ray' })).status).toBe(200)
		expect(jira.issues.get(doors)!.assignee).toMatchObject({ displayName: 'Bob Ray' })
		expect(jira.issues.get(doors)!.comments.at(-1)!.text).toBe('Assigned to Bob Ray by EDDIE in co-bord.')
		expect((await eddie.put(`${base}/kanban/k1/issues/${doors}/assignee`, { accountId: null })).status).toBe(200)
		expect(jira.issues.get(doors)!.assignee).toBeNull()

		// comments
		expect((await eddie.post(`${base}/kanban/k1/issues/${doors}/comments`, { text: 'Blocked by the supplier' })).status).toBe(200)
		const detail = (await vera.get(`${base}/kanban/k1/issues/${doors}`)).body
		expect(detail.comments[0].text).toBe('Blocked by the supplier\n— EDDIE, from co-bord')
		expect(detail.transitions).toEqual([]) // viewers don't get where it can move
		expect((await eddie.get(`${base}/kanban/k1/issues/${doors}`)).body.transitions.length).toBe(1)

		// new issues: in the board's project, added to the sprint, moved to the column they were created in
		expect((await eddie.get(`${base}/kanban/k1/new-issue`)).body).toMatchObject({
			projectKey: 'QA',
			issueTypes: ['Bug', 'Task'],
			issueType: 'Task',
		})
		const created = (
			await eddie.post(`${base}/kanban/k1/issues`, {
				summary: 'Retry the lift sync',
				issueType: 'Bug',
				column: 'Done',
				assignee: 'acc-alice',
				boardUrl,
			})
		).body
		expect(created).toMatchObject({ summary: 'Retry the lift sync', type: 'Bug', status: 'Done' })
		expect(jira.issues.get(created.key)).toMatchObject({ sprint: 7, status: 'Done', assignee: { displayName: 'Alice Doe' } })
		expect((await read()).issues.map((i) => i.key)).toContain(created.key)

		// a scrum board without a sprint
		await fetch(`${jira.url}/_test/sprint`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ active: false }),
		})
		expect(await read()).toMatchObject({ noActiveSprint: true, issues: [] })
		expect((await eddie.post(`${base}/kanban/k1/issues`, { summary: 'X', issueType: 'Task' })).body.error).toContain('no active sprint')
		await fetch(`${jira.url}/_test/sprint`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ active: true }),
		})

		// followed up in the daily: a topic for the issue, with its status
		const topic = (await eddie.post(`${base}/topics`, { title: 'Doors sensor', jiraKey: doors.toLowerCase() })).body.id
		const t = (await vera.get(`${base}/topics`)).body.topics.find((x: { id: number }) => x.id === topic)
		expect(t.jira).toMatchObject({ key: doors, status: 'In Review', url: `${jira.url}/browse/${doors}` })
	})
})
