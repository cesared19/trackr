import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, createUser, setupAdmin, startEnv, type TestEnv } from './helpers.js'

let env: TestEnv
beforeAll(async () => {
	env = await startEnv()
})
afterAll(async () => env.stop())

async function upload(cookie: string, boardId: string, name: string, type: string, data: Uint8Array | string) {
	const form = new FormData()
	form.append('file', new Blob([data], { type }), name)
	const res = await fetch(`${env.url}/api/boards/${boardId}/assets`, { method: 'POST', headers: { cookie }, body: form })
	return { status: res.status, body: await res.json() }
}

describe('assets', () => {
	it('uploads, serves with ranges and applies project access', async () => {
		const admin = await setupAdmin(env)
		const { client: editor, id: editorId } = await createUser(env, admin, 'eddie')
		const { client: viewer, id: viewerId } = await createUser(env, admin, 'vera')
		const { client: outsider } = await createUser(env, admin, 'olga')
		const project = (await admin.post('/api/projects', { name: 'P' })).body.project
		await admin.put(`/api/projects/${project.id}/members/${editorId}`, { role: 'editor' })
		await admin.put(`/api/projects/${project.id}/members/${viewerId}`, { role: 'viewer' })
		const board = (await editor.post(`/api/projects/${project.id}/boards`, { name: 'B' })).body.board

		const pdf = '%PDF-1.4 fake pdf bytes 0123456789'
		const up = await upload(editor.cookie, board.id, 'spec é.pdf', 'application/pdf', pdf)
		expect(up.status).toBe(200)
		expect(up.body.asset).toMatchObject({ name: 'spec é.pdf', contentType: 'application/pdf', kind: 'pdf', size: pdf.length })

		expect((await upload(viewer.cookie, board.id, 'a.pdf', 'application/pdf', pdf)).status).toBe(403)
		expect((await upload(outsider.cookie, board.id, 'a.pdf', 'application/pdf', pdf)).status).toBe(404)
		const html = await upload(editor.cookie, board.id, 'x.html', 'text/html', '<script>alert(1)</script>')
		expect(html.status).toBe(400)
		const big = await upload(editor.cookie, board.id, 'big.mp4', 'video/mp4', new Uint8Array(1024 * 1024 + 10))
		expect(big.status).toBe(413)
		expect(big.body.error).toContain('1 MB')

		const url = `${env.url}${up.body.asset.url}`
		const full = await fetch(url, { headers: { cookie: viewer.cookie } })
		expect(full.status).toBe(200)
		expect(full.headers.get('content-type')).toBe('application/pdf')
		expect(full.headers.get('content-security-policy')).toContain('sandbox')
		expect(await full.text()).toBe(pdf)

		const part = await fetch(url, { headers: { cookie: viewer.cookie, range: 'bytes=5-9' } })
		expect(part.status).toBe(206)
		expect(part.headers.get('content-range')).toBe(`bytes 5-9/${pdf.length}`)
		expect(await part.text()).toBe(pdf.slice(5, 10))
		const tail = await fetch(url, { headers: { cookie: viewer.cookie, range: 'bytes=-4' } })
		expect(await tail.text()).toBe(pdf.slice(-4))
		expect((await fetch(url, { headers: { cookie: viewer.cookie, range: 'bytes=999-' } })).status).toBe(416)

		expect((await fetch(url, { headers: { cookie: outsider.cookie } })).status).toBe(404)
		expect((await fetch(url)).status).toBe(401)

		// deleting the board keeps the file (copies of the board may use it); deleting the project removes it
		await admin.delete(`/api/boards/${board.id}`)
		expect((await fetch(url, { headers: { cookie: editor.cookie } })).status).toBe(200)
		await admin.delete(`/api/projects/${project.id}`)
		expect((await fetch(url, { headers: { cookie: admin.cookie } })).status).toBe(404)
		const { rows } = await env.db.query('SELECT count(*)::int AS n FROM assets')
		expect(rows[0].n).toBe(0)
	})

	it('takes audio, and Photoshop and Illustrator files with a preview made in the browser', async () => {
		const admin = new Client(env)
		await admin.post('/api/auth/login', { username: 'admin', password: 'password123' })
		const { client: editor, id: editorId } = await createUser(env, admin, 'ed2')
		const { client: viewer, id: viewerId } = await createUser(env, admin, 'vi2')
		const project = (await admin.post('/api/projects', { name: 'Media' })).body.project
		const other = (await admin.post('/api/projects', { name: 'Other' })).body.project
		await admin.put(`/api/projects/${project.id}/members/${editorId}`, { role: 'editor' })
		await admin.put(`/api/projects/${other.id}/members/${editorId}`, { role: 'editor' })
		await admin.put(`/api/projects/${project.id}/members/${viewerId}`, { role: 'viewer' })
		const board = (await editor.post(`/api/projects/${project.id}/boards`, { name: 'B' })).body.board
		const otherBoard = (await editor.post(`/api/projects/${other.id}/boards`, { name: 'O' })).body.board

		// audio, with the other names browsers use
		const mp3 = await upload(editor.cookie, board.id, 'song.mp3', 'audio/mp3', 'ID3 fake mp3')
		expect(mp3.body.asset).toMatchObject({ contentType: 'audio/mpeg', kind: 'audio' })
		expect((await upload(editor.cookie, board.id, 'a.m4a', 'audio/x-m4a', 'x')).body.asset.contentType).toBe('audio/mp4')
		expect((await upload(editor.cookie, board.id, 'a.wav', 'audio/wave', 'RIFF')).body.asset.kind).toBe('audio')

		// design files: by their extension, checked by their first bytes
		const psdBytes = '8BPS\u0000\u0001 fake photoshop'
		const psd = await upload(editor.cookie, board.id, 'Mockup.psd', 'application/octet-stream', psdBytes)
		expect(psd.body.asset).toMatchObject({ contentType: 'image/vnd.adobe.photoshop', kind: 'design' })
		const ai = await upload(editor.cookie, board.id, 'logo.ai', '', '%PDF-1.5 illustrator')
		expect(ai.body.asset).toMatchObject({ contentType: 'application/illustrator', kind: 'design' })
		expect((await upload(editor.cookie, board.id, 'fake.psd', 'image/vnd.adobe.photoshop', '<html>')).body.error).toContain('Photoshop')
		expect((await upload(editor.cookie, board.id, 'fake.psd.html', 'image/vnd.adobe.photoshop', '8BPS')).status).toBe(400)

		// design files are only downloaded; others when asked
		const url = `${env.url}${psd.body.asset.url}`
		const got = await fetch(url, { headers: { cookie: viewer.cookie } })
		expect(got.headers.get('content-disposition')).toMatch(/^attachment; filename\*=UTF-8''Mockup\.psd/)
		expect(await got.text()).toBe(psdBytes)
		const song = `${env.url}${mp3.body.asset.url}`
		expect((await fetch(song, { headers: { cookie: viewer.cookie } })).headers.get('content-disposition')).toMatch(/^inline/)
		expect((await fetch(`${song}?download=1`, { headers: { cookie: viewer.cookie } })).headers.get('content-disposition')).toMatch(
			/^attachment/,
		)

		// the preview: none yet; editors send a PNG, everyone reads it
		expect((await fetch(`${url}/preview`, { headers: { cookie: viewer.cookie } })).status).toBe(404)
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
		const putPreview = async (cookie: string, target: string, data: Uint8Array | string) => {
			const form = new FormData()
			form.append('file', new Blob([data], { type: 'image/png' }), 'preview.png')
			return (await fetch(`${target}/preview`, { method: 'PUT', headers: { cookie }, body: form })).status
		}
		expect(await putPreview(viewer.cookie, url, png)).toBe(403)
		expect(await putPreview(editor.cookie, url, '<svg/>')).toBe(400)
		expect(await putPreview(editor.cookie, song, png)).toBe(400)
		expect(await putPreview(editor.cookie, url, png)).toBe(200)
		const preview = await fetch(`${url}/preview`, { headers: { cookie: viewer.cookie } })
		expect(preview.headers.get('content-type')).toBe('image/png')
		expect(new Uint8Array(await preview.arrayBuffer())).toEqual(png)

		// copied to another project with its preview
		const copied = (await editor.post(`/api/boards/${otherBoard.id}/assets/copy`, { ids: [psd.body.asset.id] })).body.assets
		const copy = `${env.url}${copied[psd.body.asset.id].url}`
		expect((await fetch(`${copy}/preview`, { headers: { cookie: editor.cookie } })).status).toBe(200)
		expect((await fetch(`${copy}/preview`, { headers: { cookie: viewer.cookie } })).status).toBe(404)

		// removed with the file
		await admin.delete(`/api/projects/${project.id}`)
		expect((await fetch(`${url}/preview`, { headers: { cookie: admin.cookie } })).status).toBe(404)
		expect(await env.ctx.storage.size(`${psd.body.asset.id}.preview`)).toBeNull()
	})
})
