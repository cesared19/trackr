import type { IncomingMessage } from 'node:http'
import { remindDueTopics } from './routes/topics.js'
import { Hocuspocus } from '@hocuspocus/server'
import type { WebSocket } from 'ws'
import * as Y from 'yjs'
import { atLeast, boardAccess, type Role } from './access.js'
import { cookieFromHeader, SESSION_COOKIE, type User, userForToken } from './auth.js'
import type { Ctx } from './context.js'
import { BoardWatcher } from './notify.js'
import { type BoardEditor, RuleEngine } from './rules.js'
import { isUuid } from './validate.js'
import { GUEST_USER, shareLink } from './shares.js'
import { cleanupAssets } from './cleanup.js'
import { pruneLocks } from './loginLimit.js'

export interface CollabContext {
	user: User
	role: Role
	/** Set for guests: the share link they came with. */
	guestLinkId?: number
}

/**
 * Real-time collaboration: each board is a Yjs document named after the board id,
 * stored whole in boards.document. Viewers connect read-only.
 */
export function createCollab(ctx: Ctx) {
	const { db } = ctx

	const watcher = new BoardWatcher(db, ctx.config.notifyDelayMs ?? 3000)
	let rules: RuleEngine | null = null

	const hocuspocus = new Hocuspocus<CollabContext>({
		quiet: true,
		debounce: 1500,
		maxDebounce: 10000,

		async onAuthenticate({ documentName, requestHeaders, connectionConfig, token }) {
			// browsers send the cookie on cross-site sockets too: only accept our own pages
			const origin = requestHeaders.get('origin')
			if (origin && new URL(origin).host !== requestHeaders.get('host')) throw new Error('Wrong origin')
			// a share link (the guest page sends it): read-only, that board only, signed in or not
			const link = token ? await shareLink(db, token) : null
			if (token && !link) throw new Error("This link doesn't work anymore")
			if (link) {
				if (link.boardId !== documentName) throw new Error('Board not found')
				connectionConfig.readOnly = true
				return { user: GUEST_USER, role: 'viewer', guestLinkId: link.id }
			}
			const user = await userForToken(db, cookieFromHeader(requestHeaders.get('cookie'), SESSION_COOKIE))
			if (!user) throw new Error('Not signed in')
			if (!isUuid(documentName)) throw new Error('Board not found')
			const access = await boardAccess(db, user, documentName)
			if (!atLeast(access.role, 'editor')) connectionConfig.readOnly = true
			return { user, role: access.role }
		},

		async onLoadDocument({ documentName, document }) {
			const { rows } = await db.query<{ document: Buffer | null }>('SELECT document FROM boards WHERE id = $1', [documentName])
			if (rows[0]?.document) Y.applyUpdate(document, new Uint8Array(rows[0].document))
			// changes that couldn't be saved yet aren't lost: they're part of the board again
			const unsaved = pending.get(documentName)
			if (unsaved) Y.applyUpdate(document, new Uint8Array(unsaved.state))
			watcher.loaded(documentName, document)
			rules?.loaded(documentName, document)
			return document
		},

		async afterUnloadDocument({ documentName }) {
			await watcher.unloaded(documentName)
			await rules?.unloaded(documentName)
		},

		async onStoreDocument({ documentName, document, lastContext }) {
			await save(documentName, document, lastContext?.user?.id ?? null)
		},
	})

	/**
	 * Boards whose last save failed (the database was away): their state is kept here and saved again every
	 * `retryMs`, even after everyone has left the board, until it works.
	 */
	const pending = new Map<string, { state: Buffer; userId: number | null }>()
	const retryMs = ctx.config.saveRetryMs ?? 15_000
	let retrying = false
	async function retryPending() {
		if (retrying || !pending.size) return
		retrying = true
		try {
			for (const [boardId, { state, userId }] of [...pending]) {
				// a newer save of the open board may have worked meanwhile
				if (pending.get(boardId)?.state !== state) continue
				try {
					await write(boardId, state, userId)
					if (pending.get(boardId)?.state === state) pending.delete(boardId)
					console.log(`Saved board ${boardId} after an earlier failure`)
				} catch {
					/* still away: next time */
				}
			}
		} finally {
			retrying = false
		}
	}

	async function save(boardId: string, document: Y.Doc, userId: number | null) {
		const state = Buffer.from(Y.encodeStateAsUpdate(document))
		try {
			await write(boardId, state, userId)
			pending.delete(boardId)
		} catch (e) {
			console.error(`Saving board ${boardId} failed; it will be tried again`, e)
			pending.set(boardId, { state, userId })
		}
	}

	async function write(boardId: string, state: Buffer, userId: number | null) {
		await db.query('UPDATE boards SET document = $2, updated_at = now(), updated_by = COALESCE($3, updated_by) WHERE id = $1', [
			boardId,
			state,
			userId,
		])
		// an automatic version every 10 minutes while people edit
		if (userId)
			await db.query(
				`INSERT INTO board_versions (board_id, auto, document, created_by)
				SELECT $1, TRUE, $2, $3 WHERE EXISTS (SELECT 1 FROM boards WHERE id = $1) AND NOT EXISTS (
					SELECT 1 FROM board_versions WHERE board_id = $1 AND auto AND created_at > now() - $4 * interval '1 millisecond')`,
				[boardId, state, userId, ctx.config.versionEveryMs ?? 10 * 60 * 1000],
			)
	}

	/** Rules change boards through direct connections, so everyone sees the change and it's saved like any other. */
	const editor: BoardEditor = {
		async edit(boardId, depth, change) {
			const connection = await hocuspocus.openDirectConnection(boardId, { ruleDepth: depth } as unknown as CollabContext)
			try {
				await connection.transact((doc) => change(doc.getMap('elements')))
			} finally {
				await connection.disconnect()
			}
		},
		async snapshot(boardId) {
			const live = hocuspocus.documents.get(boardId)
			if (live) return live
			const { rows } = await db.query<{ document: Buffer | null }>('SELECT document FROM boards WHERE id = $1', [boardId])
			if (!rows[0]) return null
			const doc = new Y.Doc()
			if (rows[0].document) Y.applyUpdate(doc, new Uint8Array(rows[0].document))
			return doc
		},
	}
	ctx.boardSnapshot = editor.snapshot
	rules = new RuleEngine(ctx, editor, ctx.config.notifyDelayMs ?? 3000)
	rules.start(ctx.config.rulePollMs ?? 120_000)
	ctx.rules = rules

	ctx.cleanupAssets = () => cleanupAssets(ctx, (id) => hocuspocus.documents.get(id), ctx.config.assetRetentionDays ?? 30)
	// daily housekeeping: unused files, old sign-in failures
	const housekeeping = async () => {
		try {
			const { deleted } = await ctx.cleanupAssets!()
			if (deleted) console.log(`Deleted ${deleted} uploaded files no board used`)
			await pruneLocks(db)
			await db.query(`DELETE FROM board_versions WHERE auto AND created_at < now() - interval '30 days'`)
		} catch (e) {
			console.error('Housekeeping failed', e)
		}
	}
	const every = ctx.config.cleanupEveryMs ?? 0
	// owners are reminded of what's due, checked every hour
	const remind = () => remindDueTopics(db).catch((e) => console.error('Topic reminders failed', e))
	const timers = [setInterval(() => void retryPending(), retryMs)] as ReturnType<typeof setTimeout>[]
	timers.push(
		...(every > 0
			? [setTimeout(housekeeping, 60_000), setInterval(housekeeping, every), setTimeout(remind, 90_000), setInterval(remind, 3_600_000)]
			: []),
	)

	/** Hocuspocus closes just the document and sends this reason; the app then reads the board again and reconnects. */
	const ACCESS_CHANGED = { code: 4001, reason: 'Access changed' }
	ctx.onAccessChanged = async (userId, projectId) => {
		const boards = projectId
			? new Set((await db.query<{ id: string }>('SELECT id FROM boards WHERE project_id = $1', [projectId])).rows.map((r) => r.id))
			: null
		hocuspocus.documents.forEach((document) => {
			if (boards && !boards.has(document.name)) return
			for (const connection of document.getConnections())
				if ((connection.context as CollabContext | undefined)?.user?.id === userId) connection.close(ACCESS_CHANGED)
		})
	}

	ctx.broadcastBoard = (boardId, message) => hocuspocus.documents.get(boardId)?.broadcastStateless(message)
	ctx.restoreBoard = async (boardId, version, userId) => {
		const from = version.getMap('elements')
		const connection = await hocuspocus.openDirectConnection(boardId, { restoredBy: userId } as unknown as CollabContext)
		try {
			await connection.transact((doc) => {
				const elements = doc.getMap('elements')
				for (const id of [...elements.keys()]) if (!from.has(id)) elements.delete(id)
				from.forEach((value, id) => {
					if (JSON.stringify(elements.get(id)) !== JSON.stringify(value)) elements.set(id, value)
				})
			})
		} finally {
			await connection.disconnect()
		}
		await db.query('UPDATE boards SET updated_by = $2 WHERE id = $1', [boardId, userId])
	}

	ctx.onShareRevoked = (linkId) => {
		hocuspocus.documents.forEach((document) => {
			for (const connection of document.getConnections())
				if ((connection.context as CollabContext | undefined)?.guestLinkId === linkId) connection.close(ACCESS_CHANGED)
		})
	}

	ctx.onBoardDeleted = (boardId) => hocuspocus.closeConnections(boardId)
	ctx.flushBoard = async (boardId) => {
		const document = hocuspocus.documents.get(boardId)
		if (document) await save(boardId, document, null)
	}

	/** Bridges a `ws` socket from @fastify/websocket to Hocuspocus. */
	function handle(socket: WebSocket, request: IncomingMessage) {
		const headers = new Headers()
		for (const [key, value] of Object.entries(request.headers)) {
			if (typeof value === 'string') headers.set(key, value)
			else if (Array.isArray(value)) headers.set(key, value.join(', '))
		}
		const webRequest = new Request(`http://localhost${request.url ?? '/'}`, { headers })
		const connection = hocuspocus.handleConnection(socket, webRequest)
		socket.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
			const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer)
			connection.handleMessage(new Uint8Array(bytes))
		})
		socket.on('pong', () => connection.touch())
		socket.on('close', (code, reason) => connection.handleClose({ code, reason: reason.toString() }))
	}

	async function close() {
		for (const t of timers) clearTimeout(t)
		await watcher.flushAll()
		await rules?.stop()
		hocuspocus.flushPendingStores()
		await Promise.all([...hocuspocus.documents.values()].map((d) => save(d.name, d, null).catch(() => {})))
		await retryPending()
		if (pending.size) console.error(`${pending.size} boards could not be saved before stopping: ${[...pending.keys()].join(', ')}`)
		hocuspocus.closeConnections()
	}

	return { hocuspocus, handle, close, watcher, rules, unsavedBoards: () => [...pending.keys()] }
}
