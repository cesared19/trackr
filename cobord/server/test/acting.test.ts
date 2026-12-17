import crypto from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { actInTrackr, credentialsFor, runAs } from '../src/acting.js'
import type { Db } from '../src/db.js'

// co-bord inside Trackr calls Trackr as the person using the board, with a short pass signed with the shared secret
const SECRET = 'shared-secret'
const TRACKR = 'http://127.0.0.1:8080'
const fakeDb = (accounts: Record<number, string | null>) =>
	({ query: async (_sql: string, [id]: [number]) => ({ rows: [{ trackr_account_id: accounts[id] ?? null }] }) }) as unknown as Db
const stored = { url: `${TRACKR}/`, email: 'the person using the board', token: 'none' }

describe('acting as the person using the board', () => {
	afterEach(() => actInTrackr(fakeDb({}), undefined, undefined))

	it('gives Trackr a pass for the acting person, signed with the shared secret', async () => {
		actInTrackr(fakeDb({ 7: '42' }), SECRET, TRACKR)
		const auth = await runAs(7, () => credentialsFor(stored))
		expect(auth.email).toBe('act-42')
		const [kind, payload, mac] = auth.token.split('.')
		expect(kind).toBe('trkas')
		expect(mac).toBe(crypto.createHmac('sha256', SECRET).update(`act-as.${payload}`).digest('base64url'))
		const claim = JSON.parse(Buffer.from(payload, 'base64url').toString())
		expect(claim.sub).toBe('42')
		expect(claim.exp - Date.now()).toBeLessThanOrEqual(60_000)
	})

	it('refuses without someone to act as, or for an account not from Trackr', async () => {
		actInTrackr(fakeDb({ 7: '42', 8: null }), SECRET, TRACKR)
		await expect(credentialsFor(stored)).rejects.toThrow(/Sign in/)
		await expect(runAs(8, () => credentialsFor(stored))).rejects.toThrow(/sign in with Trackr/)
	})

	it('keeps the stored account for anything that is not that Trackr, and outside Trackr', async () => {
		actInTrackr(fakeDb({ 7: '42' }), SECRET, TRACKR)
		const jira = { url: 'https://acme.atlassian.net', email: 'me@acme.com', token: 'tok' }
		expect(await runAs(7, () => credentialsFor(jira))).toEqual(jira)
		actInTrackr(fakeDb({ 7: '42' }), undefined, undefined)
		expect(await runAs(7, () => credentialsFor(stored))).toEqual(stored)
	})
})
