import { memo, useEffect, useRef, useState } from 'react'
import { contrastText } from './geometry'
import { withMentions } from './ElementView'
import { CELL_PAD, type CellRef, cellOf, lineSizes, lineStarts, moveBorder, TABLE_COLORS, TABLE_LINE_HEIGHT } from './table'
import type { TableElement, TableLine } from './types'

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"

interface Props {
	el: TableElement
	dark: boolean
	/** Selected on its own and not being dragged: cells can be picked and lines dragged. */
	active: boolean
	canEdit: boolean
	/** The picked cell, when this table has one. */
	cell: CellRef | null
	/** The cell being typed in. */
	editing: boolean
	onPick: (id: string, cell: CellRef) => void
	onCellText: (id: string, cell: CellRef, text: string, needed: number) => void
	/** Tab and Shift+Tab while typing. */
	onTab: (id: string, back: boolean) => void
	onEditEnd: () => void
	onLines: (id: string, patch: { cols: TableLine[] } | { rows: TableLine[] }) => void
}

/** A table: a grid of text cells. Selected, a click picks a cell and the inner lines can be dragged. */
export const TableView = memo(function TableView({
	el,
	dark,
	active,
	canEdit,
	cell,
	editing,
	onPick,
	onCellText,
	onTab,
	onEditEnd,
	onLines,
}: Props) {
	const ref = useRef<HTMLDivElement>(null)
	/** A border being dragged: which kind, which one, and how far, before it's saved. */
	const [drag, setDrag] = useState<{ axis: 'col' | 'row'; index: number; delta: number } | null>(null)
	const colors = TABLE_COLORS[dark ? 'dark' : 'light']
	const cols = drag?.axis === 'col' ? moveBorder(el.cols, el.w, drag.index, drag.delta) : el.cols
	const rows = drag?.axis === 'row' ? moveBorder(el.rows, el.h, drag.index, drag.delta) : el.rows
	const colSizes = lineSizes(cols, el.w)
	const rowSizes = lineSizes(rows, el.h)
	const colStarts = lineStarts(colSizes)
	const rowStarts = lineStarts(rowSizes)

	const startBorder = (axis: 'col' | 'row', index: number, e: React.PointerEvent) => {
		e.stopPropagation()
		e.preventDefault()
		const target = e.currentTarget as HTMLElement
		target.setPointerCapture(e.pointerId)
		// screen pixels to board units: the board's zoom, read from the drawn size
		const box = ref.current!
		const zoom = box.getBoundingClientRect().width / box.offsetWidth || 1
		const from = axis === 'col' ? e.clientX : e.clientY
		let delta = 0
		const move = (ev: PointerEvent) => {
			delta = ((axis === 'col' ? ev.clientX : ev.clientY) - from) / zoom
			setDrag({ axis, index, delta })
		}
		const up = () => {
			target.removeEventListener('pointermove', move)
			target.removeEventListener('pointerup', up)
			target.removeEventListener('pointercancel', up)
			setDrag(null)
			if (Math.abs(delta) < 1) return
			if (axis === 'col') onLines(el.id, { cols: moveBorder(el.cols, el.w, index, delta) })
			else onLines(el.id, { rows: moveBorder(el.rows, el.h, index, delta) })
		}
		target.addEventListener('pointermove', move)
		target.addEventListener('pointerup', up)
		target.addEventListener('pointercancel', up)
	}

	return (
		<div
			ref={ref}
			data-el={el.id}
			style={{
				position: 'absolute',
				left: el.x,
				top: el.y,
				width: el.w,
				height: el.h,
				background: colors.bg,
				outline: `1px solid ${colors.line}`,
				borderRadius: 2,
				fontFamily: FONT,
				fontSize: el.fontSize,
				lineHeight: TABLE_LINE_HEIGHT,
				color: colors.text,
				...(el.rotation ? { transform: `rotate(${el.rotation}deg)` } : {}),
			}}
		>
			{rows.map((row, r) =>
				cols.map((col, c) => {
					const data = cellOf(el, row.id, col.id)
					const header = el.header && r === 0
					const fill = data.fill ?? (header ? colors.header : undefined)
					const picked = cell?.row === row.id && cell.col === col.id
					const typing = picked && editing
					return (
						<div
							key={`${row.id}:${col.id}`}
							data-cell={`${row.id}:${col.id}`}
							onPointerDown={active ? () => onPick(el.id, { row: row.id, col: col.id }) : undefined}
							style={{
								position: 'absolute',
								left: colStarts[c],
								top: rowStarts[r],
								width: colSizes[c],
								height: rowSizes[r],
								background: fill,
								borderRight: c < cols.length - 1 ? `1px solid ${colors.line}` : undefined,
								borderBottom: r < rows.length - 1 ? `1px solid ${colors.line}` : undefined,
								color: data.fill ? contrastText(data.fill) : undefined,
								fontWeight: data.bold || header ? 700 : 400,
								textAlign: data.align ?? 'left',
								padding: `${CELL_PAD.y}px ${CELL_PAD.x}px`,
								overflow: 'hidden',
								whiteSpace: 'pre-wrap',
								overflowWrap: 'anywhere',
								boxShadow: picked && active ? 'inset 0 0 0 2px var(--color-brand-600)' : undefined,
							}}
						>
							{typing ? (
								<CellEditor
									text={data.text}
									onText={(text, needed) => onCellText(el.id, { row: row.id, col: col.id }, text, needed)}
									onTab={(back) => onTab(el.id, back)}
									onEditEnd={onEditEnd}
								/>
							) : (
								withMentions(data.text)
							)}
						</div>
					)
				}),
			)}
			{active &&
				canEdit &&
				!editing &&
				colStarts
					.slice(1)
					.map((x, i) => (
						<div
							key={`c${i}`}
							data-handle="table-col"
							aria-hidden
							onPointerDown={(e) => startBorder('col', i, e)}
							style={{ position: 'absolute', left: x - 4, top: 0, width: 8, height: el.h, cursor: 'col-resize' }}
						/>
					))}
			{active &&
				canEdit &&
				!editing &&
				rowStarts
					.slice(1)
					.map((y, i) => (
						<div
							key={`r${i}`}
							data-handle="table-row"
							aria-hidden
							onPointerDown={(e) => startBorder('row', i, e)}
							style={{ position: 'absolute', top: y - 4, left: 0, height: 8, width: el.w, cursor: 'row-resize' }}
						/>
					))}
		</div>
	)
})

/** Typing in a cell; the row grows when the text needs more room. */
function CellEditor({
	text,
	onText,
	onTab,
	onEditEnd,
}: {
	text: string
	onText: (text: string, needed: number) => void
	onTab: (back: boolean) => void
	onEditEnd: () => void
}) {
	const ref = useRef<HTMLTextAreaElement>(null)
	/** Tab moves to another cell: this one goes away, and that isn't the end of typing. */
	const moving = useRef(false)
	useEffect(() => {
		const t = ref.current
		if (!t) return
		// without scrolling the board: the camera shows what's being edited
		t.focus({ preventScroll: true })
		t.setSelectionRange(t.value.length, t.value.length)
	}, [])
	const report = (t: HTMLTextAreaElement) => {
		t.style.height = 'auto'
		const needed = t.scrollHeight + CELL_PAD.y * 2 + 1
		t.style.height = '100%'
		onText(t.value, needed)
	}
	return (
		<textarea
			ref={ref}
			value={text}
			aria-label="Cell text"
			onPointerDown={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				e.stopPropagation()
				if (e.key === 'Tab') {
					e.preventDefault()
					moving.current = true
					onTab(e.shiftKey)
				} else if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
					e.preventDefault()
					onEditEnd()
				}
			}}
			onBlur={() => !moving.current && onEditEnd()}
			onChange={(e) => report(e.currentTarget)}
			style={{
				font: 'inherit',
				color: 'inherit',
				textAlign: 'inherit',
				fontWeight: 'inherit',
				width: '100%',
				height: '100%',
				background: 'transparent',
				border: 'none',
				outline: 'none',
				resize: 'none',
				padding: 0,
				overflow: 'hidden',
				whiteSpace: 'pre-wrap',
				display: 'block',
			}}
		/>
	)
}
