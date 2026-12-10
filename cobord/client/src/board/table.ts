import { newId } from '../lib/id'
import type { TableCell, TableElement, TableLine } from './types'

/** Where a table's cell is: its row and column ids (they stay the same when lines are added or removed). */
export interface CellRef {
	row: string
	col: string
}

export const cellKey = (row: string, col: string) => `${row}:${col}`

export const DEFAULT_COL = 160
export const DEFAULT_ROW = 44
/** Smallest line, in board units, when resizing. */
export const MIN_LINE = 24

/** A new table: a header row and `rows` - 1 rows of `cols` columns. */
export function newTable(rows = 4, cols = 3): Omit<TableElement, 'id' | 'z' | 'x' | 'y'> {
	return {
		type: 'table',
		w: cols * DEFAULT_COL,
		h: rows * DEFAULT_ROW,
		cols: Array.from({ length: cols }, () => ({ id: newId(), size: DEFAULT_COL })),
		rows: Array.from({ length: rows }, () => ({ id: newId(), size: DEFAULT_ROW })),
		cells: {},
		header: true,
		fontSize: 14,
	}
}

/**
 * Line sizes are kept in proportion: the table can be resized like any box and its lines follow. These are the
 * sizes in board units for a table `total` wide (or high).
 */
export function lineSizes(lines: TableLine[], total: number): number[] {
	const sum = lines.reduce((s, l) => s + l.size, 0) || 1
	return lines.map((l) => (l.size / sum) * total)
}

/** Where each line starts, from the table's edge. */
export function lineStarts(sizes: number[]): number[] {
	const starts: number[] = []
	let at = 0
	for (const s of sizes) {
		starts.push(at)
		at += s
	}
	return starts
}

const inUnits = (lines: TableLine[], total: number): TableLine[] => lineSizes(lines, total).map((size, i) => ({ id: lines[i].id, size }))

export const cellOf = (el: TableElement, row: string, col: string): TableCell => el.cells[cellKey(row, col)] ?? { text: '' }

/** The table with one cell changed. */
export function withCell(el: TableElement, ref: CellRef, patch: Partial<TableCell>): Pick<TableElement, 'cells'> {
	const key = cellKey(ref.row, ref.col)
	const cell = { ...cellOf(el, ref.row, ref.col), ...patch }
	const cells = { ...el.cells }
	if (!cell.text && !cell.fill && !cell.bold && !cell.align) delete cells[key]
	else cells[key] = cell
	return { cells }
}

/** A row added before (0) or after (1) the given one, as high as the average row. */
export function insertRow(el: TableElement, at: string, after: boolean): Partial<TableElement> & { id: string } {
	const rows = inUnits(el.rows, el.h)
	const size = Math.round(el.h / rows.length)
	const index = rows.findIndex((r) => r.id === at) + (after ? 1 : 0)
	const id = newId()
	rows.splice(index, 0, { id, size })
	return { rows, h: el.h + size, id }
}

export function insertCol(el: TableElement, at: string, after: boolean): Partial<TableElement> & { id: string } {
	const cols = inUnits(el.cols, el.w)
	const size = Math.round(el.w / cols.length)
	const index = cols.findIndex((c) => c.id === at) + (after ? 1 : 0)
	const id = newId()
	cols.splice(index, 0, { id, size })
	return { cols, w: el.w + size, id }
}

/** Removes a row and its cells; the table gets shorter. The last row stays. */
export function deleteRow(el: TableElement, id: string): Partial<TableElement> | null {
	if (el.rows.length <= 1) return null
	const rows = inUnits(el.rows, el.h)
	const gone = rows.find((r) => r.id === id)
	if (!gone) return null
	const cells = Object.fromEntries(Object.entries(el.cells).filter(([key]) => !key.startsWith(`${id}:`)))
	return { rows: rows.filter((r) => r.id !== id), h: el.h - gone.size, cells }
}

export function deleteCol(el: TableElement, id: string): Partial<TableElement> | null {
	if (el.cols.length <= 1) return null
	const cols = inUnits(el.cols, el.w)
	const gone = cols.find((c) => c.id === id)
	if (!gone) return null
	const cells = Object.fromEntries(Object.entries(el.cells).filter(([key]) => !key.endsWith(`:${id}`)))
	return { cols: cols.filter((c) => c.id !== id), w: el.w - gone.size, cells }
}

/** Makes a row at least `needed` high (text that doesn't fit while typing), growing the table. */
export function growRow(el: TableElement, row: string, needed: number): Partial<TableElement> | null {
	const rows = inUnits(el.rows, el.h)
	const r = rows.find((x) => x.id === row)
	if (!r || needed <= r.size + 0.5) return null
	const extra = Math.ceil(needed - r.size)
	r.size += extra
	return { rows, h: el.h + extra }
}

/** Moves the border after line `index` by `delta` units, between its two neighbours. */
export function moveBorder(lines: TableLine[], total: number, index: number, delta: number): TableLine[] {
	const sized = inUnits(lines, total)
	const a = sized[index]
	const b = sized[index + 1]
	if (!a || !b) return lines
	const d = Math.max(MIN_LINE - a.size, Math.min(b.size - MIN_LINE, delta))
	a.size += d
	b.size -= d
	return sized
}

/** The cell next to one, in reading order (Tab), or null past the end. */
export function nextCell(el: TableElement, ref: CellRef, step: 1 | -1): CellRef | null {
	const r = el.rows.findIndex((x) => x.id === ref.row)
	const c = el.cols.findIndex((x) => x.id === ref.col)
	const flat = r * el.cols.length + c + step
	if (flat < 0 || flat >= el.rows.length * el.cols.length) return null
	return { row: el.rows[Math.floor(flat / el.cols.length)].id, col: el.cols[flat % el.cols.length].id }
}

/** The cell one step up, down, left or right, staying inside the table. */
export function moveCell(el: TableElement, ref: CellRef, dr: number, dc: number): CellRef {
	const r = Math.min(el.rows.length - 1, Math.max(0, el.rows.findIndex((x) => x.id === ref.row) + dr))
	const c = Math.min(el.cols.length - 1, Math.max(0, el.cols.findIndex((x) => x.id === ref.col) + dc))
	return { row: el.rows[r].id, col: el.cols[c].id }
}

/** The table's text, row by row, for search and copying out. */
export const tableText = (el: TableElement) => el.rows.map((r) => el.cols.map((c) => cellOf(el, r.id, c.id).text).join('\t')).join('\n')

export const TABLE_COLORS = {
	light: { bg: '#ffffff', line: '#d1d5db', header: '#f3f4f6', text: '#1f2937' },
	dark: { bg: '#111827', line: '#4b5563', header: '#1f2937', text: '#e5e7eb' },
}

/** Insets of a cell's text, in board units. */
export const CELL_PAD = { x: 8, y: 6 }

export const TABLE_LINE_HEIGHT = 1.35
