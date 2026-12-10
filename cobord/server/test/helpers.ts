import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { RetroWriter } from '../src/ai.js'
import { buildApp } from '../src/app.js'
import type { Config } from '../src/config.js'
import type { Ctx } from '../src/context.js'
import { type Db, migrate, openDb } from '../src/db.js'

export interface TestEnv {
	app: FastifyInstance
	ctx: Ctx
	db: Db
	url: string
	stop: () => Promise<void>
}

let container: StartedPostgreSqlContainer | null = null

export async function startEnv(opts: { retroWriter?: RetroWriter; config?: Partial<Config> } = {}): Promise<TestEnv> {
	// TEST_DATABASE_URL uses a Postgres that's already running instead of a Testcontainers one
	const uri =
		process.env.TEST_DATABASE_URL ?? (container ??= await new PostgreSqlContainer('postgres:16-alpine').start()).getConnectionUri()
	const db = await openDb(uri)
	await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
	await migrate(db)
	const { app, ctx } = await buildApp(
		{
			port: 0,
			databaseUrl: uri,
			cookieSecure: false,
			sessionDays: 7,
			clientDir: null,
			dataDir: mkdtempSync(join(tmpdir(), 'cobord-')),
			maxUploadBytes: 1024 * 1024,
			notifyDelayMs: 100,
			rulePollMs: 0,
			topicJiraCheckMs: 0,
			saveRetryMs: 200,
			...opts.config,
		},
		db,
		opts,
	)
	const url = await app.listen({ port: 0, host: '127.0.0.1' })
	return {
		app,
		ctx,
		db,
		url,
		stop: async () => {
			await app.close()
			await db.end()
		},
	}
}

/** A tiny client that keeps the session cookie, like a browser. */
export class Client {
	cookie = ''
	constructor(private env: TestEnv) {}

	async call(method: string, path: string, body?: unknown) {
		const res = await this.env.app.inject({
			method: method as 'GET',
			url: path,
			headers: this.cookie ? { cookie: this.cookie } : {},
			payload: body as object,
		})
		const setCookie = res.headers['set-cookie']
		const first = Array.isArray(setCookie) ? setCookie[0] : setCookie
		if (first) this.cookie = first.split(';')[0]
		return { status: res.statusCode, body: res.json() }
	}

	get = (path: string) => this.call('GET', path)
	post = (path: string, body: unknown = {}) => this.call('POST', path, body)
	put = (path: string, body: unknown) => this.call('PUT', path, body)
	delete = (path: string) => this.call('DELETE', path)
}

export async function setupAdmin(env: TestEnv) {
	const admin = new Client(env)
	const res = await admin.post('/api/setup', { username: 'admin', displayName: 'Admin', password: 'password123' })
	if (res.status !== 200) throw new Error(JSON.stringify(res.body))
	return admin
}

export async function createUser(env: TestEnv, admin: Client, username: string) {
	const res = await admin.post('/api/users', { username, displayName: username.toUpperCase(), password: 'password123' })
	if (res.status !== 200) throw new Error(JSON.stringify(res.body))
	const client = new Client(env)
	await client.post('/api/auth/login', { username, password: 'password123' })
	return { client, id: res.body.user.id as number }
}
