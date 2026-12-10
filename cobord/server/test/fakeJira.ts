import Fastify from 'fastify'

export interface FakeIssue {
	key: string
	summary: string
	issueType: string
	description: unknown
	status: string
	category: string
	statusId?: string
	assignee?: { accountId: string; displayName: string } | null
	priority?: string
	sprint?: number | null
	comments: { id: string; text: string; created: string }[]
	transitions?: string[]
}

/** The text of an ADF document, enough for tests. */
const plain = (node: unknown): string => {
	if (!node || typeof node !== 'object') return ''
	const n = node as { type?: string; text?: string; content?: unknown[] }
	if (n.type === 'text') return n.text ?? ''
	return (n.content ?? []).map(plain).join(n.type === 'doc' ? '\n' : '')
}

/**
 * A stand-in for the parts of Jira Cloud's REST API co-bord uses. The account is bot@example.com with the token
 * atl_good; the project QA has the issue types Bug and Task. POST /_test/issues/:key { status, category } changes
 * an issue's status, as if someone closed it in Jira.
 *
 * Boards (Agile API): 1 "QA sprint board" (scrum, active sprint 7) and 2 "QA flow" (kanban), both with the columns
 * To Do, In Progress (statuses In Progress and In Review) and Done. Any status can go to any other. Assignable
 * people: Alice Doe (acc-alice) and Bob Ray (acc-bob). JQL: only `key = "X"` and `issuetype = Name` filter.
 */
export async function startFakeJira(port = 0) {
	const app = Fastify()
	const issues = new Map<string, FakeIssue>()
	let next = 1
	const auth = `Basic ${Buffer.from('bot@example.com:atl_good').toString('base64')}`
	const project = {
		id: '10000',
		key: 'QA',
		name: 'Quality',
		issueTypes: [
			{ id: '1', name: 'Bug', subtask: false },
			{ id: '2', name: 'Task', subtask: false },
			{ id: '3', name: 'Sub-task', subtask: true },
		],
	}

	app.addHook('onRequest', async (req, reply) => {
		if (req.url.startsWith('/_test/')) return
		if (req.headers.authorization !== auth) return reply.status(401).send({ errorMessages: ['Unauthorized'] })
	})
	app.get('/rest/api/3/project/search', async () => ({ values: [project], total: 1, isLast: true }))
	app.get<{ Params: { key: string } }>('/rest/api/3/project/:key', async (req, reply) =>
		req.params.key.toUpperCase() === project.key ? project : reply.status(404).send({ errorMessages: ['No project'] }),
	)
	app.post('/rest/api/3/issue', async (req, reply) => {
		const fields = (req.body as { fields: Record<string, { key?: string; name?: string } & unknown> }).fields
		if ((fields.project as { key?: string }).key !== project.key)
			return reply.status(400).send({ errors: { project: 'valid project is required' } })
		const type = (fields.issuetype as { name?: string }).name
		if (!project.issueTypes.some((t) => t.name === type))
			return reply.status(400).send({ errors: { issuetype: 'valid issue type is required' } })
		const key = `QA-${next++}`
		const assignee = (fields.assignee as { accountId?: string } | undefined)?.accountId
		issues.set(key, {
			key,
			summary: fields.summary as unknown as string,
			issueType: type!,
			description: fields.description,
			status: 'To Do',
			category: 'new',
			statusId: '1',
			assignee: people.find((p) => p.accountId === assignee) ?? null,
			priority: 'Medium',
			sprint: null,
			comments: [],
		})
		return reply.status(201).send({ id: String(10000 + next), key, self: `http://jira/rest/api/3/issue/${key}` })
	})
	const raw = (issue: FakeIssue) => ({
		key: issue.key,
		fields: {
			summary: issue.summary,
			status: { id: issue.statusId ?? statusByName(issue.status)?.id ?? '1', name: issue.status, statusCategory: { key: issue.category } },
			assignee: issue.assignee ?? null,
			priority: { name: issue.priority ?? 'Medium' },
			issuetype: { name: issue.issueType },
			description: issue.description ?? null,
			reporter: { displayName: 'co-bord bot' },
			created: '2026-12-01T09:00:00.000+0000',
			updated: '2026-12-01T09:00:00.000+0000',
		},
	})
	const missing = { errorMessages: ['Issue does not exist or you do not have permission to see it.'] }
	app.get<{ Params: { key: string } }>('/rest/api/3/issue/:key', async (req, reply) => {
		const issue = issues.get(req.params.key)
		if (!issue) return reply.status(404).send(missing)
		return raw(issue)
	})
	app.post<{ Params: { key: string } }>('/_test/issues/:key', async (req, reply) => {
		const issue = issues.get(req.params.key)
		if (!issue) return reply.status(404).send({})
		Object.assign(issue, req.body)
		const body = req.body as { status?: string; statusId?: string }
		if (body.status && !body.statusId) issue.statusId = statusByName(body.status)?.id ?? issue.statusId
		return issue
	})

	// ---------- statuses, boards and sprints ----------
	const statuses = [
		{ id: '1', name: 'To Do', statusCategory: { key: 'new' } },
		{ id: '2', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
		{ id: '3', name: 'In Review', statusCategory: { key: 'indeterminate' } },
		{ id: '4', name: 'Done', statusCategory: { key: 'done' } },
	]
	const transitionNames: Record<string, string> = { '1': 'Back to do', '2': 'Start progress', '3': 'Send to review', '4': 'Done' }
	function statusByName(name: string) {
		return statuses.find((s) => s.name === name)
	}
	const boards = [
		{ id: 1, name: 'QA sprint board', type: 'scrum', location: { projectKey: 'QA' } },
		{ id: 2, name: 'QA flow', type: 'kanban', location: { projectKey: 'QA' } },
	]
	const columns = [
		{ name: 'To Do', statuses: [{ id: '1' }] },
		{ name: 'In Progress', statuses: [{ id: '2' }, { id: '3' }] },
		{ name: 'Done', statuses: [{ id: '4' }] },
	]
	const sprint = { id: 7, name: 'Sprint 7', state: 'active', endDate: '2026-12-12T17:00:00.000Z', goal: 'Lift module ready' }
	const people = [
		{ accountId: 'acc-alice', displayName: 'Alice Doe', accountType: 'atlassian', active: true },
		{ accountId: 'acc-bob', displayName: 'Bob Ray', accountType: 'atlassian', active: true },
	]
	/** Calls that changed something, for tests: transitions, assignments, comments. */
	const calls: { method: string; path: string; body: unknown }[] = []
	app.addHook('onResponse', async (req) => {
		if (req.method !== 'GET' && !req.url.startsWith('/_test/')) calls.push({ method: req.method, path: req.url, body: req.body })
	})

	const filter = (list: FakeIssue[], jql = '') => {
		const key = /key = "([^"]+)"/.exec(jql)?.[1]
		const type = /issuetype = (\w+)/i.exec(jql)?.[1]
		return list.filter((i) => (!key || i.key === key) && (!type || i.issueType.toLowerCase() === type.toLowerCase()))
	}
	const page = (list: FakeIssue[], q: { startAt?: string; maxResults?: string }) => {
		const start = Number(q.startAt ?? 0)
		const max = Math.min(50, Number(q.maxResults ?? 50))
		return { startAt: start, maxResults: max, total: list.length, issues: list.slice(start, start + max).map(raw) }
	}
	app.get('/rest/api/3/status', async () => statuses)
	app.get<{ Querystring: { name?: string } }>('/rest/agile/1.0/board', async (req) => ({
		values: boards.filter((b) => !req.query.name || b.name.toLowerCase().includes(req.query.name.toLowerCase())),
		isLast: true,
	}))
	const board = (id: string) => boards.find((b) => String(b.id) === id)
	app.get<{ Params: { id: string } }>('/rest/agile/1.0/board/:id', async (req, reply) => board(req.params.id) ?? reply.status(404).send({}))
	app.get<{ Params: { id: string } }>('/rest/agile/1.0/board/:id/configuration', async (req, reply) =>
		board(req.params.id) ? { id: Number(req.params.id), columnConfig: { columns } } : reply.status(404).send({}),
	)
	app.get<{ Params: { id: string } }>('/rest/agile/1.0/board/:id/sprint', async (req, reply) => {
		const b = board(req.params.id)
		if (!b) return reply.status(404).send({})
		if (b.type !== 'scrum') return reply.status(400).send({ errorMessages: ['The board does not support sprints'] })
		return { values: sprintActive ? [sprint] : [], isLast: true }
	})
	let sprintActive = true
	app.get<{ Params: { id: string }; Querystring: Record<string, string> }>('/rest/agile/1.0/board/:id/issue', async (req, reply) => {
		const b = board(req.params.id)
		if (!b) return reply.status(404).send({})
		const all = [...issues.values()].filter((i) => b.type !== 'scrum' || i.sprint === sprint.id)
		return page(filter(all, req.query.jql), req.query)
	})
	app.get<{ Params: { id: string; sprintId: string }; Querystring: Record<string, string> }>(
		'/rest/agile/1.0/board/:id/sprint/:sprintId/issue',
		async (req) =>
			page(
				filter(
					[...issues.values()].filter((i) => i.sprint === Number(req.params.sprintId)),
					req.query.jql,
				),
				req.query,
			),
	)
	app.post<{ Params: { sprintId: string } }>('/rest/agile/1.0/sprint/:sprintId/issue', async (req, reply) => {
		for (const key of (req.body as { issues: string[] }).issues) {
			const issue = issues.get(key)
			if (issue) issue.sprint = Number(req.params.sprintId)
		}
		return reply.status(204).send()
	})

	// ---------- changing issues ----------
	app.get<{ Params: { key: string } }>('/rest/api/3/issue/:key/transitions', async (req, reply) => {
		const issue = issues.get(req.params.key)
		if (!issue) return reply.status(404).send(missing)
		const current = issue.statusId ?? statusByName(issue.status)?.id
		return {
			transitions: statuses
				.filter((s) => s.id !== current && (!issue.transitions || issue.transitions.includes(s.id)))
				.map((s) => ({ id: `t${s.id}`, name: transitionNames[s.id], to: s })),
		}
	})
	app.post<{ Params: { key: string } }>('/rest/api/3/issue/:key/transitions', async (req, reply) => {
		const issue = issues.get(req.params.key)
		if (!issue) return reply.status(404).send(missing)
		const to = statuses.find((s) => `t${s.id}` === (req.body as { transition: { id: string } }).transition.id)
		if (!to) return reply.status(400).send({ errorMessages: ['Transition id is not valid'] })
		Object.assign(issue, { statusId: to.id, status: to.name, category: to.statusCategory.key })
		return reply.status(204).send()
	})
	app.get<{ Querystring: { issueKey?: string; project?: string; query?: string } }>('/rest/api/3/user/assignable/search', async (req) =>
		people.filter((p) => !req.query.query || p.displayName.toLowerCase().includes(req.query.query.toLowerCase())),
	)
	app.put<{ Params: { key: string } }>('/rest/api/3/issue/:key/assignee', async (req, reply) => {
		const issue = issues.get(req.params.key)
		if (!issue) return reply.status(404).send(missing)
		const id = (req.body as { accountId: string | null }).accountId
		const person = people.find((p) => p.accountId === id)
		if (id && !person) return reply.status(400).send({ errorMessages: ['User cannot be assigned issues.'] })
		issue.assignee = person ? { accountId: person.accountId, displayName: person.displayName } : null
		return reply.status(204).send()
	})
	app.get<{ Params: { key: string } }>('/rest/api/3/issue/:key/comment', async (req, reply) => {
		const issue = issues.get(req.params.key)
		if (!issue) return reply.status(404).send(missing)
		const list = [...issue.comments].reverse()
		return {
			total: list.length,
			comments: list.map((c) => ({
				id: c.id,
				author: { displayName: 'co-bord bot' },
				body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: c.text }] }] },
				created: c.created,
			})),
		}
	})
	let commentId = 1
	app.post<{ Params: { key: string } }>('/rest/api/3/issue/:key/comment', async (req, reply) => {
		const issue = issues.get(req.params.key)
		if (!issue) return reply.status(404).send(missing)
		const c = { id: String(commentId++), text: plain((req.body as { body: unknown }).body), created: new Date().toISOString() }
		issue.comments.push(c)
		return reply.status(201).send(c)
	})
	/** Adds an issue as if someone created it in Jira: { summary, status?, sprint?, issueType?, assignee? }. */
	app.post('/_test/new-issue', async (req) => {
		const b = req.body as { summary: string; status?: string; sprint?: number | null; issueType?: string; assignee?: string }
		const key = `QA-${next++}`
		const st = statusByName(b.status ?? 'To Do') ?? statuses[0]
		const person = people.find((p) => p.accountId === b.assignee)
		issues.set(key, {
			key,
			summary: b.summary,
			issueType: b.issueType ?? 'Task',
			description: null,
			status: st.name,
			category: st.statusCategory.key,
			statusId: st.id,
			assignee: person ? { accountId: person.accountId, displayName: person.displayName } : null,
			priority: 'High',
			sprint: b.sprint === undefined ? sprint.id : b.sprint,
			comments: [],
		})
		return { key }
	})
	app.post('/_test/sprint', async (req) => {
		sprintActive = (req.body as { active: boolean }).active
		return { active: sprintActive }
	})
	app.get('/_test/issues', async () => [...issues.values()])

	const url = await app.listen({ port, host: '127.0.0.1' })
	return { app, url, issues, calls }
}

if (process.argv[1]?.endsWith('fakeJira.ts') && process.argv[2]) {
	const { url } = await startFakeJira(Number(process.argv[2]))
	console.log(`Fake Jira at ${url}`)
}
