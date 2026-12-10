import { CATEGORY_COLOR, lastKanban } from './kanban'
import { LINE_HEIGHT, MIN_FONT } from './ElementView'
import {
	arrowHead,
	contrastText,
	connectorGeometry,
	elementBounds,
	type ElementMap,
	FRAME_RADIUS,
	frameBorder,
	resolveFrameFill,
	STICKY_RADIUS,
	resolveStroke,
	resolveTextColor,
	shapePath,
	textInsets,
	unionBounds,
} from './geometry'
import { currentGuestToken, MEDIA_HEADER, mediaUrl, safeUrl } from './media'
import { designPreview } from './design'
import { hiddenByCollapse } from './mindmap'
import { CELL_PAD, cellOf, lineSizes, lineStarts, TABLE_COLORS, TABLE_LINE_HEIGHT } from './table'

import { formatTime } from './audio'
import { loadPdf, renderPage } from './pdf'
import { inkPath } from './ink'
import {
	type BoardElement,
	type DrawElement,
	drawOrder,
	type FrameElement,
	type MediaElement,
	type TableElement,
	type TextBox,
} from './types'

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
const PADDING = 40
const MAX_SIDE = 8000

/** Draws the board (or just `ids`) on a canvas and returns it as a PNG. */
export async function renderPng(elements: ElementMap, dark: boolean, ids?: string[]): Promise<Blob | null> {
	// folded mind map branches aren't drawn, like on the board
	const hidden = hiddenByCollapse(elements)
	const list = (ids?.length ? ids.map((id) => elements.get(id)).filter((e): e is BoardElement => !!e) : [...elements.values()])
		.filter((el) => !hidden.has(el.id))
		.sort(drawOrder)
	// frames keep room above for their titles
	const bounds = unionBounds(
		list.map((el) => {
			const b = elementBounds(el, elements)
			return el.type === 'frame' ? { ...b, y: b.y - FRAME_TITLE, h: b.h + FRAME_TITLE } : b
		}),
	)
	if (!bounds) return null
	const width = bounds.w + PADDING * 2
	const height = bounds.h + PADDING * 2
	const scale = Math.min(2, MAX_SIDE / width, MAX_SIDE / height)
	const canvas = document.createElement('canvas')
	canvas.width = Math.ceil(width * scale)
	canvas.height = Math.ceil(height * scale)
	const ctx = canvas.getContext('2d')!
	ctx.scale(scale, scale)
	ctx.fillStyle = dark ? '#140d0d' : '#ffffff'
	ctx.fillRect(0, 0, width, height)
	ctx.translate(PADDING - bounds.x, PADDING - bounds.y)
	await document.fonts?.ready
	const pictures = await loadPictures(list)

	for (const el of list) {
		if (el.type === 'connector') drawConnector(ctx, el, elements, dark)
		else if (el.type === 'media') drawMedia(ctx, el, pictures.get(el.id) ?? null, dark)
		else if (el.type === 'frame') drawFrame(ctx, el, dark)
		else if (el.type === 'draw') drawInk(ctx, el, dark)
		else if (el.type === 'table') drawTable(ctx, el, dark)
		else drawBox(ctx, el, dark)
	}
	return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

/** Moves the canvas to an element's top left corner, turned with it. */
function place(ctx: CanvasRenderingContext2D, el: TextBox | MediaElement | DrawElement | TableElement) {
	ctx.translate(el.x, el.y)
	if (!el.rotation) return
	ctx.translate(el.w / 2, el.h / 2)
	ctx.rotate((el.rotation * Math.PI) / 180)
	ctx.translate(-el.w / 2, -el.h / 2)
}

function drawInk(ctx: CanvasRenderingContext2D, el: DrawElement, dark: boolean) {
	ctx.save()
	place(ctx, el)
	ctx.scale(el.w / (el.vw || 1), el.h / (el.vh || 1))
	ctx.strokeStyle = resolveStroke(el.stroke, dark)
	ctx.globalAlpha = el.highlighter ? 0.4 : 1
	ctx.lineWidth = el.strokeWidth
	ctx.lineCap = 'round'
	ctx.lineJoin = 'round'
	ctx.stroke(new Path2D(inkPath(el.points)))
	ctx.restore()
}

function drawBox(ctx: CanvasRenderingContext2D, el: TextBox, dark: boolean) {
	ctx.save()
	place(ctx, el)
	if (el.type === 'shape') {
		const path = new Path2D(shapePath(el.shape, el.w, el.h))
		if (el.fill !== 'transparent') {
			ctx.fillStyle = el.fill
			ctx.fill(path)
		}
		if (el.strokeWidth > 0) {
			ctx.strokeStyle = resolveStroke(el.stroke, dark)
			ctx.lineWidth = el.strokeWidth
			ctx.lineJoin = 'round'
			ctx.stroke(path)
		}
	} else if (el.type === 'sticky') {
		ctx.save()
		ctx.shadowColor = 'rgba(0,0,0,0.18)'
		ctx.shadowBlur = 10
		ctx.shadowOffsetY = 3
		ctx.fillStyle = el.fill
		ctx.beginPath()
		ctx.roundRect(0, 0, el.w, el.h, STICKY_RADIUS)
		ctx.fill()
		ctx.restore()
	}
	if (el.text) {
		const inset = textInsets(el)
		const innerW = el.w - inset.left - inset.right
		const innerH = el.h - inset.top - inset.bottom
		// notes and shapes shrink their text to fit, as on the board
		const fontSize = el.type === 'text' ? el.fontSize : fittedSize(ctx, el, innerW, innerH)
		ctx.font = `${el.bold ? 700 : 400} ${fontSize}px ${FONT}`
		ctx.fillStyle = resolveTextColor(el, dark)
		ctx.textBaseline = 'top'
		ctx.textAlign = el.align
		const lineH = fontSize * LINE_HEIGHT
		const lines = wrap(ctx, el.text, innerW)
		const total = lines.length * lineH
		let y = inset.top + (el.type === 'text' ? 0 : Math.max(0, (innerH - total) / 2))
		const x = el.align === 'left' ? inset.left : el.align === 'right' ? el.w - inset.right : inset.left + innerW / 2
		if (el.type !== 'text') {
			ctx.beginPath()
			ctx.rect(inset.left - 2, inset.top - 2, innerW + 4, innerH + 4)
			ctx.clip()
		}
		const pad = (lineH - fontSize) / 2
		for (const line of lines) {
			ctx.fillText(line, x, y + pad)
			y += lineH
		}
	}
	ctx.restore()
}

/** A table: its cells with their colors and text (cut where it doesn't fit, like on the board). */
function drawTable(ctx: CanvasRenderingContext2D, el: TableElement, dark: boolean) {
	const colors = TABLE_COLORS[dark ? 'dark' : 'light']
	ctx.save()
	place(ctx, el)
	ctx.fillStyle = colors.bg
	ctx.fillRect(0, 0, el.w, el.h)
	const colSizes = lineSizes(el.cols, el.w)
	const rowSizes = lineSizes(el.rows, el.h)
	const colStarts = lineStarts(colSizes)
	const rowStarts = lineStarts(rowSizes)
	const lineHeight = el.fontSize * TABLE_LINE_HEIGHT
	el.rows.forEach((row, r) =>
		el.cols.forEach((col, c) => {
			const cell = cellOf(el, row.id, col.id)
			const header = el.header && r === 0
			const x = colStarts[c]
			const y = rowStarts[r]
			const w = colSizes[c]
			const h = rowSizes[r]
			const fill = cell.fill ?? (header ? colors.header : null)
			if (fill) {
				ctx.fillStyle = fill
				ctx.fillRect(x, y, w, h)
			}
			if (!cell.text) return
			ctx.save()
			ctx.beginPath()
			ctx.rect(x, y, w, h)
			ctx.clip()
			ctx.fillStyle = cell.fill ? contrastText(cell.fill) : colors.text
			ctx.font = `${cell.bold || header ? 700 : 400} ${el.fontSize}px ${FONT}`
			ctx.textBaseline = 'top'
			const align = cell.align ?? 'left'
			ctx.textAlign = align
			const inner = w - CELL_PAD.x * 2
			const tx = align === 'left' ? x + CELL_PAD.x : align === 'right' ? x + w - CELL_PAD.x : x + w / 2
			wrap(ctx, cell.text, inner).forEach((line, i) =>
				ctx.fillText(line, tx, y + CELL_PAD.y + i * lineHeight + (lineHeight - el.fontSize) / 2),
			)
			ctx.restore()
		}),
	)
	ctx.strokeStyle = colors.line
	ctx.lineWidth = 1
	ctx.beginPath()
	for (const x of colStarts.slice(1)) {
		ctx.moveTo(x, 0)
		ctx.lineTo(x, el.h)
	}
	for (const y of rowStarts.slice(1)) {
		ctx.moveTo(0, y)
		ctx.lineTo(el.w, y)
	}
	ctx.rect(0, 0, el.w, el.h)
	ctx.stroke()
	ctx.restore()
}

function drawConnector(
	ctx: CanvasRenderingContext2D,
	el: Extract<BoardElement, { type: 'connector' }>,
	elements: ElementMap,
	dark: boolean,
) {
	const g = connectorGeometry(el, elements)
	const color = resolveStroke(el.stroke, dark)
	ctx.save()
	ctx.strokeStyle = color
	ctx.fillStyle = color
	ctx.lineWidth = el.strokeWidth
	ctx.lineJoin = 'round'
	ctx.lineCap = 'round'
	if (el.dash) ctx.setLineDash([el.strokeWidth * 4, el.strokeWidth * 3])
	ctx.stroke(new Path2D(g.path))
	ctx.setLineDash([])
	const head = 8 + el.strokeWidth * 2.5
	if (el.endArrow) ctx.fill(new Path2D(arrowHead(g.end, g.endAngle, head)))
	if (el.startArrow) ctx.fill(new Path2D(arrowHead(g.start, g.startAngle + Math.PI, head)))
	if (el.label) {
		ctx.font = `400 14px ${FONT}`
		const w = ctx.measureText(el.label).width + 12
		const h = 14 * LINE_HEIGHT + 4
		ctx.fillStyle = dark ? '#140d0d' : '#ffffff'
		ctx.fillRect(g.mid.x - w / 2, g.mid.y - h / 2, w, h)
		ctx.fillStyle = dark ? '#e5e7eb' : '#1f2937'
		ctx.textAlign = 'center'
		ctx.textBaseline = 'middle'
		ctx.fillText(el.label, g.mid.x, g.mid.y)
	}
	ctx.restore()
}

/** Frames get their title above them, so the bounds leave room for it. */
const FRAME_TITLE = 28

function drawFrame(ctx: CanvasRenderingContext2D, el: FrameElement, dark: boolean) {
	ctx.save()
	ctx.beginPath()
	ctx.roundRect(el.x, el.y, el.w, el.h, FRAME_RADIUS)
	ctx.fillStyle = resolveFrameFill(el.fill, dark)
	ctx.fill()
	ctx.strokeStyle = frameBorder(dark, el.fill)
	ctx.lineWidth = 1
	ctx.stroke()
	ctx.font = `600 16px ${FONT}`
	ctx.fillStyle = dark ? '#d1d5db' : '#4b5563'
	ctx.textBaseline = 'bottom'
	ctx.textAlign = 'left'
	ctx.fillText(ellipsis(ctx, el.title || 'Frame', el.w), el.x, el.y - 8)
	ctx.restore()
}

type Picture = HTMLImageElement | HTMLCanvasElement

/**
 * Images, and the first page of uploaded PDFs. Images from other sites are only drawn when they allow it
 * (CORS); otherwise the canvas could not be saved.
 */
async function loadPictures(list: BoardElement[]): Promise<Map<string, Picture>> {
	const result = new Map<string, Picture>()
	await Promise.all(
		list.map(async (el) => {
			if (el.type !== 'media') return
			const url = safeUrl(mediaUrl(el))
			if (!url) return
			try {
				if (el.kind === 'image') {
					const img = new Image()
					if (!url.startsWith('/')) img.crossOrigin = 'anonymous'
					img.src = url
					await img.decode()
					result.set(el.id, img)
				} else if (el.kind === 'design' && el.assetId) {
					const preview = await designPreview(el.assetId, currentGuestToken(), false)
					if (!preview) return
					const img = new Image()
					img.src = preview
					await img.decode()
					result.set(el.id, img)
				} else if (el.kind === 'pdf') {
					const canvas = document.createElement('canvas')
					await renderPage(await loadPdf(url), 1, canvas, Math.min(1600, el.w * 2))
					result.set(el.id, canvas)
				}
			} catch {
				/* drawn as a card instead */
			}
		}),
	)
	return result
}

function drawMedia(ctx: CanvasRenderingContext2D, el: MediaElement, picture: Picture | null, dark: boolean) {
	ctx.save()
	place(ctx, el)
	if (el.kind === 'image' && picture) {
		const scale = Math.min(el.w / picture.width, el.h / picture.height)
		const w = picture.width * scale
		const h = picture.height * scale
		ctx.drawImage(picture, (el.w - w) / 2, (el.h - h) / 2, w, h)
		ctx.restore()
		return
	}
	const header = el.kind === 'image' ? 0 : MEDIA_HEADER
	ctx.beginPath()
	ctx.roundRect(0, 0, el.w, el.h, 8)
	ctx.fillStyle = dark ? '#1f2937' : '#ffffff'
	ctx.fill()
	ctx.strokeStyle = dark ? '#374151' : '#d1d5db'
	ctx.lineWidth = 1
	ctx.stroke()
	ctx.clip()
	if (header) {
		ctx.fillStyle = dark ? '#111827' : '#f9fafb'
		ctx.fillRect(0, 0, el.w, header)
		ctx.fillStyle = dark ? '#e5e7eb' : '#1f2937'
		ctx.font = `600 13px ${FONT}`
		ctx.textBaseline = 'middle'
		ctx.textAlign = 'left'
		ctx.fillText(
			ellipsis(ctx, el.kind === 'confluence' ? 'Confluence' : el.kind === 'kanban' ? kanbanTitle(el) : el.name, el.w - 20),
			10,
			header / 2,
		)
	}
	const body = { y: header, h: el.h - header }
	if ((el.kind === 'pdf' || el.kind === 'design') && picture) {
		ctx.fillStyle = dark ? '#111827' : '#f3f4f6'
		ctx.fillRect(0, body.y, el.w, body.h)
		const scale = Math.min(el.w / picture.width, body.h / picture.height)
		const w = picture.width * scale
		const h = picture.height * scale
		ctx.drawImage(picture, (el.w - w) / 2, body.y + (body.h - h) / 2, w, h)
	} else if (el.kind === 'confluence') {
		ctx.fillStyle = dark ? '#e5e7eb' : '#1f2937'
		ctx.font = `600 16px ${FONT}`
		ctx.textBaseline = 'top'
		ctx.fillText(ellipsis(ctx, el.name, el.w - 24), 12, body.y + 12)
		ctx.fillStyle = '#6b7280'
		ctx.font = `400 13px ${FONT}`
		ctx.fillText('Confluence page', 12, body.y + 36)
	} else if (el.kind === 'kanban') {
		drawKanban(ctx, el, body, dark)
	} else if (el.kind === 'audio') {
		// the play button and the length
		const r = Math.min(20, body.h / 4)
		const cx = 12 + r
		const cy = body.y + body.h / 2
		ctx.fillStyle = '#c01c37'
		ctx.beginPath()
		ctx.arc(cx, cy, r, 0, Math.PI * 2)
		ctx.fill()
		ctx.fillStyle = '#ffffff'
		ctx.beginPath()
		ctx.moveTo(cx - r * 0.3, cy - r * 0.45)
		ctx.lineTo(cx + r * 0.5, cy)
		ctx.lineTo(cx - r * 0.3, cy + r * 0.45)
		ctx.closePath()
		ctx.fill()
		ctx.fillStyle = '#6b7280'
		ctx.font = `400 13px ${FONT}`
		ctx.textBaseline = 'middle'
		ctx.textAlign = 'left'
		ctx.fillText(el.duration ? `Audio · ${formatTime(el.duration)}` : 'Audio', cx + r + 12, cy)
	} else if (el.kind === 'design' || el.kind === 'spotify') {
		ctx.fillStyle = el.kind === 'spotify' ? '#121212' : dark ? '#111827' : '#f3f4f6'
		ctx.fillRect(0, body.y, el.w, body.h)
		ctx.fillStyle = el.kind === 'spotify' ? '#1ed760' : '#6b7280'
		ctx.font = `600 14px ${FONT}`
		ctx.textAlign = 'center'
		ctx.textBaseline = 'middle'
		const label = el.kind === 'spotify' ? `Spotify ${el.src.split('/')[0]}` : /\.ai$/i.test(el.name) ? 'Illustrator file' : 'Photoshop file'
		ctx.fillText(label, el.w / 2, body.y + body.h / 2)
	} else if (el.kind === 'link') {
		ctx.fillStyle = '#c01c37'
		ctx.font = `400 13px ${FONT}`
		ctx.textBaseline = 'middle'
		ctx.fillText(ellipsis(ctx, el.src, el.w - 20), 10, body.y + body.h / 2)
	} else {
		// videos and pictures that could not be loaded: a dark panel with a play sign
		ctx.fillStyle = '#111827'
		ctx.fillRect(0, body.y, el.w, body.h)
		const r = Math.min(28, body.h / 4)
		const cx = el.w / 2
		const cy = body.y + body.h / 2
		ctx.fillStyle = 'rgba(255,255,255,0.9)'
		ctx.beginPath()
		if (el.kind === 'pdf' || el.kind === 'image') {
			ctx.font = `400 13px ${FONT}`
			ctx.textAlign = 'center'
			ctx.textBaseline = 'middle'
			ctx.fillText(el.kind === 'pdf' ? 'PDF' : 'Image', cx, cy)
		} else {
			ctx.moveTo(cx - r * 0.5, cy - r * 0.7)
			ctx.lineTo(cx + r * 0.8, cy)
			ctx.lineTo(cx - r * 0.5, cy + r * 0.7)
			ctx.closePath()
			ctx.fill()
		}
	}
	ctx.restore()
}

function kanbanTitle(el: MediaElement): string {
	const data = lastKanban.get(el.id)
	return data ? `${data.board.name}${data.sprint ? ` · ${data.sprint.name}` : ''}` : el.name
}

/** A Kanban block as last read on this screen: its columns with their cards (key, summary and status). */
function drawKanban(ctx: CanvasRenderingContext2D, el: MediaElement, body: { y: number; h: number }, dark: boolean) {
	ctx.fillStyle = dark ? '#111827' : '#f7f8f9'
	ctx.fillRect(0, body.y, el.w, body.h)
	const data = lastKanban.get(el.id)
	ctx.textBaseline = 'top'
	ctx.textAlign = 'left'
	if (!data || !data.columns.length) {
		ctx.fillStyle = '#6b7280'
		ctx.font = `400 13px ${FONT}`
		ctx.fillText('Jira board', 12, body.y + 12)
		return
	}
	const pad = 8
	const colW = (el.w - pad * (data.columns.length + 1)) / data.columns.length
	data.columns.forEach((column, i) => {
		const x = pad + i * (colW + pad)
		ctx.fillStyle = dark ? '#1f2937' : '#eef0f3'
		ctx.beginPath()
		ctx.roundRect(x, body.y + pad, colW, body.h - pad * 2, 6)
		ctx.fill()
		const issues = data.issues.filter((issue) => column.statuses.some((s) => s.id === issue.statusId))
		ctx.fillStyle = dark ? '#d1d5db' : '#4b5563'
		ctx.font = `600 11px ${FONT}`
		ctx.fillText(ellipsis(ctx, `${column.name.toUpperCase()}  ${issues.length}`, colW - 16), x + 8, body.y + pad + 8)
		let y = body.y + pad + 28
		for (const issue of issues) {
			if (y + 48 > body.y + body.h - pad) break
			ctx.fillStyle = dark ? '#111827' : '#ffffff'
			ctx.beginPath()
			ctx.roundRect(x + 6, y, colW - 12, 44, 5)
			ctx.fill()
			ctx.fillStyle = dark ? '#e5e7eb' : '#1f2937'
			ctx.font = `400 12px ${FONT}`
			ctx.fillText(ellipsis(ctx, issue.summary, colW - 28), x + 14, y + 7)
			ctx.fillStyle = dark ? '#579dff' : '#0c66e4'
			ctx.font = `600 11px ${FONT}`
			ctx.fillText(issue.key, x + 14, y + 25)
			const cat = CATEGORY_COLOR[issue.category] ?? CATEGORY_COLOR.new
			ctx.font = `500 10px ${FONT}`
			const label = ellipsis(ctx, issue.status, colW / 2)
			const w = ctx.measureText(label).width + 8
			ctx.fillStyle = dark ? cat.darkBg : cat.bg
			ctx.fillRect(x + colW - 14 - w, y + 24, w, 14)
			ctx.fillStyle = dark ? cat.darkFg : cat.fg
			ctx.fillText(label, x + colW - 10 - w, y + 26)
			y += 50
		}
	})
}

function ellipsis(ctx: CanvasRenderingContext2D, text: string, width: number): string {
	if (ctx.measureText(text).width <= width) return text
	let out = text
	while (out.length > 1 && ctx.measureText(`${out}…`).width > width) out = out.slice(0, -1)
	return `${out}…`
}

/** The size at which the text fits the box with whole words on each line (as on the board), down to MIN_FONT. */
function fittedSize(ctx: CanvasRenderingContext2D, el: TextBox, width: number, height: number): number {
	const fits = (size: number) => {
		ctx.font = `${el.bold ? 700 : 400} ${size}px ${FONT}`
		const words = el.text.split(/\s+/).filter(Boolean)
		if (words.some((w) => ctx.measureText(w).width > width)) return false
		return wrap(ctx, el.text, width).length * size * LINE_HEIGHT <= height
	}
	if (fits(el.fontSize)) return el.fontSize
	let lo = MIN_FONT
	let hi = el.fontSize
	if (!fits(lo)) return MIN_FONT
	while (hi - lo > 0.5) {
		const mid = (lo + hi) / 2
		if (fits(mid)) lo = mid
		else hi = mid
	}
	return Math.floor(lo * 2) / 2
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
	const lines: string[] = []
	for (const paragraph of text.split('\n')) {
		let line = ''
		for (const word of paragraph.split(/(\s+)/)) {
			const candidate = line + word
			if (ctx.measureText(candidate).width <= width || !line) {
				if (ctx.measureText(candidate).width > width && !line.trim()) {
					// a word longer than the line: break it
					for (const ch of word) {
						if (ctx.measureText(line + ch).width > width && line) {
							lines.push(line)
							line = ''
						}
						line += ch
					}
				} else line = candidate
			} else {
				lines.push(line.trimEnd())
				line = word.trimStart()
			}
		}
		lines.push(line.trimEnd())
	}
	return lines
}

export function download(blob: Blob, name: string) {
	const url = URL.createObjectURL(blob)
	const a = document.createElement('a')
	a.href = url
	a.download = name
	document.body.append(a)
	a.click()
	a.remove()
	setTimeout(() => URL.revokeObjectURL(url), 1000)
}
