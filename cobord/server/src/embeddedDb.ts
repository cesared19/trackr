import { mkdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
// pg's own value conversion, so parameters reach the database exactly as they would through `pg`
// @ts-expect-error: internal module without types
import pgUtils from 'pg/lib/utils.js'
import type { Db } from './db.js'

/**
 * Postgres inside this process (PGlite, Postgres compiled to WebAssembly), for co-bord running inside Trackr:
 * no database server to install or run. It answers the same SQL and gives the same JavaScript values as `pg`
 * (the same type parsers), behind the small part of pg.Pool co-bord uses: query, connect/release, end.
 *
 * PGlite has one connection, so work is queued: a plain query waits its turn, and a client from connect() holds the
 * connection until release(), which keeps a transaction's statements together.
 */
export async function createEmbeddedDb(dataDir: string | null): Promise<Db> {
	if (dataDir) mkdirSync(dataDir, { recursive: true })
	const parsers: Record<number, (value: string) => unknown> = {}
	for (let oid = 1; oid < 5000; oid++) {
		const parse = pg.types.getTypeParser(oid, 'text')
		parsers[oid] = (value) => parse(value)
	}
	const pglite = await PGlite.create(dataDir ?? undefined, { parsers })

	let queue: Promise<unknown> = Promise.resolve()
	/** Runs fn once the connection is free; fn's promise holds it. */
	const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
		const run = queue.then(fn, fn)
		queue = run.catch(() => {})
		return run
	}

	const toParam = (v: unknown) => {
		const p = pgUtils.prepareValue(v)
		// bytes go as bytes (PGlite knows the column is bytea); everything else as pg's text form
		return Buffer.isBuffer(p) ? new Uint8Array(p.buffer, p.byteOffset, p.byteLength) : (p ?? null)
	}
	const run = async (text: string, values?: unknown[]) => {
		if (!values?.length) {
			// like pg's simple query: several statements are allowed (migrations); the last one's result is returned
			const results = await pglite.exec(text)
			const last = results.at(-1) ?? { rows: [], fields: [], affectedRows: 0 }
			return shape(last)
		}
		return shape(await pglite.query(text, values.map(toParam)))
	}
	const shape = (r: { rows: unknown[]; fields: { name: string; dataTypeID: number }[]; affectedRows?: number }) => ({
		rows: r.rows,
		fields: r.fields,
		rowCount: r.fields.length ? r.rows.length : (r.affectedRows ?? 0),
		command: '',
		oid: 0,
	})

	let ended = false
	const db = {
		query: (text: string, values?: unknown[]) => {
			if (ended) return Promise.reject(new Error('The database is closed'))
			return exclusive(() => run(text, values))
		},
		connect: () =>
			new Promise((resolveClient, reject) => {
				if (ended) return reject(new Error('The database is closed'))
				exclusive(
					() =>
						new Promise<void>((releaseConnection) => {
							let released = false
							resolveClient({
								query: (text: string, values?: unknown[]) => run(text, values),
								release: () => {
									if (released) return
									released = true
									releaseConnection()
								},
							})
						}),
				)
			}),
		on: () => db,
		end: async () => {
			if (ended) return
			ended = true
			await queue
			await pglite.close()
		},
	}
	return db as unknown as Db
}
