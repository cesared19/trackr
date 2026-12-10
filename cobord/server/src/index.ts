import { buildApp } from './app.js'
import { loadConfig } from './config.js'
import { migrate, openDb } from './db.js'

// a failure in background work (a rule, a reminder) is logged; it doesn't stop the boards everyone is using
process.on('unhandledRejection', (e) => console.error('Unhandled rejection', e))

const config = loadConfig()
const db = await openDb(config.databaseUrl)
await migrate(db)
const { app } = await buildApp(config, db, { logger: true })
await app.listen({ port: config.port, host: '0.0.0.0' })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, async () => {
		await app.close()
		await db.end()
		process.exit(0)
	})
}
