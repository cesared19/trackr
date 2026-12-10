import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/** Where the PNG preview of a Photoshop or Illustrator file is kept, next to the file. */
export const previewId = (id: string) => `${id}.preview`

/** Uploaded files on disk, one file per asset id (a Docker volume in production). */
export class FileStorage {
	private readonly root: string

	constructor(dataDir: string) {
		this.root = resolve(dataDir)
	}

	private path(id: string) {
		return join(this.root, 'assets', id)
	}

	async init() {
		await mkdir(join(this.root, 'assets'), { recursive: true })
		await mkdir(join(this.root, 'tmp'), { recursive: true })
	}

	/** Writes the stream to a temporary file and moves it in place once complete. Returns the size. */
	async save(id: string, data: Readable): Promise<number> {
		const tmp = join(this.root, 'tmp', id)
		try {
			await pipeline(data, createWriteStream(tmp))
			await rename(tmp, this.path(id))
		} catch (e) {
			await rm(tmp, { force: true })
			throw e
		}
		return (await stat(this.path(id))).size
	}

	read(id: string, range?: { start: number; end: number }) {
		return createReadStream(this.path(id), range)
	}

	async size(id: string): Promise<number | null> {
		try {
			return (await stat(this.path(id))).size
		} catch {
			return null
		}
	}

	/** The first bytes of a file. */
	async head(id: string, bytes: number): Promise<Buffer> {
		const file = await open(this.path(id))
		try {
			const buf = Buffer.alloc(bytes)
			const { bytesRead } = await file.read(buf, 0, bytes, 0)
			return buf.subarray(0, bytesRead)
		} finally {
			await file.close()
		}
	}

	/** Copies a file, with its preview if it has one. */
	async copy(from: string, to: string) {
		const tmp = join(this.root, 'tmp', to)
		await copyFile(this.path(from), tmp)
		await rename(tmp, this.path(to))
		if ((await this.size(previewId(from))) !== null) {
			const tmpPreview = join(this.root, 'tmp', previewId(to))
			await copyFile(this.path(previewId(from)), tmpPreview)
			await rename(tmpPreview, this.path(previewId(to)))
		}
	}

	/** Removes files and their previews. */
	async remove(ids: string[]) {
		await Promise.all(ids.flatMap((id) => [id, previewId(id)]).map((id) => rm(this.path(id), { force: true })))
	}
}
