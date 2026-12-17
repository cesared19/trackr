import type { FastifyInstance, FastifyRequest } from 'fastify'
import { atLeast, boardAccess } from '../access.js'
import { type Ctx, requireUser } from '../context.js'
import { badRequest, forbidden, HttpError, notFound } from '../errors.js'
import {
	addComment,
	agileBoards,
	assign,
	assignableUsers,
	boardHasIssue,
	createBoardIssue,
	issueDetail,
	jiraConfig,
	jiraProject,
	kanban,
	type KanbanData,
	transition,
	transitions,
} from '../jira.js'
import { actingUserId } from '../acting.js'
import { asBody, isUuid, str } from '../validate.js'

/** How long a Kanban read from Jira is reused for everyone looking at it. */
const CACHE_MS = 15_000
const KEY = /^[A-Z][A-Z0-9_]{0,30}-\d{1,9}$/

/**
 * A Jira board shown on a co-bord board as a Kanban block (a media element of kind `kanban`, with the Jira board's
 * id in `src` and an optional `jql`). People read it through co-bord with the project's Jira connection, so only
 * what an editor put on the board can be read; editors move issues between columns (Jira transitions), assign them,
 * comment and create issues. Jira records the shared account, so each change also leaves a comment saying who
 * made it in co-bord. When something changes, the board's clients are told to read it again.
 */
export function kanbanRoutes(app: FastifyInstance, ctx: Ctx) {
	const { db, secrets } = ctx
	const cache = new Map<string, { at: number; data: KanbanData }>()

	async function access(req: FastifyRequest, boardId: string, edit: boolean) {
		const user = await requireUser(ctx, req)
		if (!isUuid(boardId)) throw notFound('Board not found')
		const a = await boardAccess(db, user, boardId)
		if (edit && !atLeast(a.role, 'editor')) throw forbidden()
		const config = await jiraConfig(db, secrets, a.projectId)
		if (!config) throw new HttpError(409, 'This project is not connected to Jira. An admin connects it in the project settings.')
		return { user, ...a, config }
	}

	/** The block on the board: which Jira board and filter it shows. */
	async function block(boardId: string, elementId: string) {
		if (!/^[\w-]{1,64}$/.test(elementId)) throw notFound('Jira board not found')
		const doc = await ctx.boardSnapshot?.(boardId)
		const el = doc?.getMap('elements').get(elementId) as { type?: string; kind?: string; src?: string; jql?: string } | undefined
		if (el?.type !== 'media' || el.kind !== 'kanban' || !/^\d{1,12}$/.test(el.src ?? '')) throw notFound('Jira board not found')
		return { jiraBoard: Number(el.src), jql: typeof el.jql === 'string' ? el.jql.slice(0, 1000) : '' }
	}

	// per person: inside Trackr each one reads the board as themselves (acting.ts)
	const cacheKey = (projectId: number, jiraBoard: number, jql: string) => `${projectId}:${jiraBoard}:${jql}:${actingUserId() ?? ''}`

	async function read(
		projectId: number,
		config: Awaited<ReturnType<typeof access>>['config'],
		jiraBoard: number,
		jql: string,
		fresh = false,
	) {
		const k = cacheKey(projectId, jiraBoard, jql)
		const hit = cache.get(k)
		if (hit && !fresh && Date.now() - hit.at < CACHE_MS) return hit.data
		const data = await kanban(config, jiraBoard, jql)
		cache.set(k, { at: Date.now(), data })
		if (cache.size > 500) cache.delete(cache.keys().next().value!)
		return data
	}

	/** After a change: everyone reads the Jira board again. */
	function changed(boardId: string, projectId: number, jiraBoard: number) {
		for (const k of cache.keys()) if (k.startsWith(`${projectId}:${jiraBoard}:`)) cache.delete(k)
		ctx.broadcastBoard?.(boardId, 'kanban')
	}

	/** An issue the block shows: changes are only allowed on those. */
	async function issueOf(req: FastifyRequest<{ Params: { id: string; elementId: string; key: string } }>, edit: boolean) {
		const a = await access(req, req.params.id, edit)
		const b = await block(req.params.id, req.params.elementId)
		const key = req.params.key.toUpperCase()
		if (!KEY.test(key) || !(await boardHasIssue(a.config, b.jiraBoard, key, b.jql))) throw notFound('This issue is not on the Jira board')
		return { ...a, ...b, key }
	}

	/** Where the comments in Jira link back to: the block on the board. */
	function link(body: Record<string, unknown>, elementId: string) {
		const boardUrl = str(body, 'boardUrl', { max: 500, optional: true })
		return boardUrl && /^https?:\/\//.test(boardUrl)
			? { text: 'Open in co-bord', href: `${boardUrl}?el=${encodeURIComponent(elementId)}` }
			: undefined
	}

	/** The Jira boards to choose from when adding the block. */
	app.get<{ Params: { id: string }; Querystring: { q?: string } }>('/api/boards/:id/jira/boards', async (req) => {
		const a = await access(req, req.params.id, true)
		return { boards: await agileBoards(a.config, String(req.query.q ?? '').slice(0, 100)) }
	})

	app.get<{ Params: { id: string; elementId: string }; Querystring: { fresh?: string } }>(
		'/api/boards/:id/kanban/:elementId',
		async (req) => {
			const a = await access(req, req.params.id, false)
			const b = await block(req.params.id, req.params.elementId)
			return read(a.projectId, a.config, b.jiraBoard, b.jql, req.query.fresh === '1')
		},
	)

	/** An issue with its description and latest comments; for editors, also where it can move. */
	app.get<{ Params: { id: string; elementId: string; key: string } }>('/api/boards/:id/kanban/:elementId/issues/:key', async (req) => {
		const a = await issueOf(req, false)
		const [detail, moves] = await Promise.all([
			issueDetail(a.config, a.key),
			atLeast(a.role, 'editor') ? transitions(a.config, a.key) : Promise.resolve([]),
		])
		return { ...detail, transitions: moves }
	})

	/**
	 * Moves an issue to a column, with the transition that leads to one of the column's statuses. When several do,
	 * the answer lists them to choose from (`choose`), and the call is repeated with `transitionId`. Without a
	 * column, `transitionId` is any transition Jira offers for the issue.
	 */
	app.post<{ Params: { id: string; elementId: string; key: string } }>(
		'/api/boards/:id/kanban/:elementId/issues/:key/move',
		async (req) => {
			const a = await issueOf(req, true)
			const body = asBody(req.body)
			const columnName = str(body, 'column', { max: 200, optional: true })
			const transitionId = str(body, 'transitionId', { max: 50, optional: true })
			let options = await transitions(a.config, a.key)
			let target = 'there'
			if (columnName) {
				const data = await read(a.projectId, a.config, a.jiraBoard, a.jql)
				const column = data.columns.find((c) => c.name === columnName)
				if (!column) throw badRequest(`The Jira board has no column ${columnName}`)
				const statusIds = new Set(column.statuses.map((s) => s.id))
				options = options.filter((t) => statusIds.has(t.to.id))
				target = column.name
			} else if (!transitionId) throw badRequest('Say the column or the transition')
			const chosen = transitionId ? options.find((t) => t.id === transitionId) : options.length === 1 ? options[0] : undefined
			if (!options.length) throw new HttpError(409, `Jira has no transition that takes ${a.key} to ${target} from where it is now.`)
			if (!chosen) {
				if (transitionId)
					throw badRequest(columnName ? 'That transition does not lead to this column' : 'Jira has no such transition for this issue now')
				return { moved: false, choose: options }
			}
			await transition(a.config, a.key, chosen.id)
			await addComment(a.config, a.key, `Moved to ${chosen.to.name} by ${a.user.displayName} in co-bord.`, link(body, req.params.elementId))
			changed(req.params.id, a.projectId, a.jiraBoard)
			return { moved: true, status: chosen.to }
		},
	)

	/** People the issue can be assigned to (or new issues, without a key). */
	app.get<{ Params: { id: string; elementId: string }; Querystring: { q?: string; key?: string } }>(
		'/api/boards/:id/kanban/:elementId/assignable',
		async (req) => {
			const a = await access(req, req.params.id, true)
			const b = await block(req.params.id, req.params.elementId)
			const q = String(req.query.q ?? '').slice(0, 100)
			const key = String(req.query.key ?? '').toUpperCase()
			if (key) {
				if (!KEY.test(key)) throw badRequest('Invalid issue key')
				return { users: await assignableUsers(a.config, { issueKey: key, query: q }) }
			}
			const data = await read(a.projectId, a.config, b.jiraBoard, b.jql)
			if (!data.board.projectKey) return { users: [] }
			return { users: await assignableUsers(a.config, { projectKey: data.board.projectKey, query: q }) }
		},
	)

	app.put<{ Params: { id: string; elementId: string; key: string } }>(
		'/api/boards/:id/kanban/:elementId/issues/:key/assignee',
		async (req) => {
			const a = await issueOf(req, true)
			const body = asBody(req.body)
			const accountId = body.accountId === null ? null : str(body, 'accountId', { min: 1, max: 128 })
			const name = str(body, 'name', { max: 200, optional: true })
			await assign(a.config, a.key, accountId)
			await addComment(
				a.config,
				a.key,
				accountId
					? `Assigned to ${name || 'someone else'} by ${a.user.displayName} in co-bord.`
					: `Unassigned by ${a.user.displayName} in co-bord.`,
				link(body, req.params.elementId),
			)
			changed(req.params.id, a.projectId, a.jiraBoard)
			return { ok: true }
		},
	)

	app.post<{ Params: { id: string; elementId: string; key: string } }>(
		'/api/boards/:id/kanban/:elementId/issues/:key/comments',
		async (req) => {
			const a = await issueOf(req, true)
			const body = asBody(req.body)
			const text = str(body, 'text', { min: 1, max: 10_000 })
			await addComment(a.config, a.key, `${text}\n— ${a.user.displayName}, from co-bord`, link(body, req.params.elementId))
			changed(req.params.id, a.projectId, a.jiraBoard)
			return { ok: true }
		},
	)

	/** The issue types new issues can have, in the Jira board's project. */
	app.get<{ Params: { id: string; elementId: string } }>('/api/boards/:id/kanban/:elementId/new-issue', async (req) => {
		const a = await access(req, req.params.id, true)
		const b = await block(req.params.id, req.params.elementId)
		const data = await read(a.projectId, a.config, b.jiraBoard, b.jql)
		if (!data.board.projectKey) throw new HttpError(409, "This Jira board doesn't belong to a project, so issues can't be created from it")
		const project = await jiraProject(a.config, data.board.projectKey)
		const preferred = project.issueTypes.find((t) => t.toLowerCase() === a.config.issueType?.toLowerCase())
		return {
			projectKey: project.key,
			projectName: project.name,
			issueTypes: project.issueTypes,
			issueType: preferred ?? project.issueTypes[0] ?? null,
		}
	})

	/**
	 * Creates an issue in the Jira board's project (in the active sprint, for scrum boards) and, when it was created
	 * from another column than where it starts, moves it there if a single transition does.
	 */
	app.post<{ Params: { id: string; elementId: string } }>('/api/boards/:id/kanban/:elementId/issues', async (req) => {
		const a = await access(req, req.params.id, true)
		const b = await block(req.params.id, req.params.elementId)
		const body = asBody(req.body)
		const summary = str(body, 'summary', { min: 1, max: 250 })
		const issueType = str(body, 'issueType', { min: 1, max: 100 })
		const assignee = str(body, 'assignee', { max: 128, optional: true }) || null
		const description = str(body, 'description', { max: 10_000, optional: true }) ?? ''
		const data = await read(a.projectId, a.config, b.jiraBoard, b.jql)
		if (!data.board.projectKey) throw new HttpError(409, "This Jira board doesn't belong to a project, so issues can't be created from it")
		if (data.board.type === 'scrum' && !data.sprint) throw new HttpError(409, 'The Jira board has no active sprint to add the issue to')
		const issue = await createBoardIssue(a.config, {
			projectKey: data.board.projectKey,
			issueType,
			summary,
			description: [description, `Created by ${a.user.displayName} in co-bord.`].filter(Boolean).join('\n'),
			assignee,
			sprintId: data.sprint?.id ?? null,
			link: link(body, req.params.elementId),
		})
		let moved: string | null = null
		const columnName = str(body, 'column', { max: 200, optional: true })
		const column = data.columns.find((c) => c.name === columnName)
		if (column && !column.statuses.some((s) => s.id === issue.statusId)) {
			const ids = new Set(column.statuses.map((s) => s.id))
			const options = (await transitions(a.config, issue.key).catch(() => [])).filter((t) => ids.has(t.to.id))
			if (options.length === 1) {
				await transition(a.config, issue.key, options[0].id).catch(() => {})
				moved = options[0].to.name
			}
		}
		changed(req.params.id, a.projectId, b.jiraBoard)
		return { ...issue, ...(moved ? { status: moved } : {}) }
	})
}
