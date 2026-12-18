import { join } from 'node:path'
import { buildApp } from './app.js'
import { migrate, openDb } from './db.js'
import { importBoards, type ImportProgress, type ImportSource, type Person } from './importBoards.js'

export interface EmbeddedOptions {
	/** Where boards, files and the database are kept. */
	dataDir: string
	/** Signs Trackr's sign-in tickets (Trackr makes and keeps it). */
	trackrSsoSecret: string
	/** The address people open Trackr at, for links co-bord writes into Jira issues and test cases. */
	publicUrl?: string
	cookieSecure?: boolean
	encryptionKey?: string
	anthropicApiKey?: string
	maxUploadMb?: number
}

/**
 * co-bord inside Trackr's own process: Postgres runs embedded (PGlite, in dataDir/db) and the API and real-time
 * socket listen on a private local port that only Trackr talks to; Trackr serves the web client at /cobord.
 */
export async function startEmbedded(opts: EmbeddedOptions) {
	const databaseUrl = `pglite:${join(opts.dataDir, 'db')}`
	const db = await openDb(databaseUrl)
	await migrate(db)
	const { app, collab, ctx } = await buildApp(
		{
			port: 0,
			databaseUrl,
			cookieSecure: opts.cookieSecure ?? false,
			sessionDays: 7,
			clientDir: null,
			dataDir: opts.dataDir,
			maxUploadBytes: (opts.maxUploadMb ?? 500) * 1024 * 1024,
			encryptionKey: opts.encryptionKey,
			anthropicApiKey: opts.anthropicApiKey,
			publicUrl: opts.publicUrl?.replace(/\/+$/, ''),
			trackrSsoSecret: opts.trackrSsoSecret,
			// everyone signs in with Trackr: setup and passwords stay closed
			trackrOnly: true,
			rulePollMs: 120_000,
			assetRetentionDays: 30,
			cleanupEveryMs: 24 * 60 * 60 * 1000,
		},
		db,
		{ logger: { level: 'warn' } },
	)
	const url = await app.listen({ port: 0, host: '127.0.0.1' })
	return {
		url,
		/** Boards whose last save failed (they're retried). */
		unsavedBoards: () => collab.unsavedBoards().length,
		/** Copies another co-bord server's projects and boards into this one (see importBoards). */
		importBoards: (source: ImportSource, opts: { actor: Person; people: Person[]; onProgress?: (p: ImportProgress) => void }) =>
			importBoards(ctx, source, opts),
		close: async () => {
			await app.close()
			await db.end()
		},
	}
}
