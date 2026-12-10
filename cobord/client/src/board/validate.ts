import type { BoardElement } from './types'

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown) => typeof v === 'string'
const end = (v: unknown) => !!v && typeof v === 'object' && num((v as { x?: unknown }).x) && num((v as { y?: unknown }).y)
const lines = (v: unknown) =>
	Array.isArray(v) && v.length > 0 && v.every((l) => !!l && typeof l === 'object' && str(l.id) && num(l.size) && l.size > 0)

const TYPES = new Set(['shape', 'sticky', 'text', 'media', 'frame', 'draw', 'table', 'connector'])

/**
 * Whether an element from the shared document can be drawn. Anyone's browser writes the document, maybe an
 * older or newer co-bord, or a broken one: what this one can't draw is left out (and kept in the document),
 * instead of taking the whole board down.
 */
export function isDrawable(value: unknown): value is BoardElement {
	if (!value || typeof value !== 'object') return false
	const el = value as Record<string, unknown>
	if (!str(el.id) || !str(el.type) || !TYPES.has(el.type as string) || !num(el.z)) return false
	if (el.type === 'connector') return end(el.from) && end(el.to)
	if (!num(el.x) || !num(el.y) || !num(el.w) || !num(el.h) || (el.w as number) < 0 || (el.h as number) < 0) return false
	switch (el.type) {
		case 'shape':
		case 'sticky':
		case 'text':
			return str(el.text) && num(el.fontSize)
		case 'media':
			return str(el.kind) && str(el.src)
		case 'draw':
			return Array.isArray(el.points) && num(el.vw) && num(el.vh)
		case 'table':
			return lines(el.rows) && lines(el.cols) && !!el.cells && typeof el.cells === 'object'
		default:
			return true
	}
}
