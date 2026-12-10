import { pdfFromData, renderPage } from './pdf'

/** Longest side of a saved preview, in pixels: sharp when zoomed in, small enough to load quickly. */
const PREVIEW_SIZE = 1600

const previews = new Map<string, Promise<string | null>>()

/**
 * The address of a Photoshop or Illustrator file's preview. The server keeps a PNG made by the first editor's
 * browser that showed the file; until then it's made here (and saved, for editors). Null when the file has no
 * preview: an Illustrator file saved without PDF content, or a Photoshop file without its composite image.
 */
export function designPreview(assetId: string, guest: string | null, save: boolean): Promise<string | null> {
	let preview = previews.get(assetId)
	if (!preview) {
		preview = loadPreview(assetId, guest, save)
		previews.set(assetId, preview)
		// a failure (no connection) can be tried again later
		preview.catch(() => previews.delete(assetId))
	}
	return preview
}

async function loadPreview(assetId: string, guest: string | null, save: boolean): Promise<string | null> {
	const query = guest ? `?guest=${encodeURIComponent(guest)}` : ''
	const saved = await fetch(`/api/assets/${assetId}/preview${query}`)
	if (saved.ok) return URL.createObjectURL(await saved.blob())
	if (saved.status !== 404) throw new Error(`Preview failed (${saved.status})`)

	const file = await fetch(`/api/assets/${assetId}${query}`)
	if (!file.ok) throw new Error(`File failed (${file.status})`)
	const bytes = new Uint8Array(await file.arrayBuffer())
	const canvas = await render(bytes).catch(() => null)
	if (!canvas) return null
	const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
	if (!png) return null
	if (save) {
		const form = new FormData()
		form.append('file', png, 'preview.png')
		// someone else may save it first, or the file may be too big to keep: it's still shown here
		void fetch(`/api/assets/${assetId}/preview`, { method: 'PUT', body: form }).catch(() => undefined)
	}
	return URL.createObjectURL(png)
}

const startsWith = (bytes: Uint8Array, text: string) => [...text].every((ch, i) => bytes[i] === ch.charCodeAt(0))

async function render(bytes: Uint8Array): Promise<HTMLCanvasElement | null> {
	if (startsWith(bytes, '8BPS')) {
		const { readPsd } = await import('ag-psd')
		// the composite image Photoshop saves with "Maximize compatibility"; otherwise its thumbnail
		const psd = readPsd(bytes, { skipLayerImageData: true, skipLinkedFilesData: true })
		const image = psd.canvas ?? psd.imageResources?.thumbnail
		return image ? scaled(image) : null
	}
	if (startsWith(bytes, '%PDF')) {
		// Illustrator files saved with "Create PDF Compatible File" are PDFs: their first page is the artboard
		const doc = await pdfFromData(bytes)
		const page = await doc.getPage(1)
		const base = page.getViewport({ scale: 1 })
		const canvas = document.createElement('canvas')
		await renderPage(doc, 1, canvas, Math.min(PREVIEW_SIZE, Math.round(PREVIEW_SIZE * (base.width / Math.max(base.width, base.height)))))
		void doc.destroy()
		return canvas
	}
	return null
}

function scaled(image: HTMLCanvasElement): HTMLCanvasElement {
	const scale = Math.min(1, PREVIEW_SIZE / Math.max(image.width, image.height))
	if (scale === 1) return image
	const canvas = document.createElement('canvas')
	canvas.width = Math.round(image.width * scale)
	canvas.height = Math.round(image.height * scale)
	canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
	return canvas
}
