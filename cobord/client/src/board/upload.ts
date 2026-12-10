export interface UploadedAsset {
	id: string
	url: string
	name: string
	contentType: string
	kind: 'image' | 'video' | 'pdf' | 'audio' | 'design'
	size: number
}

/** Uploads a file to the board; XMLHttpRequest because fetch has no upload progress. */
export function uploadAsset(boardId: string, file: File, onProgress: (fraction: number) => void): Promise<UploadedAsset> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest()
		xhr.open('POST', `/api/boards/${boardId}/assets`)
		xhr.responseType = 'json'
		xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response.asset)
			else reject(new Error(xhr.response?.error ?? `Upload failed (${xhr.status})`))
		}
		xhr.onerror = () => reject(new Error('Upload failed: no connection'))
		const form = new FormData()
		form.append('file', file)
		xhr.send(form)
	})
}

/** Natural size of an image or video file, read in the browser before uploading. */
export function readMediaSize(file: File): Promise<{ w: number; h: number } | null> {
	const url = URL.createObjectURL(file)
	const done = (size: { w: number; h: number } | null) => {
		URL.revokeObjectURL(url)
		return size
	}
	return new Promise((resolve) => {
		if (file.type.startsWith('image/')) {
			const img = new Image()
			img.onload = () => resolve(done({ w: img.naturalWidth, h: img.naturalHeight }))
			img.onerror = () => resolve(done(null))
			img.src = url
		} else if (file.type.startsWith('video/')) {
			const video = document.createElement('video')
			video.preload = 'metadata'
			video.onloadedmetadata = () => resolve(done({ w: video.videoWidth, h: video.videoHeight }))
			video.onerror = () => resolve(done(null))
			video.src = url
		} else resolve(done(null))
	})
}

/** Length of an audio file in seconds, read in the browser before uploading. */
export function readAudioDuration(file: File): Promise<number | undefined> {
	const url = URL.createObjectURL(file)
	return new Promise((resolve) => {
		const audio = document.createElement('audio')
		audio.preload = 'metadata'
		const done = (d: number | undefined) => {
			URL.revokeObjectURL(url)
			resolve(d)
		}
		audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? Math.round(audio.duration) : undefined)
		audio.onerror = () => done(undefined)
		audio.src = url
	})
}

/** Photoshop and Illustrator files, recognized by their name (browsers give them no useful type). */
export const isDesignFile = (file: File) => /\.(psd|psb|ai)$/i.test(file.name)

export const isAudioFile = (file: File) => file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|oga|ogg|flac|opus)$/i.test(file.name)

/** What the file picker offers. */
export const UPLOAD_ACCEPT =
	'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,video/mp4,video/webm,video/ogg,video/quicktime,application/pdf,audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.psd,.psb,.ai'
