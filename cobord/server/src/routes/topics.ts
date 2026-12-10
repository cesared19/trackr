import type { FastifyInstance } from 'fastify'
import { atLeast, boardAccess } from '../access.js'
import { confluenceConfig, xml } from '../confluence.js'
import { type Ctx, requireUser } from '../context.js'
import type { Db } from '../db.js'
import { badRequest, forbidden, HttpError, notFound } from '../errors.js'
import { createIssue, issueStatus, issueUrl, jiraConfig } from '../jira.js'
import { asBody, intParam, isUuid, str } from '../validate.js'
import { publishPage, recordPublication } from './confluence.js'

const KINDS = ['topic', 'agreement'] as const
const STATUSES = ['open', 'in_progress', 'blocked', 'done'] as const
const PRIORITIES = ['high', 'medium', 'low'] as const
const DAY = /^\d{4}-\d{2}-\d{2}$/
const STATUS_LABEL: Record<string, string> = { open: 'Open', in_progress: 'In progress', blocked: 'Blocked', done: 'Done' }
const STATUS_COLOUR: Record<string, string> = { open: 'Blue', in_progress: 'Yellow', blocked: 'Red', done: 'Green' }

/** How often the Jira status of a board's agreements is checked again, at most. */
const JIRA_CHECK_MS = 5 * 60_000

function day(value: unknown, field: string): string {
	if (typeof value !== 'string' || !DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))
		throw badRequest(`${field} must be a date like 2026-12-01`)
	return value
}

function oneOf<T extends readonly string[]>(value: unknown, options: T, field: string): T[number] {
	if (typeof value !== 'string' || !options.includes(value)) throw badRequest(`${field} must be one of ${options.join(', ')}`)
	return value as T[number]
}

interface TopicRow {
	id: number
	board_id: string
	kind: string
	title: string
	status: string
	priority: string
	owner_id: number | null
	owner_name: string | null
	owner_color: string | null
	due_date: string | null
	parent_id: number | null
	jira_key: string | null
	jira_url: string | null
	jira_status: string | null
	jira_category: string | null
	created_by_name: string | null
	created_at: Date
	updated_at: Date
	closed_at: Date | null
}

/** A board's topics and agreements with their notes, newest first within each. */
async function loadTopics(db: Db, boardId: string) {
	const { rows } = await db.query<TopicRow>(
		`SELECT t.id, t.board_id, t.kind, t.title, t.status, t.priority, t.owner_id, o.display_name AS owner_name, o.color AS owner_color,
			to_char(t.due_date, 'YYYY-MM-DD') AS due_date, t.parent_id, t.jira_key, t.jira_url, t.jira_status, t.jira_category,
			c.display_name AS created_by_name, t.created_at, t.updated_at, t.closed_at
		FROM topics t LEFT JOIN users o ON o.id = t.owner_id LEFT JOIN users c ON c.id = t.created_by
		WHERE t.board_id = $1 ORDER BY t.id`,
		[boardId],
	)
	const { rows: notes } = await db.query(
		`SELECT n.id, n.topic_id, to_char(n.day, 'YYYY-MM-DD') AS day, n.text, n.user_id, u.display_name, n.created_at, n.edited_at
		FROM topic_notes n JOIN topics t ON t.id = n.topic_id LEFT JOIN users u ON u.id = n.user_id
		WHERE t.board_id = $1 ORDER BY n.day, n.id`,
		[boardId],
	)
	return rows.map((t) => ({
		id: t.id,
		kind: t.kind,
		title: t.title,
		status: t.status,
		priority: t.priority,
		ownerId: t.owner_id,
		ownerName: t.owner_name,
		ownerColor: t.owner_color,
		dueDate: t.due_date,
		parentId: t.parent_id,
		jira: t.jira_key ? { key: t.jira_key, url: t.jira_url, status: t.jira_status ?? '', category: t.jira_category ?? '' } : null,
		createdBy: t.created_by_name,
		createdAt: t.created_at,
		updatedAt: t.updated_at,
		closedAt: t.closed_at,
		notes: notes
			.filter((n) => n.topic_id === t.id)
			.map((n) => ({
				id: n.id,
				day: n.day,
				text: n.text,
				userId: n.user_id,
				author: n.display_name ?? 'Deleted user',
				createdAt: n.created_at,
				editedAt: n.edited_at,
			})),
	}))
}

type Topic = Awaited<ReturnType<typeof loadTopics>>[number]

/**
 * Reminds owners of the topics and agreements due today or earlier that aren't done, once per due date, in the
 * notifications. Returns how many were sent.
 */
export async function remindDueTopics(db: Db, today = new Date().toISOString().slice(0, 10)): Promise<number> {
	const { rows } = await db.query<{ id: number; board_id: string; owner_id: number; title: string; kind: string; due: string }>(
		`UPDATE topics SET reminded_for = due_date
		WHERE status <> 'done' AND owner_id IS NOT NULL AND due_date IS NOT NULL AND due_date <= $1::date
			AND (reminded_for IS NULL OR reminded_for <> due_date)
		RETURNING id, board_id, owner_id, title, kind, to_char(due_date, 'YYYY-MM-DD') AS due`,
		[today],
	)
	for (const r of rows)
		await db.query(
			`INSERT INTO notifications (user_id, kind, board_id, element_id, text) SELECT $1, 'topic', $2, $3, $4
			FROM users u WHERE u.id = $1 AND u.notify_follows`,
			[r.owner_id, r.board_id, `topic:${r.id}`, `${r.kind === 'agreement' ? 'Agreement' : 'Topic'} due ${r.due}: ${r.title.slice(0, 160)}`],
		)
	return rows.length
}

/** The minutes of a daily in Confluence's storage format. */
export function minutesBody(o: { boardName: string; boardUrl: string; day: string; by: string; topics: Topic[] }): string {
	const { day, topics } = o
	const byId = new Map(topics.map((t) => [t.id, t]))
	const lozenge = (status: string) =>
		`<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${STATUS_COLOUR[status] ?? 'Grey'}</ac:parameter><ac:parameter ac:name="title">${xml(STATUS_LABEL[status] ?? status)}</ac:parameter></ac:structured-macro>`
	const who = (t: Topic) => xml(t.ownerName ?? '—')
	const due = (t: Topic) => (t.dueDate ? `${t.dueDate}${t.status !== 'done' && t.dueDate < day ? ' (overdue)' : ''}` : '—')
	const jira = (t: Topic) => (t.jira ? `<a href="${xml(t.jira.url ?? '')}">${xml(t.jira.key)}</a>` : '')
	const discussed = topics.filter((t) => t.notes.some((n) => n.day === day))
	const agreements = topics.filter(
		(t) => t.kind === 'agreement' && (t.createdAt.toISOString().slice(0, 10) === day || t.notes.some((n) => n.day === day)),
	)
	const open = topics.filter((t) => t.status !== 'done' && !agreements.includes(t))
	const row = (cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`
	const head = (cells: string[]) => `<tr>${cells.map((c) => `<th>${c}</th>`).join('')}</tr>`
	const table = (headings: string[], rows: string[]) => `<table><tbody>${head(headings)}${rows.join('')}</tbody></table>`

	const parts = [
		`<p>Daily of <strong>${xml(day)}</strong> on the board <a href="${xml(o.boardUrl)}">${xml(o.boardName)}</a>, published from co-bord by ${xml(o.by)}.</p>`,
		'<h2>Discussed</h2>',
		discussed.length
			? discussed
					.map((t) => {
						const parent = t.parentId ? byId.get(t.parentId) : undefined
						const notes = t.notes.filter((n) => n.day === day)
						return `<h3>${xml(t.title)}</h3><p>${t.kind === 'agreement' ? 'Agreement' : 'Topic'}${parent ? ` on "${xml(parent.title)}"` : ''} · ${lozenge(t.status)} · Owner: ${who(t)} · Due: ${xml(due(t))}${t.jira ? ` · Jira: ${jira(t)}` : ''}</p><ul>${notes.map((n) => `<li>${xml(n.text)} <em>(${xml(n.author)})</em></li>`).join('')}</ul>`
					})
					.join('')
			: '<p>Nothing was noted for this day.</p>',
		'<h2>Agreements</h2>',
		agreements.length
			? table(
					['Agreement', 'Owner', 'Due', 'Status', 'Jira'],
					agreements.map((t) => row([xml(t.title), who(t), xml(due(t)), lozenge(t.status), jira(t)])),
				)
			: '<p>No agreements this day.</p>',
		'<h2>Still open</h2>',
		open.length
			? table(
					['Item', 'Kind', 'Owner', 'Due', 'Priority', 'Status'],
					open
						.sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))
						.map((t) =>
							row([xml(t.title), t.kind === 'agreement' ? 'Agreement' : 'Topic', who(t), xml(due(t)), xml(t.priority), lozenge(t.status)]),
						),
				)
			: '<p>Nothing else is open.</p>',
	]
	return parts.join('')
}

/**
 * Daily follow-up on a board: topics and agreements tracked outside Jira, with an owner, a due date, a status, a
 * priority and notes per daily; the dailies held; reminders when something is due; minutes in Confluence and a
 * Jira issue from an agreement. Members read; editors change.
 */
export function topicRoutes(app: FastifyInstance, ctx: Ctx) {
	const { db, secrets } = ctx
	const jiraChecked = new Map<string, number>()

	async function access(req: Parameters<typeof requireUser>[1], boardId: string, edit: boolean) {
		const user = await requireUser(ctx, req)
		if (!isUuid(boardId)) throw notFound('Board not found')
		const a = await boardAccess(db, user, boardId)
		if (edit && !atLeast(a.role, 'editor')) throw forbidden()
		return { user, ...a }
	}

	const changed = (boardId: string) => ctx.broadcastBoard?.(boardId, 'topics')

	async function topicRow(boardId: string, topicId: number) {
		const { rows } = await db.query(`SELECT *, to_char(due_date, 'YYYY-MM-DD') AS due_text FROM topics WHERE id = $1 AND board_id = $2`, [
			topicId,
			boardId,
		])
		if (!rows[0]) throw notFound('Topic not found')
		return rows[0]
	}

	/** An owner must be able to open the board: a member of its project, or an admin. */
	async function checkOwner(projectId: number, ownerId: unknown): Promise<number | null> {
		if (ownerId === null || ownerId === undefined || ownerId === '') return null
		const id = Number(ownerId)
		if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid owner')
		const { rows } = await db.query(
			`SELECT 1 FROM users u WHERE u.id = $1 AND (u.is_admin OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = $2 AND m.user_id = u.id))`,
			[id, projectId],
		)
		if (!rows[0]) throw badRequest('The owner must be a member of the project')
		return id
	}

	async function notifyOwner(boardId: string, topicId: number, ownerId: number | null, actorId: number, title: string, kind: string) {
		if (!ownerId || ownerId === actorId) return
		await db.query(
			`INSERT INTO notifications (user_id, kind, board_id, element_id, actor_id, text) SELECT $1, 'topic', $2, $3, $4, $5
			FROM users u WHERE u.id = $1 AND u.notify_follows`,
			[
				ownerId,
				boardId,
				`topic:${topicId}`,
				actorId,
				`Assigned you ${kind === 'agreement' ? 'an agreement' : 'a topic'}: ${title.slice(0, 160)}`,
			],
		)
	}

	/** Agreements turned into Jira issues follow the issue: done in Jira closes them. Checked now and then, in the background. */
	async function refreshJira(boardId: string, projectId: number) {
		const last = jiraChecked.get(boardId) ?? 0
		if (Date.now() - last < (ctx.config.topicJiraCheckMs ?? JIRA_CHECK_MS)) return
		jiraChecked.set(boardId, Date.now())
		const { rows } = await db.query<{ id: number; jira_key: string; status: string }>(
			`SELECT id, jira_key, status FROM topics WHERE board_id = $1 AND jira_key IS NOT NULL AND status <> 'done'`,
			[boardId],
		)
		if (!rows.length) return
		const config = await jiraConfig(db, secrets, projectId)
		if (!config) return
		let any = false
		for (const r of rows) {
			const s = await issueStatus(config, r.jira_key).catch(() => null)
			if (!s) continue
			const done = s.category === 'done'
			await db.query(
				`UPDATE topics SET jira_status = $2, jira_category = $3, status = CASE WHEN $4 THEN 'done' ELSE status END,
				closed_at = CASE WHEN $4 THEN now() ELSE closed_at END, updated_at = CASE WHEN $4 THEN now() ELSE updated_at END WHERE id = $1`,
				[r.id, s.status, s.category, done],
			)
			any = true
		}
		if (any) changed(boardId)
	}

	app.get<{ Params: { id: string } }>('/api/boards/:id/topics', async (req) => {
		const a = await access(req, req.params.id, false)
		void refreshJira(req.params.id, a.projectId).catch(() => {})
		const { rows: dailies } = await db.query(
			`SELECT to_char(day, 'YYYY-MM-DD') AS day, frame_id FROM dailies WHERE board_id = $1 ORDER BY day`,
			[req.params.id],
		)
		return { topics: await loadTopics(db, req.params.id), dailies: dailies.map((d) => ({ day: d.day, frameId: d.frame_id })) }
	})

	app.post<{ Params: { id: string } }>('/api/boards/:id/topics', async (req) => {
		const a = await access(req, req.params.id, true)
		const body = asBody(req.body)
		const kind = oneOf(body.kind ?? 'topic', KINDS, 'kind')
		const title = str(body, 'title', { min: 1, max: 500 })
		const status = oneOf(body.status ?? 'open', STATUSES, 'status')
		const priority = oneOf(body.priority ?? 'medium', PRIORITIES, 'priority')
		const ownerId = await checkOwner(a.projectId, body.ownerId)
		const dueDate = body.dueDate ? day(body.dueDate, 'dueDate') : null
		let parentId: number | null = null
		if (body.parentId !== undefined && body.parentId !== null)
			parentId = (await topicRow(req.params.id, intParam(String(body.parentId)))).id
		const { rows } = await db.query<{ id: number }>(
			`INSERT INTO topics (board_id, kind, title, status, priority, owner_id, due_date, parent_id, created_by, closed_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $4 = 'done' THEN now() END) RETURNING id`,
			[req.params.id, kind, title, status, priority, ownerId, dueDate, parentId, a.user.id],
		)
		const id = rows[0].id
		const note = str(body, 'note', { max: 5000, optional: true })
		if (note)
			await db.query('INSERT INTO topic_notes (topic_id, day, text, user_id) VALUES ($1, $2, $3, $4)', [
				id,
				day(body.day, 'day'),
				note,
				a.user.id,
			])
		// followed up in the daily, done in Jira: an issue from a Jira board on the board
		const jiraKey = str(body, 'jiraKey', { max: 40, optional: true })?.toUpperCase()
		if (jiraKey) {
			if (!/^[A-Z][A-Z0-9_]{0,30}-\d{1,9}$/.test(jiraKey)) throw badRequest('Invalid Jira issue key')
			const config = await jiraConfig(db, secrets, a.projectId)
			if (config) {
				const s = await issueStatus(config, jiraKey).catch(() => null)
				if (s)
					await db.query('UPDATE topics SET jira_key = $2, jira_url = $3, jira_status = $4, jira_category = $5 WHERE id = $1', [
						id,
						s.key,
						issueUrl(config, s.key),
						s.status,
						s.category,
					])
			}
		}
		await notifyOwner(req.params.id, id, ownerId, a.user.id, title, kind)
		changed(req.params.id)
		return { id }
	})

	/** Changes any of kind, title, status, priority, owner, due date and parent. */
	app.put<{ Params: { id: string; topicId: string } }>('/api/boards/:id/topics/:topicId', async (req) => {
		const a = await access(req, req.params.id, true)
		const t = await topicRow(req.params.id, intParam(req.params.topicId))
		const body = asBody(req.body)
		const sets: string[] = []
		const values: unknown[] = [t.id]
		const set = (column: string, value: unknown) => {
			values.push(value)
			sets.push(`${column} = $${values.length}`)
		}
		if (body.kind !== undefined) set('kind', oneOf(body.kind, KINDS, 'kind'))
		if (body.title !== undefined) set('title', str(body, 'title', { min: 1, max: 500 }))
		if (body.priority !== undefined) set('priority', oneOf(body.priority, PRIORITIES, 'priority'))
		if (body.status !== undefined) {
			const status = oneOf(body.status, STATUSES, 'status')
			set('status', status)
			if (status !== t.status) set('closed_at', status === 'done' ? new Date() : null)
		}
		let newOwner: number | null | undefined
		if (body.ownerId !== undefined) {
			newOwner = await checkOwner(a.projectId, body.ownerId)
			set('owner_id', newOwner)
		}
		if (body.dueDate !== undefined) set('due_date', body.dueDate ? day(body.dueDate, 'dueDate') : null)
		if (body.parentId !== undefined) {
			if (body.parentId === null) set('parent_id', null)
			else {
				const parent = await topicRow(req.params.id, intParam(String(body.parentId)))
				if (parent.id === t.id) throw badRequest('An item cannot be its own topic')
				set('parent_id', parent.id)
			}
		}
		if (!sets.length) return { ok: true }
		sets.push('updated_at = now()')
		await db.query(`UPDATE topics SET ${sets.join(', ')} WHERE id = $1`, values)
		if (newOwner !== undefined && newOwner !== t.owner_id)
			await notifyOwner(req.params.id, t.id, newOwner, a.user.id, String(body.title ?? t.title), String(body.kind ?? t.kind))
		changed(req.params.id)
		return { ok: true }
	})

	app.delete<{ Params: { id: string; topicId: string } }>('/api/boards/:id/topics/:topicId', async (req) => {
		await access(req, req.params.id, true)
		const t = await topicRow(req.params.id, intParam(req.params.topicId))
		await db.query('DELETE FROM topics WHERE id = $1', [t.id])
		changed(req.params.id)
		return { ok: true }
	})

	/** What was said about a topic in a daily (the day, in the browser's calendar). */
	app.post<{ Params: { id: string; topicId: string } }>('/api/boards/:id/topics/:topicId/notes', async (req) => {
		const a = await access(req, req.params.id, true)
		const t = await topicRow(req.params.id, intParam(req.params.topicId))
		const body = asBody(req.body)
		const { rows } = await db.query<{ id: number }>(
			'INSERT INTO topic_notes (topic_id, day, text, user_id) VALUES ($1, $2, $3, $4) RETURNING id',
			[t.id, day(body.day, 'day'), str(body, 'text', { min: 1, max: 5000 }), a.user.id],
		)
		await db.query('UPDATE topics SET updated_at = now() WHERE id = $1', [t.id])
		changed(req.params.id)
		return { id: rows[0].id }
	})

	async function noteRow(boardId: string, noteId: number) {
		const { rows } = await db.query(
			'SELECT n.* FROM topic_notes n JOIN topics t ON t.id = n.topic_id WHERE n.id = $1 AND t.board_id = $2',
			[noteId, boardId],
		)
		if (!rows[0]) throw notFound('Note not found')
		return rows[0]
	}

	/** Authors edit their notes. */
	app.put<{ Params: { id: string; noteId: string } }>('/api/boards/:id/topic-notes/:noteId', async (req) => {
		const a = await access(req, req.params.id, true)
		const n = await noteRow(req.params.id, intParam(req.params.noteId))
		if (n.user_id !== a.user.id) throw forbidden('Only the author can edit a note')
		await db.query('UPDATE topic_notes SET text = $2, edited_at = now() WHERE id = $1', [
			n.id,
			str(asBody(req.body), 'text', { min: 1, max: 5000 }),
		])
		changed(req.params.id)
		return { ok: true }
	})

	app.delete<{ Params: { id: string; noteId: string } }>('/api/boards/:id/topic-notes/:noteId', async (req) => {
		await access(req, req.params.id, true)
		const n = await noteRow(req.params.id, intParam(req.params.noteId))
		await db.query('DELETE FROM topic_notes WHERE id = $1', [n.id])
		changed(req.params.id)
		return { ok: true }
	})

	/** Records a daily held on the board, with its frame; holding it again only moves the frame. */
	app.post<{ Params: { id: string } }>('/api/boards/:id/dailies', async (req) => {
		const a = await access(req, req.params.id, true)
		const body = asBody(req.body)
		const d = day(body.day, 'day')
		const frameId = str(body, 'frameId', { max: 64, optional: true }) ?? null
		await db.query(
			`INSERT INTO dailies (board_id, day, frame_id, created_by) VALUES ($1, $2, $3, $4)
			ON CONFLICT (board_id, day) DO UPDATE SET frame_id = COALESCE(EXCLUDED.frame_id, dailies.frame_id)`,
			[req.params.id, d, frameId, a.user.id],
		)
		changed(req.params.id)
		return { ok: true }
	})

	/** Turns an agreement into a Jira issue; it closes when the issue is done. */
	app.post<{ Params: { id: string; topicId: string } }>('/api/boards/:id/topics/:topicId/jira', async (req) => {
		const a = await access(req, req.params.id, true)
		const t = await topicRow(req.params.id, intParam(req.params.topicId))
		if (t.jira_key) throw new HttpError(409, `It already has the Jira issue ${t.jira_key}`)
		const config = await jiraConfig(db, secrets, a.projectId)
		if (!config) throw new HttpError(409, 'This project is not connected to Jira')
		const body = asBody(req.body ?? {})
		const boardUrl = str(body, 'boardUrl', { max: 500, optional: true })
		const { rows: notes } = await db.query<{ day: string; text: string }>(
			`SELECT to_char(day, 'YYYY-MM-DD') AS day, text FROM topic_notes WHERE topic_id = $1 ORDER BY day, id`,
			[t.id],
		)
		const description = [
			`${t.kind === 'agreement' ? 'Agreement' : 'Topic'} from a daily in co-bord.`,
			t.due_text ? `Due: ${t.due_text}` : '',
			...notes.map((n) => `${n.day}: ${n.text}`),
		]
			.filter(Boolean)
			.join('\n')
		const issue = await createIssue(config, {
			summary: t.title,
			description,
			...(boardUrl && /^https?:\/\//.test(boardUrl) ? { link: { text: 'Open the board in co-bord', href: boardUrl } } : {}),
		})
		await db.query(
			'UPDATE topics SET jira_key = $2, jira_url = $3, jira_status = $4, jira_category = $5, updated_at = now() WHERE id = $1',
			[t.id, issue.key, issue.url, issue.status, issue.category],
		)
		changed(req.params.id)
		return { key: issue.key, url: issue.url }
	})

	/** Publishes a daily's minutes to Confluence: what was discussed, the agreements and what is still open. */
	app.post<{ Params: { id: string; day: string } }>('/api/boards/:id/dailies/:day/confluence', async (req) => {
		const a = await access(req, req.params.id, true)
		const d = day(req.params.day, 'day')
		const config = await confluenceConfig(db, secrets, a.projectId)
		if (!config) throw new HttpError(409, 'This project is not connected to Confluence')
		const body = asBody(req.body ?? {})
		const boardUrl = str(body, 'boardUrl', { min: 1, max: 500 })
		if (!/^https?:\/\//.test(boardUrl)) throw badRequest('boardUrl must be a web address')
		const { rows } = await db.query<{ name: string }>('SELECT name FROM boards WHERE id = $1', [req.params.id])
		const title = str(body, 'title', { max: 255, optional: true }) || `${rows[0].name}: daily ${d}`
		const value = minutesBody({
			boardName: rows[0].name,
			boardUrl,
			day: d,
			by: a.user.displayName,
			topics: await loadTopics(db, req.params.id),
		})
		const key = `daily:${d}`
		const page = await publishPage(db, config, { boardId: req.params.id, key, title, value, update: true })
		await recordPublication(db, { boardId: req.params.id, key, page, title, userId: a.user.id, site: config.url })
		return { url: page.url, updated: page.updated }
	})
}
