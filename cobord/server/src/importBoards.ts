import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import * as Y from 'yjs'
import type { Ctx } from './context.js'
import { makeTicket, trackrUser, type TrackrTicket, usernameFor } from './routes/trackr.js'
import { previewId } from './storage.js'

/** A Trackr person: who imports, and everyone who may have been a member on the other server. */
export type Person = Pick<TrackrTicket, 'sub' | 'email' | 'name' | 'admin'>

export interface ImportSource {
	/** The other co-bord's address, e.g. https://boards.example.com or http://cobord:8080. */
	url: string
	/** An account there: an admin sees every project, anyone else their own. */
	username?: string
	password?: string
	/** Instead of an account: the Trackr sign-in secret it shares (co-bord that ran beside Trackr). */
	ticketSecret?: string
}

export interface ImportProgress {
	step: string
	projects: number
	boards: number
	files: number
	comments: number
	/** Boards copied before (by an earlier import), left as they are. */
	skipped: number
	warnings: string[]
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** Uploaded files a board uses: `assetId`s and /api/assets/ addresses anywhere in its elements. */
export function assetIdsIn(doc: Y.Doc): string[] {
	const json = JSON.stringify(doc.getMap('elements').toJSON())
	const ids = new Set<string>()
	for (const m of json.matchAll(new RegExp(`"assetId":"(${UUID})"|/api/assets/(${UUID})`, 'gi'))) ids.add((m[1] ?? m[2]).toLowerCase())
	return [...ids]
}

class SourceError extends Error {}

/** Talks to the other co-bord with a session of its own, like a browser. */
class Source {
	private cookie = ''
	constructor(
		readonly base: string,
		private readonly fetchImpl: typeof fetch,
	) {}

	private async call(path: string, init: RequestInit = {}) {
		let res: Response
		try {
			res = await this.fetchImpl(this.base + path, {
				...init,
				redirect: 'manual',
				headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), cookie: this.cookie, ...(init.headers ?? {}) },
				signal: AbortSignal.timeout(120_000),
			})
		} catch (e) {
			const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).name
			throw new SourceError(`Can't reach ${this.base} (${cause}).`)
		}
		const cookies = res.headers.getSetCookie?.() ?? []
		if (cookies.length) this.cookie = cookies.map((c) => c.split(';')[0]).join('; ')
		return res
	}

	async json<T>(path: string, init: RequestInit = {}): Promise<T> {
		const res = await this.call(path, init)
		const text = await res.text()
		let body: unknown = null
		try {
			body = text ? JSON.parse(text) : null
		} catch {
			throw new SourceError(`${this.base} answered, but it isn't co-bord (${res.status}).`)
		}
		if (!res.ok) throw new SourceError((body as { error?: string })?.error ?? `co-bord answered ${res.status}.`)
		return body as T
	}

	/** A file or a document: null when it isn't there. */
	async raw(path: string) {
		const res = await this.call(path)
		if (res.status === 404) return null
		if (!res.ok || !res.body) throw new SourceError(`Couldn't read ${path} (${res.status}).`)
		return res
	}

	async signIn(source: ImportSource, actor: Person) {
		if (source.ticketSecret) {
			const ticket = makeTicket(source.ticketSecret, { ...actor, admin: true })
			const res = await this.call(`/api/auth/trackr?ticket=${encodeURIComponent(ticket)}&next=/`)
			if (res.status >= 400) throw new SourceError("The other co-bord didn't accept Trackr's sign-in.")
		} else {
			await this.json('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: source.username, password: source.password }) })
		}
		return (await this.json<{ user: { username: string; isAdmin: boolean } | null }>('/api/auth/me')).user
	}
}

/**
 * Copies another co-bord server's projects into this one: every board with all its content, the files the boards
 * use, comments, and project members who are Trackr people (matched by username or name). The importer owns every
 * project copied. Copying again later adds what's new; boards copied before are left alone.
 */
export async function importBoards(
	ctx: Ctx,
	source: ImportSource,
	opts: { actor: Person; people: Person[]; onProgress?: (p: ImportProgress) => void; fetchImpl?: typeof fetch },
): Promise<ImportProgress> {
	const { db, storage } = ctx
	const base = source.url.trim().replace(/\/+$/, '')
	if (!/^https?:\/\/[^\s/?#]+$/i.test(base)) throw new SourceError('Use the address you open co-bord at, like https://boards.example.com.')
	const progress: ImportProgress = { step: 'Signing in', projects: 0, boards: 0, files: 0, comments: 0, skipped: 0, warnings: [] }
	const report = (step?: string) => {
		if (step) progress.step = step
		opts.onProgress?.({ ...progress, warnings: [...progress.warnings] })
	}
	report()
	const src = new Source(base, opts.fetchImpl ?? fetch)
	const me = await src.signIn(source, opts.actor)
	if (!me) throw new SourceError("Couldn't sign in to the other co-bord.")
	if (!me.isAdmin) progress.warnings.push(`${me.username} isn't an admin there, so only their own projects are copied.`)

	const actorId = await trackrUser(db, opts.actor)
	// people on the other server are matched to Trackr people by username (made from the email) or by name
	const byKey = new Map<string, Person>()
	for (const p of opts.people) {
		byKey.set(`u:${usernameFor(p.email, p.sub).toLowerCase()}`, p)
		byKey.set(`t:${p.sub}`, p)
		byKey.set(`n:${p.name.trim().toLowerCase()}`, p)
	}
	const users = new Map<string, number | null>()
	const unmatched = new Set<string>()
	const userFor = async (username: string | null, displayName: string): Promise<number | null> => {
		const key = `${username}|${displayName}`
		if (users.has(key)) return users.get(key) ?? null
		const suffix = username && /-t(\d+)$/.exec(username)
		const person =
			(username && byKey.get(`u:${username.toLowerCase()}`)) ||
			(suffix && byKey.get(`t:${suffix[1]}`)) ||
			byKey.get(`n:${displayName.trim().toLowerCase()}`)
		const id = person ? await trackrUser(db, person) : null
		if (!id) unmatched.add(displayName)
		users.set(key, id)
		return id
	}
	const mapped = async (kind: string, sourceId: string) =>
		(
			await db.query<{ target_id: string }>('SELECT target_id FROM imported_items WHERE source = $1 AND kind = $2 AND source_id = $3', [
				base,
				kind,
				sourceId,
			])
		).rows[0]?.target_id
	const remember = (kind: string, sourceId: string, targetId: string) =>
		db.query('INSERT INTO imported_items (source, kind, source_id, target_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [
			base,
			kind,
			sourceId,
			targetId,
		])

	const { projects } = await src.json<{ projects: { id: number; name: string; description: string }[] }>('/api/projects')
	for (const project of projects) {
		report(`Copying ${project.name}`)
		let projectId = Number(await mapped('project', String(project.id)))
		if (!projectId || !(await db.query('SELECT 1 FROM projects WHERE id = $1', [projectId])).rows.length) {
			const { rows } = await db.query<{ id: number }>(
				'INSERT INTO projects (name, description, created_by) VALUES ($1, $2, $3) RETURNING id',
				[project.name, project.description ?? '', actorId],
			)
			projectId = rows[0].id
			await db.query('DELETE FROM imported_items WHERE source = $1 AND kind = $2 AND source_id = $3', [base, 'project', String(project.id)])
			await remember('project', String(project.id), String(projectId))
			progress.projects++
		}
		await db.query(
			`INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT (project_id, user_id) DO UPDATE SET role = 'owner'`,
			[projectId, actorId],
		)
		const { members } = await src.json<{ members: { username: string; displayName: string; role: string }[] }>(
			`/api/projects/${project.id}/members`,
		)
		for (const m of members) {
			const userId = await userFor(m.username, m.displayName)
			if (userId && userId !== actorId)
				await db.query('INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [
					projectId,
					userId,
					m.role,
				])
		}

		const { boards } = await src.json<{ boards: { id: string; name: string; createdAt: string; updatedAt: string }[] }>(
			`/api/projects/${project.id}/boards`,
		)
		for (const board of boards) {
			if (await mapped('board', board.id)) {
				progress.skipped++
				continue
			}
			report(`Copying ${project.name} / ${board.name}`)
			// the board as it is now, through a saved version (removed again right after)
			const { id: versionId } = await src.json<{ id: number }>(`/api/boards/${board.id}/versions`, {
				method: 'POST',
				body: JSON.stringify({ name: 'Copied to Trackr' }),
			})
			const res = await src.raw(`/api/boards/${board.id}/versions/${versionId}`)
			const document = Buffer.from(await res!.arrayBuffer())
			await src.json(`/api/boards/${board.id}/versions/${versionId}`, { method: 'DELETE' }).catch(() => {})
			const doc = new Y.Doc()
			Y.applyUpdate(doc, new Uint8Array(document))

			// the same id when it's free, so links to the board keep working
			const free = !(await db.query('SELECT 1 FROM boards WHERE id = $1', [board.id])).rows.length
			const { rows } = await db.query<{ id: string }>(
				`INSERT INTO boards (${free ? 'id, ' : ''}project_id, name, document, created_by, updated_by, created_at, updated_at)
				VALUES (${free ? '$7, ' : ''}$1, $2, $3, $4, $4, $5, $6) RETURNING id`,
				[projectId, board.name, document, actorId, board.createdAt, board.updatedAt, ...(free ? [board.id] : [])],
			)
			const boardId = rows[0].id

			for (const assetId of assetIdsIn(doc)) {
				if ((await mapped('asset', assetId)) || (await db.query('SELECT 1 FROM assets WHERE id = $1', [assetId])).rows.length) continue
				const file = await src.raw(`/api/assets/${assetId}`).catch(() => null)
				if (!file) {
					progress.warnings.push(`A file on "${board.name}" is missing on the other server.`)
					continue
				}
				const disposition = file.headers.get('content-disposition') ?? ''
				const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1] ?? assetId)
				const size = await storage.save(assetId, Readable.fromWeb(file.body as WebReadableStream))
				await db.query(
					'INSERT INTO assets (id, project_id, board_id, name, content_type, size, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)',
					[assetId, projectId, boardId, name, file.headers.get('content-type') ?? 'application/octet-stream', size, actorId],
				)
				const preview = await src.raw(`/api/assets/${assetId}/preview`).catch(() => null)
				if (preview) await storage.save(previewId(assetId), Readable.fromWeb(preview.body as WebReadableStream))
				await remember('asset', assetId, assetId)
				progress.files++
				report()
			}

			const { threads } = await src.json<{
				threads: {
					elementId: string | null
					x: number
					y: number
					createdAt: string
					resolvedAt: string | null
					comments: { username: string | null; author: string; text: string; createdAt: string; editedAt: string | null }[]
				}[]
			}>(`/api/boards/${board.id}/comments`)
			for (const t of threads) {
				if (!t.comments.length) continue
				const first = t.comments[0]
				const { rows: thread } = await db.query<{ id: number }>(
					`INSERT INTO comment_threads (board_id, element_id, x, y, created_by, created_at, resolved_at, resolved_by)
					VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
					[
						boardId,
						t.elementId,
						t.x,
						t.y,
						await userFor(first.username, first.author),
						t.createdAt,
						t.resolvedAt,
						t.resolvedAt ? actorId : null,
					],
				)
				for (const c of t.comments) {
					const userId = await userFor(c.username, c.author)
					await db.query('INSERT INTO comments (thread_id, user_id, text, created_at, edited_at) VALUES ($1, $2, $3, $4, $5)', [
						thread[0].id,
						userId,
						// someone who isn't in Trackr keeps their name on what they wrote
						userId ? c.text : `${c.author}: ${c.text}`,
						c.createdAt,
						c.editedAt,
					])
					progress.comments++
				}
			}
			await remember('board', board.id, boardId)
			progress.boards++
			report()
		}
	}
	if (unmatched.size)
		progress.warnings.push(
			`Not in Trackr, so not added to projects: ${[...unmatched].slice(0, 20).join(', ')}${unmatched.size > 20 ? ` and ${unmatched.size - 20} more` : ''}. Their comments keep their name.`,
		)
	report('Done')
	return progress
}

export { SourceError }
