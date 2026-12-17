import {
	Bell,
	CalendarCheck,
	ListTodo,
	BellRing,
	BookOpenText,
	CircleCheck,
	FlaskConical,
	LayoutTemplate,
	ListChecks,
	LoaderCircle,
	Ticket,
	Download,
	ExternalLink,
	Frame,
	Group,
	Lock,
	LockOpen,
	Ungroup,
	AlignCenter,
	AlignLeft,
	AlignRight,
	ArrowLeftRight,
	ArrowRight,
	BringToFront,
	Bold,
	Copy,
	PenLine,
	RotateCcw,
	SendToBack,
	Spline,
	Trash2,
	BetweenHorizontalEnd,
	BetweenHorizontalStart,
	BetweenVerticalEnd,
	BetweenVerticalStart,
	Columns3,
	PanelTop,
	Rows3,
	ChevronsDownUp,
	ChevronsUpDown,
	CornerDownRight,
	Plus,
} from 'lucide-react'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { openUrl } from './media'
import { STATUS, type Topic } from './topics'
import type { BoardStore } from './store'
import { ShapeIcon } from './Toolbar'
import { type CellRef, cellOf, deleteCol, deleteRow, insertCol, insertRow, withCell } from './table'
import {
	type Align,
	type BoardElement,
	type ConnectorElement,
	FONT_SIZES,
	hasText,
	INK_COLORS,
	INK_WIDTHS,
	isFrame,
	FRAME_COLORS,
	PALETTE,
	type Route,
	SHAPES,
	type TableElement,
	STICKY_COLORS,
} from './types'
import { named } from '../lib/trackr'

interface Props {
	store: BoardStore
	selected: BoardElement[]
	anchor: { left: number; top: number; width: number; height: number }
	viewport: { w: number; h: number }
	onDelete: () => void
	onDuplicate: () => void
	/** Locks the selection, or unlocks it when all of it is locked. */
	onLock: () => void
	/** Groups the selection, when it's more than one thing. */
	onGroup?: () => void
	/** Takes the selected groups apart. */
	onUngroup?: () => void
	onEditText: () => void
	onWrapInFrame: () => void
	onExportFrame: (id: string) => void
	/** The user follows the selected element. */
	following?: boolean
	/** Follows or stops following the selected element, when one is selected. */
	onToggleFollow?: () => void
	/** Opens the publish dialog for a frame, when the project is connected to Confluence. */
	onPublishFrame?: (frameId: string) => void
	/** The SparkyTC link picker for one element, when the project is connected. */
	linkEditor?: (el: BoardElement) => ReactNode
	/** Opens the generate tests dialog for a frame, when the project is connected to SparkyTC. */
	onGenerateTests?: (frameId: string) => void
	/** Saves a frame, with what's inside, as a project template. */
	onSaveTemplate?: (frameId: string) => void
	/** Follows up the selected card in the dailies, as a new topic. */
	onTrack?: () => void
	/** The daily topic the selected card stands for, if any. */
	trackedTopic?: Topic
	onOpenTopic?: (topicId: number) => void
	/** Creates a Jira issue for a card, when the project is connected to Jira. */
	onCreateIssue?: (elementId: string) => Promise<void>
	/** A selected mind map node: whether it's the central idea, folded, and has a branch. */
	mind?: { root: boolean; collapsed: boolean; branches: boolean }
	onMindAdd?: (kind: 'child' | 'sibling') => void
	onMindToggle?: () => void
	/** The picked cell of a selected table, and how to pick another (after adding a line). */
	tableCell?: CellRef | null
	onTableCell?: (cell: CellRef) => void
}

const btn =
	'flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800'
const on = 'bg-gray-100 dark:bg-gray-800'

export function ContextToolbar({
	store,
	selected,
	anchor,
	viewport,
	onDelete,
	onDuplicate,
	onLock,
	onGroup,
	onUngroup,
	onEditText,
	onWrapInFrame,
	onExportFrame,
	linkEditor,
	onPublishFrame,
	following,
	onToggleFollow,
	onGenerateTests,
	onCreateIssue,
	onSaveTemplate,
	onTrack,
	trackedTopic,
	onOpenTopic,
	tableCell,
	onTableCell,
	mind,
	onMindAdd,
	onMindToggle,
}: Props) {
	const ref = useRef<HTMLDivElement>(null)
	const [pos, setPos] = useState({ left: 0, top: 0 })
	const [issueState, setIssueState] = useState<{ id: string; busy: boolean; error: string } | null>(null)

	useLayoutEffect(() => {
		const el = ref.current
		if (!el) return
		const w = el.offsetWidth
		const h = el.offsetHeight
		let top = anchor.top - h - 40
		if (top < 8) top = anchor.top + anchor.height + 40
		if (top + h > viewport.h - 8) top = Math.max(8, viewport.h - h - 60)
		const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - w / 2), Math.max(8, viewport.w - w - 8))
		setPos({ left, top })
	}, [anchor.left, anchor.top, anchor.width, anchor.height, viewport.w, viewport.h, selected])

	const boxes = selected.filter(hasText)
	const shapes = boxes.filter((el) => el.type === 'shape')
	const stickies = boxes.filter((el) => el.type === 'sticky')
	const connectors = selected.filter((el): el is ConnectorElement => el.type === 'connector')
	const frames = selected.filter(isFrame)
	/** Cards can be marked done and get a Jira issue. */
	const cards = boxes.filter((el) => el.type !== 'text')
	const allDone = cards.length > 0 && cards.every((el) => el.done)
	const first = <T,>(list: T[]) => list[0]

	const patch = (targets: BoardElement[], value: Record<string, unknown>) => {
		store.checkpoint()
		store.update(targets.map((el) => [el.id, value]))
		store.checkpoint()
	}

	const ids = selected.map((el) => el.id)
	const allLocked = selected.every((el) => el.locked)
	const strokes = selected.filter((el) => el.type === 'draw')
	const table = selected.length === 1 && selected[0].type === 'table' ? selected[0] : null
	const lockButton = (
		<button
			type="button"
			title={allLocked ? 'Unlock (Ctrl+Shift+L)' : "Lock: it can't be moved or edited (Ctrl+Shift+L)"}
			aria-pressed={allLocked}
			className={`${btn} ${allLocked ? on : ''}`}
			onClick={onLock}
		>
			{allLocked ? <Lock size={16} /> : <LockOpen size={16} />}
			<span className="sr-only">{allLocked ? 'Unlock' : 'Lock'}</span>
		</button>
	)

	// locked: only unlocking (and following)
	if (allLocked)
		return (
			<div
				ref={ref}
				data-ui
				onPointerDown={(e) => e.stopPropagation()}
				className="absolute z-20 flex items-center gap-0.5 rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900"
				style={pos}
			>
				{lockButton}
				<span className="px-1.5 text-xs text-gray-500">Locked</span>
				{onToggleFollow && (
					<button
						type="button"
						title={following ? 'Following: you are notified when it changes. Click to stop.' : 'Follow: be notified when it changes'}
						aria-pressed={following}
						className={`${btn} ${following ? on : ''}`}
						onClick={onToggleFollow}
					>
						{following ? <BellRing size={16} className="text-brand-600" /> : <Bell size={16} />}
						<span className="sr-only">{following ? 'Stop following' : 'Follow'}</span>
					</button>
				)}
			</div>
		)

	return (
		<div
			ref={ref}
			data-ui
			onPointerDown={(e) => e.stopPropagation()}
			className="absolute z-20 flex max-w-[calc(100%-16px)] flex-wrap items-center gap-0.5 rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900"
			style={pos}
		>
			{shapes.length > 0 && (
				<>
					<Popover label="Shape" button={<ShapeIcon kind={shapes[0].shape} size={18} />}>
						{(close) => (
							<div className="grid grid-cols-5 gap-0.5">
								{SHAPES.map((s) => (
									<button
										key={s.kind}
										type="button"
										title={s.label}
										className={btn}
										onClick={() => (patch(shapes, { shape: s.kind }), close())}
									>
										<ShapeIcon kind={s.kind} size={18} />
									</button>
								))}
							</div>
						)}
					</Popover>
					<ColorPopover label="Fill" value={shapes[0].fill} allowTransparent onPick={(fill) => patch(shapes, { fill })} />
					<ColorPopover label="Border" value={shapes[0].stroke} allowAuto onPick={(stroke) => patch(shapes, { stroke })} border />
					<Popover label="Border width" button={<span className="text-xs tabular-nums">{shapes[0].strokeWidth}px</span>}>
						{(close) => (
							<div className="flex gap-0.5">
								{[0, 1, 2, 4, 6].map((w) => (
									<button
										key={w}
										type="button"
										className={`${btn} text-xs ${shapes[0].strokeWidth === w ? on : ''}`}
										onClick={() => (patch(shapes, { strokeWidth: w }), close())}
									>
										{w === 0 ? 'None' : `${w}px`}
									</button>
								))}
							</div>
						)}
					</Popover>
					<Divider />
				</>
			)}
			{stickies.length > 0 && (
				<>
					<Popover label="Sticky color" button={<Swatch color={stickies[0].fill} />}>
						{(close) => (
							<div className="grid grid-cols-4 gap-1">
								{STICKY_COLORS.map((c) => (
									<button
										key={c}
										type="button"
										title={c}
										className="rounded p-0.5 hover:ring-2 hover:ring-gray-300"
										onClick={() => (patch(stickies, { fill: c }), close())}
									>
										<Swatch color={c} size={26} />
									</button>
								))}
							</div>
						)}
					</Popover>
					<Divider />
				</>
			)}
			{mind && (
				<>
					<button type="button" title="Add an idea under it (Tab)" className={`${btn} gap-1 text-xs`} onClick={() => onMindAdd?.('child')}>
						<CornerDownRight size={16} />
						<span>Child</span>
					</button>
					{!mind.root && (
						<button
							type="button"
							title="Add an idea next to it (Enter)"
							className={`${btn} gap-1 text-xs`}
							onClick={() => onMindAdd?.('sibling')}
						>
							<Plus size={16} />
							<span>Sibling</span>
						</button>
					)}
					{mind.branches && !mind.root && (
						<button
							type="button"
							title={mind.collapsed ? 'Show its branch' : 'Fold its branch'}
							aria-pressed={mind.collapsed}
							className={`${btn} ${mind.collapsed ? on : ''}`}
							onClick={onMindToggle}
						>
							{mind.collapsed ? <ChevronsDownUp size={16} className="rotate-90" /> : <ChevronsUpDown size={16} className="rotate-90" />}
							<span className="sr-only">{mind.collapsed ? 'Show its branch' : 'Fold its branch'}</span>
						</button>
					)}
					<Divider />
				</>
			)}
			{table && (
				<>
					<TableTools
						table={table}
						cell={tableCell ?? null}
						onCell={(cell) => onTableCell?.(cell)}
						change={(value) => patch([table], value)}
						onEditText={onEditText}
					/>
					<Divider />
				</>
			)}
			{strokes.length > 0 && (
				<>
					<Popover label="Stroke color" button={<Swatch color={strokes[0].stroke} />}>
						{(close) => (
							<div className="grid grid-cols-4 gap-1">
								{INK_COLORS.map((c) => (
									<button
										key={c}
										type="button"
										title={c === 'auto' ? 'Automatic' : c}
										className={`rounded-full p-0.5 ${strokes[0].stroke === c ? 'ring-2 ring-brand-500' : 'hover:ring-2 hover:ring-gray-300'}`}
										onClick={() => (patch(strokes, { stroke: c }), close())}
									>
										<Swatch color={c} size={22} />
									</button>
								))}
							</div>
						)}
					</Popover>
					{strokes.every((el) => !!el.highlighter === !!strokes[0].highlighter) && (
						<Popover label="Stroke width" button={<span className="text-xs tabular-nums">{strokes[0].strokeWidth}px</span>}>
							{(close) => (
								<div className="flex gap-0.5">
									{INK_WIDTHS[strokes[0].highlighter ? 'highlighter' : 'pen'].map((w) => (
										<button
											key={w}
											type="button"
											className={`${btn} text-xs ${strokes[0].strokeWidth === w ? on : ''}`}
											onClick={() => (patch(strokes, { strokeWidth: w }), close())}
										>
											{w}px
										</button>
									))}
								</div>
							)}
						</Popover>
					)}
					<Divider />
				</>
			)}
			{boxes.length > 0 && (
				<>
					<Popover
						label="Text size"
						button={
							<span className="text-xs font-semibold">
								{FONT_SIZES.find((f) => f.value === boxes[0].fontSize)?.label ?? boxes[0].fontSize}
							</span>
						}
					>
						{(close) => (
							<div className="flex gap-0.5">
								{FONT_SIZES.map((f) => (
									<button
										key={f.value}
										type="button"
										className={`${btn} text-xs font-semibold ${boxes[0].fontSize === f.value ? on : ''}`}
										onClick={() => (patch(boxes, { fontSize: f.value }), close())}
									>
										{f.label}
									</button>
								))}
							</div>
						)}
					</Popover>
					<button
						type="button"
						title="Bold"
						aria-pressed={boxes[0].bold}
						className={`${btn} ${boxes[0].bold ? on : ''}`}
						onClick={() => patch(boxes, { bold: !boxes[0].bold })}
					>
						<Bold size={16} />
					</button>
					<Popover
						label="Alignment"
						button={
							boxes[0].align === 'left' ? (
								<AlignLeft size={16} />
							) : boxes[0].align === 'right' ? (
								<AlignRight size={16} />
							) : (
								<AlignCenter size={16} />
							)
						}
					>
						{(close) => (
							<div className="flex gap-0.5">
								{(['left', 'center', 'right'] as Align[]).map((a) => (
									<button
										key={a}
										type="button"
										title={a}
										className={`${btn} ${boxes[0].align === a ? on : ''}`}
										onClick={() => (patch(boxes, { align: a }), close())}
									>
										{a === 'left' ? <AlignLeft size={16} /> : a === 'right' ? <AlignRight size={16} /> : <AlignCenter size={16} />}
									</button>
								))}
							</div>
						)}
					</Popover>
					<ColorPopover label="Text color" value={boxes[0].textColor} allowAuto text onPick={(textColor) => patch(boxes, { textColor })} />
					{selected.length === 1 && (
						<button type="button" title="Edit text (Enter)" className={btn} onClick={onEditText}>
							<PenLine size={16} />
						</button>
					)}
					<Divider />
				</>
			)}
			{connectors.length > 0 && (
				<>
					<Popover label="Line type" button={<RouteIcon route={first(connectors)!.route} />}>
						{(close) => (
							<div className="flex gap-0.5">
								{(['straight', 'elbow', 'curved'] as Route[]).map((r) => (
									<button
										key={r}
										type="button"
										title={r}
										className={`${btn} ${connectors[0].route === r ? on : ''}`}
										onClick={() => (patch(connectors, { route: r }), close())}
									>
										<RouteIcon route={r} />
									</button>
								))}
							</div>
						)}
					</Popover>
					<ColorPopover
						label="Line color"
						value={connectors[0].stroke}
						allowAuto
						border
						onPick={(stroke) => patch(connectors, { stroke })}
					/>
					<Popover label="Line width" button={<span className="text-xs tabular-nums">{connectors[0].strokeWidth}px</span>}>
						{(close) => (
							<div className="flex gap-0.5">
								{[1, 2, 3, 5].map((w) => (
									<button
										key={w}
										type="button"
										className={`${btn} text-xs ${connectors[0].strokeWidth === w ? on : ''}`}
										onClick={() => (patch(connectors, { strokeWidth: w }), close())}
									>
										{w}px
									</button>
								))}
							</div>
						)}
					</Popover>
					<button
						type="button"
						title="Dashed"
						aria-pressed={connectors[0].dash}
						className={`${btn} ${connectors[0].dash ? on : ''}`}
						onClick={() => patch(connectors, { dash: !connectors[0].dash })}
					>
						<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
							<path d="M2 9h14" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2.5" />
						</svg>
					</button>
					<button
						type="button"
						title="Arrows"
						className={btn}
						onClick={() => {
							const c = connectors[0]
							// cycle: end -> both -> none -> end
							const next =
								c.endArrow && !c.startArrow
									? { startArrow: true, endArrow: true }
									: c.endArrow
										? { startArrow: false, endArrow: false }
										: { startArrow: false, endArrow: true }
							patch(connectors, next)
						}}
					>
						{connectors[0].startArrow ? (
							<ArrowLeftRight size={16} />
						) : connectors[0].endArrow ? (
							<ArrowRight size={16} />
						) : (
							<span className="h-0.5 w-4 bg-current" />
						)}
					</button>
					{selected.length === 1 && (
						<button type="button" title="Label (Enter)" className={btn} onClick={onEditText}>
							<PenLine size={16} />
						</button>
					)}
					<Divider />
				</>
			)}
			{frames.length > 0 && (
				<>
					<ColorPopover label="Frame color" value={frames[0].fill} allowAuto frameColors onPick={(fill) => patch(frames, { fill })} />
					{selected.length === 1 && (
						<>
							<button type="button" title="Rename (Enter)" className={btn} onClick={onEditText}>
								<PenLine size={16} />
							</button>
							<button type="button" title="Download the frame as PNG" className={btn} onClick={() => onExportFrame(frames[0].id)}>
								<Download size={16} />
							</button>
							{onSaveTemplate && (
								<button type="button" title="Save as a template" className={btn} onClick={() => onSaveTemplate(frames[0].id)}>
									<LayoutTemplate size={16} />
									<span className="sr-only">Save as a template</span>
								</button>
							)}
							{onGenerateTests && (
								<button type="button" title="Generate tests from the flow" className={btn} onClick={() => onGenerateTests(frames[0].id)}>
									<ListChecks size={16} />
									<span className="sr-only">Generate tests from the flow</span>
								</button>
							)}
							{onPublishFrame && (
								<button type="button" title={named("Publish to Confluence")} className={btn} onClick={() => onPublishFrame(frames[0].id)}>
									<BookOpenText size={16} />
									<span className="sr-only">{named("Publish to Confluence")}</span>
								</button>
							)}
						</>
					)}
					<Divider />
				</>
			)}
			{selected.length > 1 && frames.length === 0 && (
				<>
					<button type="button" title="Put in a frame" aria-label="Put in a frame" className={btn} onClick={onWrapInFrame}>
						<Frame size={16} />
						<span className="ml-1 text-xs">Frame</span>
					</button>
					<Divider />
				</>
			)}
			{selected.length === 1 && selected[0].type === 'media' && openUrl(selected[0]) && (
				<>
					<a href={openUrl(selected[0])!} target="_blank" rel="noopener noreferrer" title="Open in a new tab" className={btn}>
						<ExternalLink size={16} />
						<span className="sr-only">Open in a new tab</span>
					</a>
					<Divider />
				</>
			)}
			{cards.length > 0 && (
				<>
					<button
						type="button"
						title={allDone ? 'Done. Click to mark it not done.' : 'Mark as done'}
						aria-pressed={allDone}
						className={`${btn} ${allDone ? on : ''}`}
						onClick={() => patch(cards, { done: !allDone })}
					>
						<CircleCheck size={16} className={allDone ? 'text-green-600' : ''} />
						<span className="sr-only">{allDone ? 'Mark as not done' : 'Mark as done'}</span>
					</button>
					{onCreateIssue && cards.length === 1 && !cards[0].issue && (
						<button
							type="button"
							title={issueState?.id === cards[0].id && issueState.error ? issueState.error : named("Create a Jira issue")}
							disabled={issueState?.id === cards[0].id && issueState.busy}
							className={`${btn} ${issueState?.id === cards[0].id && issueState.error ? 'text-red-600 dark:text-red-400' : ''}`}
							onClick={() => {
								const id = cards[0].id
								setIssueState({ id, busy: true, error: '' })
								onCreateIssue(id)
									.then(() => setIssueState(null))
									.catch((e: Error) => setIssueState({ id, busy: false, error: e.message }))
							}}
						>
							{issueState?.id === cards[0].id && issueState.busy ? (
								<LoaderCircle size={16} className="animate-spin" />
							) : (
								<Ticket size={16} />
							)}
							<span className="ml-1 text-xs">{named("Jira")}</span>
							<span className="sr-only">{named("Create a Jira issue")}</span>
						</button>
					)}
					{issueState?.error && issueState.id === cards[0]?.id && (
						<span role="alert" className="max-w-48 truncate px-1 text-xs text-red-600 dark:text-red-400" title={issueState.error}>
							{issueState.error}
						</span>
					)}
					<Divider />
				</>
			)}
			{linkEditor && selected.length === 1 && selected[0].type !== 'connector' && (
				<>
					<Popover
						label={named("Linked tests (SparkyTC)")}
						button={
							<span className="flex items-center gap-1">
								<FlaskConical size={16} />
								{selected[0].links?.length ? <span className="text-xs tabular-nums">{selected[0].links.length}</span> : null}
							</span>
						}
					>
						{() => linkEditor(selected[0])}
					</Popover>
					<Divider />
				</>
			)}
			{trackedTopic ? (
				<button
					type="button"
					title={`Daily ${trackedTopic.kind}: ${STATUS[trackedTopic.status].label}. Open it in the Daily panel.`}
					className={btn}
					onClick={() => onOpenTopic?.(trackedTopic.id)}
				>
					<CalendarCheck size={16} style={{ color: STATUS[trackedTopic.status].color }} />
					<span className="ml-1 text-xs">Daily</span>
				</button>
			) : (
				onTrack && (
					<button
						type="button"
						title="Track in the dailies: follow it up with an owner, a due date and notes"
						className={btn}
						onClick={onTrack}
					>
						<ListTodo size={16} />
						<span className="ml-1 text-xs">Track</span>
					</button>
				)
			)}
			{onToggleFollow && (
				<button
					type="button"
					title={following ? 'Following: you are notified when it changes. Click to stop.' : 'Follow: be notified when it changes'}
					aria-pressed={following}
					className={`${btn} ${following ? on : ''}`}
					onClick={onToggleFollow}
				>
					{following ? <BellRing size={16} className="text-brand-600" /> : <Bell size={16} />}
					<span className="sr-only">{following ? 'Stop following' : 'Follow'}</span>
				</button>
			)}
			{selected.some((el) => el.type !== 'connector' && el.type !== 'frame' && el.rotation) && (
				<button
					type="button"
					title="Straighten (rotation back to 0°)"
					className={btn}
					onClick={() =>
						patch(
							selected.filter((el) => el.type !== 'connector' && el.rotation),
							{ rotation: 0 },
						)
					}
				>
					<RotateCcw size={16} />
					<span className="sr-only">Straighten</span>
				</button>
			)}
			{onGroup && (
				<button type="button" title="Group (Ctrl+G)" className={btn} onClick={onGroup}>
					<Group size={16} />
					<span className="sr-only">Group</span>
				</button>
			)}
			{onUngroup && (
				<button type="button" title="Ungroup (Ctrl+Shift+G)" className={btn} onClick={onUngroup}>
					<Ungroup size={16} />
					<span className="sr-only">Ungroup</span>
				</button>
			)}
			{lockButton}
			<button type="button" title="Bring to front" className={btn} onClick={() => (store.checkpoint(), store.bringToFront(ids))}>
				<BringToFront size={16} />
			</button>
			<button type="button" title="Send to back" className={btn} onClick={() => (store.checkpoint(), store.sendToBack(ids))}>
				<SendToBack size={16} />
			</button>
			<button type="button" title="Duplicate (Ctrl+D)" className={btn} onClick={onDuplicate}>
				<Copy size={16} />
			</button>
			<button type="button" title="Delete (Delete)" className={`${btn} hover:text-red-600`} onClick={onDelete}>
				<Trash2 size={16} />
			</button>
		</div>
	)
}

/**
 * A table's rows, columns, header and the picked cell's look. Lines are added next to the picked cell (or at
 * the end), and the new one is picked.
 */
function TableTools({
	table,
	cell,
	onCell,
	change,
	onEditText,
}: {
	table: TableElement
	cell: CellRef | null
	onCell: (cell: CellRef) => void
	change: (value: Partial<TableElement>) => void
	onEditText: () => void
}) {
	const row = cell?.row ?? table.rows[table.rows.length - 1].id
	const col = cell?.col ?? table.cols[table.cols.length - 1].id
	const data = cell ? cellOf(table, cell.row, cell.col) : null
	const addRow = (after: boolean) => {
		const { id, ...value } = insertRow(table, row, after)
		change(value)
		onCell({ row: id, col })
	}
	const addCol = (after: boolean) => {
		const { id, ...value } = insertCol(table, col, after)
		change(value)
		onCell({ row, col: id })
	}
	const menuItem =
		'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-100 disabled:opacity-40 dark:hover:bg-gray-800'
	return (
		<>
			<Popover label="Rows" button={<Rows3 size={16} />}>
				{(close) => (
					<div className="w-44">
						<button type="button" className={menuItem} onClick={() => (addRow(false), close())}>
							<BetweenHorizontalStart size={15} /> Insert row above
						</button>
						<button type="button" className={menuItem} onClick={() => (addRow(true), close())}>
							<BetweenHorizontalEnd size={15} /> Insert row below
						</button>
						<button
							type="button"
							className={menuItem}
							disabled={table.rows.length <= 1}
							onClick={() => {
								const value = deleteRow(table, row)
								if (value) change(value)
								close()
							}}
						>
							<Trash2 size={15} /> Delete row
						</button>
					</div>
				)}
			</Popover>
			<Popover label="Columns" button={<Columns3 size={16} />}>
				{(close) => (
					<div className="w-48">
						<button type="button" className={menuItem} onClick={() => (addCol(false), close())}>
							<BetweenVerticalStart size={15} /> Insert column left
						</button>
						<button type="button" className={menuItem} onClick={() => (addCol(true), close())}>
							<BetweenVerticalEnd size={15} /> Insert column right
						</button>
						<button
							type="button"
							className={menuItem}
							disabled={table.cols.length <= 1}
							onClick={() => {
								const value = deleteCol(table, col)
								if (value) change(value)
								close()
							}}
						>
							<Trash2 size={15} /> Delete column
						</button>
					</div>
				)}
			</Popover>
			<button
				type="button"
				title="Header row"
				aria-pressed={table.header}
				className={`${btn} ${table.header ? on : ''}`}
				onClick={() => change({ header: !table.header })}
			>
				<PanelTop size={16} />
				<span className="sr-only">Header row</span>
			</button>
			<Popover
				label="Text size"
				button={
					<span className="text-xs font-semibold">{FONT_SIZES.find((f) => f.value === table.fontSize)?.label ?? table.fontSize}</span>
				}
			>
				{(close) => (
					<div className="flex gap-0.5">
						{FONT_SIZES.map((f) => (
							<button
								key={f.value}
								type="button"
								className={`${btn} text-xs font-semibold ${table.fontSize === f.value ? on : ''}`}
								onClick={() => (change({ fontSize: f.value }), close())}
							>
								{f.label}
							</button>
						))}
					</div>
				)}
			</Popover>
			{cell && data && (
				<>
					<Divider />
					<ColorPopover
						label="Cell color"
						value={data.fill ?? 'transparent'}
						allowTransparent
						onPick={(c) => change(withCell(table, cell, { fill: c === 'transparent' ? undefined : c }))}
					/>
					<button
						type="button"
						title="Bold cell"
						aria-pressed={!!data.bold}
						className={`${btn} ${data.bold ? on : ''}`}
						onClick={() => change(withCell(table, cell, { bold: !data.bold || undefined }))}
					>
						<Bold size={16} />
						<span className="sr-only">Bold cell</span>
					</button>
					<Popover
						label="Cell alignment"
						button={
							data.align === 'right' ? (
								<AlignRight size={16} />
							) : data.align === 'center' ? (
								<AlignCenter size={16} />
							) : (
								<AlignLeft size={16} />
							)
						}
					>
						{(close) => (
							<div className="flex gap-0.5">
								{(['left', 'center', 'right'] as Align[]).map((a) => (
									<button
										key={a}
										type="button"
										title={a}
										className={`${btn} ${(data.align ?? 'left') === a ? on : ''}`}
										onClick={() => (change(withCell(table, cell, { align: a === 'left' ? undefined : a })), close())}
									>
										{a === 'left' ? <AlignLeft size={16} /> : a === 'right' ? <AlignRight size={16} /> : <AlignCenter size={16} />}
									</button>
								))}
							</div>
						)}
					</Popover>
					<button type="button" title="Edit cell (Enter)" className={btn} onClick={onEditText}>
						<PenLine size={16} />
						<span className="sr-only">Edit cell</span>
					</button>
				</>
			)}
		</>
	)
}

function Divider() {
	return <span className="mx-0.5 h-6 w-px bg-gray-200 dark:bg-gray-700" />
}

function Swatch({ color, size = 18 }: { color: string; size?: number }) {
	const transparent = color === 'transparent'
	const auto = color === 'auto'
	const tonal = color === 'tonal'
	return (
		<span
			className="inline-block rounded-full border border-gray-300 dark:border-gray-600"
			style={{
				width: size,
				height: size,
				background: transparent
					? 'linear-gradient(135deg, transparent 45%, #ef4444 45%, #ef4444 55%, transparent 55%)'
					: auto
						? 'linear-gradient(135deg, #1f2937 50%, #f9fafb 50%)'
						: tonal
							? 'linear-gradient(135deg, #271d1d 50%, #fcf3f2 50%)'
							: color,
			}}
		/>
	)
}

function RouteIcon({ route }: { route: Route }) {
	if (route === 'curved') return <Spline size={16} />
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
			<path
				d={route === 'straight' ? 'M2 14L14 2' : 'M2 14H8V2H14'}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.8"
				strokeLinejoin="round"
			/>
		</svg>
	)
}

function Popover({ label, button, children }: { label: string; button: ReactNode; children: (close: () => void) => ReactNode }) {
	const [open, setOpen] = useState(false)
	const ref = useRef<HTMLDivElement>(null)
	useEffect(() => {
		if (!open) return
		const close = (e: PointerEvent) => {
			if (!ref.current?.contains(e.target as Node)) setOpen(false)
		}
		window.addEventListener('pointerdown', close)
		return () => window.removeEventListener('pointerdown', close)
	}, [open])
	return (
		<div ref={ref} className="relative">
			<button type="button" title={label} aria-expanded={open} className={`${btn} ${open ? on : ''}`} onClick={() => setOpen(!open)}>
				{button}
				<span className="sr-only">{label}</span>
			</button>
			{open && (
				<div className="absolute top-full left-0 z-30 mt-1 w-max rounded-lg border border-gray-200 bg-white p-1.5 shadow-lg dark:border-gray-700 dark:bg-gray-900">
					{children(() => setOpen(false))}
				</div>
			)}
		</div>
	)
}

function ColorPopover({
	label,
	value,
	onPick,
	allowTransparent,
	allowAuto,
	border,
	text,
	frameColors,
}: {
	label: string
	value: string
	onPick: (color: string) => void
	allowTransparent?: boolean
	allowAuto?: boolean
	border?: boolean
	text?: boolean
	/** Offer the light frame tints instead of the full palette. */
	frameColors?: boolean
}) {
	const extra = [...(allowAuto ? ['auto'] : []), ...(allowTransparent ? ['transparent'] : [])]
	const colors = frameColors ? FRAME_COLORS : [...extra, ...PALETTE]
	return (
		<Popover
			label={label}
			button={
				text ? (
					<span className="flex flex-col items-center text-xs leading-none font-bold">
						A<span className="mt-0.5 h-1 w-4 rounded-sm" style={{ background: value === 'auto' ? 'currentColor' : value }} />
					</span>
				) : border ? (
					<span
						className="inline-block size-[18px] rounded-full border-[3px]"
						style={{ borderColor: value === 'auto' ? 'currentColor' : value }}
					/>
				) : (
					<Swatch color={value} />
				)
			}
		>
			{(close) => (
				<div className="grid grid-cols-6 gap-1">
					{colors.map((c) => (
						<button
							key={c}
							type="button"
							title={c === 'auto' ? 'Automatic' : c === 'tonal' ? 'Tonal' : c === 'transparent' ? 'None' : c}
							className={`rounded-full p-0.5 ${value === c ? 'ring-2 ring-brand-500' : 'hover:ring-2 hover:ring-gray-300'}`}
							onClick={() => {
								onPick(c)
								close()
							}}
						>
							<Swatch color={c} size={22} />
						</button>
					))}
				</div>
			)}
		</Popover>
	)
}
