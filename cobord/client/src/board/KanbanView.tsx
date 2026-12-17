import { CalendarCheck, Columns3, Filter, LoaderCircle, Plus, RefreshCw, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
	CATEGORY_COLOR,
	columnOf,
	initials,
	type KanbanData,
	type KanbanIssue,
	kanbanApi,
	PRIORITY_COLOR,
	personColor,
	type Transition,
	useKanban,
	useKanbanEnv,
} from './kanban'
import { MEDIA_HEADER } from './media'
import type { MediaElement } from './types'
import { named } from '../lib/trackr'

interface Drag {
	key: string
	pointerId: number
	startX: number
	startY: number
	x: number
	y: number
	moving: boolean
	over: number | null
}

/**
 * A Jira board as a Kanban block: the board's columns with the issues of its active sprint (scrum) or the board's
 * (kanban), read through co-bord. Selected, editors drag cards between columns (a Jira transition), add issues to a
 * column and open an issue to assign, comment or move it. Clicks on a card open it for everyone.
 */
export function KanbanView({ el, frame, active, dark }: { el: MediaElement; frame: React.CSSProperties; active: boolean; dark: boolean }) {
	const env = useKanbanEnv()
	const { data, error, loading, reload, setData } = useKanban(env?.boardId ?? '', el.id, env?.provider ?? null, el.jql, !!env)
	const [problem, setProblem] = useState('')
	const [choosing, setChoosing] = useState<{ issue: KanbanIssue; column: string; options: Transition[]; before: KanbanData } | null>(null)
	const [drag, setDrag] = useState<Drag | null>(null)
	const dragRef = useRef<Drag | null>(null)
	const [filterOpen, setFilterOpen] = useState(false)
	const canEdit = !!env?.canEdit

	/** Shows the issue in its new column right away; Jira decides, and the card goes back if it says no. */
	async function moveTo(issue: KanbanIssue, columnIndex: number, transitionId?: string, before = data) {
		if (!env || !before) return
		const column = before.columns[columnIndex]
		if (!column) return
		const target = column.statuses[0]
		setData({
			...before,
			issues: before.issues.map((i) =>
				i.key === issue.key ? { ...i, statusId: target.id, status: target.name, category: target.category } : i,
			),
		})
		setProblem('')
		try {
			const r = await kanbanApi(env.boardId, el.id).move(issue.key, column.name, transitionId)
			if (r.choose) setChoosing({ issue, column: column.name, options: r.choose, before })
			else if (r.status) {
				const s = r.status
				setData({
					...before,
					issues: before.issues.map((i) => (i.key === issue.key ? { ...i, statusId: s.id, status: s.name, category: s.category } : i)),
				})
			}
		} catch (e) {
			setData(before)
			setProblem(`${issue.key}: ${(e as Error).message}`)
		}
	}

	const onCardDown = (e: React.PointerEvent, issue: KanbanIssue) => {
		if (e.button !== 0) return
		e.stopPropagation()
		const d: Drag = {
			key: issue.key,
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			x: e.clientX,
			y: e.clientY,
			moving: false,
			over: null,
		}
		dragRef.current = d
		;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
	}
	const onCardMove = (e: React.PointerEvent) => {
		const d = dragRef.current
		if (!d || d.pointerId !== e.pointerId || !canEdit) return
		const moving = d.moving || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 5
		if (!moving) return
		const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(`[data-kanban="${el.id}"] [data-column]`)
		const next = { ...d, x: e.clientX, y: e.clientY, moving, over: hit ? Number(hit.dataset.column) : null }
		dragRef.current = next
		setDrag(next)
	}
	const onCardUp = (e: React.PointerEvent, issue: KanbanIssue) => {
		const d = dragRef.current
		dragRef.current = null
		setDrag(null)
		if (!d || d.pointerId !== e.pointerId) return
		if (!d.moving) return env?.openIssue(el.id, issue.key)
		if (data && d.over !== null && d.over !== columnOf(data, issue)) void moveTo(issue, d.over)
	}

	const header = (
		<div
			style={{ height: MEDIA_HEADER, fontSize: 13 }}
			className="flex shrink-0 cursor-move items-center gap-2 border-b border-gray-200 bg-[#e9f2ff] px-2.5 dark:border-gray-700 dark:bg-[#1c2b41]"
		>
			<Columns3 size={15} className="shrink-0 text-[#0c66e4] dark:text-[#579dff]" />
			<span className="min-w-0 flex-1 truncate">
				<span className="font-medium">{data?.board.name ?? el.name}</span>
				{data?.sprint && (
					<span className="text-gray-600 dark:text-gray-300">
						{' · '}
						{data.sprint.name}
						{data.sprint.endDate
							? `, ends ${new Date(data.sprint.endDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
							: ''}
					</span>
				)}
				{el.jql && <span className="text-gray-500"> · filtered</span>}
			</span>
			{active && canEdit && (
				<button
					type="button"
					aria-pressed={filterOpen}
					title="Filter with JQL"
					onPointerDown={(e) => e.stopPropagation()}
					onClick={() => setFilterOpen(!filterOpen)}
					className={`rounded p-1 ${el.jql ? 'text-[#0c66e4] dark:text-[#579dff]' : 'text-gray-500'} hover:bg-white/60 dark:hover:bg-gray-700`}
				>
					<Filter size={14} />
					<span className="sr-only">Filter with JQL</span>
				</button>
			)}
			{active && (
				<button
					type="button"
					title={named("Reload from Jira")}
					onPointerDown={(e) => e.stopPropagation()}
					onClick={() => void reload(true)}
					className="rounded p-1 text-gray-500 hover:bg-white/60 hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-white"
				>
					<RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
					<span className="sr-only">{named("Reload from Jira")}</span>
				</button>
			)}
		</div>
	)

	let body: React.ReactNode
	if (!env) body = <Note text={named("Sign in to co-bord to see this Jira board.")} />
	else if (!data && error) body = <Note text={error} error />
	else if (!data)
		body = (
			<p className="flex h-full items-center justify-center gap-2 text-sm text-gray-500">
				<LoaderCircle size={16} className="animate-spin" /> {named("Loading from Jira…")}
			</p>
		)
	else if (data.noActiveSprint) body = <Note text={named(`${data.board.name} has no active sprint. Start one in Jira to see it here.`)} />
	else
		body = (
			<Columns
				el={el}
				data={data}
				canEdit={canEdit}
				active={active}
				dark={dark}
				drag={drag}
				onDown={onCardDown}
				onMove={onCardMove}
				onUp={onCardUp}
			/>
		)

	const dragged = drag?.moving ? data?.issues.find((i) => i.key === drag.key) : null
	return (
		<div data-el={el.id} data-kanban={el.id} style={frame} className="flex flex-col text-gray-800 dark:text-gray-100">
			{header}
			{filterOpen && active && canEdit && (
				<JqlEditor
					initial={el.jql ?? ''}
					onSave={(jql) => {
						env?.setJql(el.id, jql)
						setFilterOpen(false)
					}}
					onCancel={() => setFilterOpen(false)}
				/>
			)}
			<div
				data-interactive={active ? '' : undefined}
				className="relative min-h-0 flex-1"
				style={{ pointerEvents: active ? 'auto' : 'none', background: dark ? '#111827' : '#f7f8f9' }}
			>
				{body}
				{data?.truncated && (
					<p className="absolute right-2 bottom-1 text-[11px] text-gray-500">Showing the first {data.issues.length} issues</p>
				)}
				{(problem || (data && error)) && (
					<p
						role="alert"
						className="absolute inset-x-2 bottom-2 flex items-start gap-2 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700 shadow dark:bg-red-900/60 dark:text-red-200"
					>
						<span className="min-w-0 flex-1">{problem || error}</span>
						<button type="button" onClick={() => setProblem('')} aria-label="Dismiss" className="shrink-0">
							<X size={13} />
						</button>
					</p>
				)}
				{choosing && (
					<div className="absolute inset-0 flex items-center justify-center bg-black/30 p-3">
						<div role="dialog" aria-label="Choose a transition" className="w-72 rounded-lg bg-white p-3 text-sm shadow-xl dark:bg-gray-800">
							<p className="font-medium">
								Move {choosing.issue.key} to {choosing.column} as
							</p>
							<div className="mt-2 flex flex-col gap-1.5">
								{choosing.options.map((t) => (
									<button
										key={t.id}
										type="button"
										onClick={() => {
											const c = choosing
											setChoosing(null)
											void moveTo(
												c.issue,
												c.before.columns.findIndex((x) => x.name === c.column),
												t.id,
												c.before,
											)
										}}
										className="flex items-center justify-between gap-2 rounded-md border border-gray-200 px-2.5 py-1.5 text-left hover:border-brand-500 hover:bg-brand-50 dark:border-gray-600 dark:hover:bg-brand-900/20"
									>
										<span>{t.to.name}</span>
										<span className="text-xs text-gray-500">{t.name}</span>
									</button>
								))}
							</div>
							<button
								type="button"
								onClick={() => {
									setData(choosing.before)
									setChoosing(null)
								}}
								className="mt-2 w-full rounded-md px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
							>
								Cancel
							</button>
						</div>
					</div>
				)}
			</div>
			{dragged &&
				createPortal(
					<div
						className="pointer-events-none fixed z-50 w-56 rotate-2 rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs shadow-xl dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
						style={{ left: drag!.x + 8, top: drag!.y + 8 }}
					>
						<span className="font-semibold text-[#0c66e4] dark:text-[#579dff]">{dragged.key}</span> {dragged.summary}
					</div>,
					document.body,
				)}
		</div>
	)
}

function Note({ text, error }: { text: string; error?: boolean }) {
	return (
		<p
			className={`flex h-full items-center justify-center p-4 text-center text-sm ${error ? 'text-red-600 dark:text-red-400' : 'text-gray-500'}`}
		>
			{text}
		</p>
	)
}

function JqlEditor({ initial, onSave, onCancel }: { initial: string; onSave: (jql: string) => void; onCancel: () => void }) {
	const [jql, setJql] = useState(initial)
	return (
		<form
			onPointerDown={(e) => e.stopPropagation()}
			onSubmit={(e) => {
				e.preventDefault()
				onSave(jql.trim())
			}}
			className="flex shrink-0 items-center gap-1.5 border-b border-gray-200 bg-white px-2 py-1.5 dark:border-gray-700 dark:bg-gray-900"
		>
			<input
				aria-label="JQL filter"
				value={jql}
				autoFocus
				onChange={(e) => setJql(e.target.value)}
				onKeyDown={(e) => e.key === 'Escape' && onCancel()}
				placeholder='JQL, like assignee = currentUser() or labels = "lift"'
				className="min-w-0 flex-1 rounded border border-gray-300 bg-white px-2 py-1 font-mono text-xs focus:border-brand-600 focus:outline-none dark:border-gray-600 dark:bg-gray-800"
			/>
			<button type="submit" className="rounded bg-brand-600 px-2 py-1 text-xs font-medium text-white hover:bg-brand-700">
				Apply
			</button>
			{initial && (
				<button
					type="button"
					onClick={() => onSave('')}
					className="rounded px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
				>
					Clear
				</button>
			)}
		</form>
	)
}

function Columns({
	el,
	data,
	canEdit,
	active,
	dark,
	drag,
	onDown,
	onMove,
	onUp,
}: {
	el: MediaElement
	data: KanbanData
	canEdit: boolean
	active: boolean
	dark: boolean
	drag: Drag | null
	onDown: (e: React.PointerEvent, issue: KanbanIssue) => void
	onMove: (e: React.PointerEvent) => void
	onUp: (e: React.PointerEvent, issue: KanbanIssue) => void
}) {
	const env = useKanbanEnv()
	const byColumn = data.columns.map(() => [] as KanbanIssue[])
	for (const issue of data.issues) {
		const c = columnOf(data, issue)
		if (c >= 0) byColumn[c].push(issue)
	}
	return (
		<div className="flex h-full gap-2 overflow-x-auto p-2" data-scroll>
			{data.columns.map((column, i) => {
				const over = drag?.moving && drag.over === i
				return (
					<section
						key={column.name}
						data-column={i}
						aria-label={column.name}
						className={`flex min-w-[150px] flex-1 flex-col rounded-md ${over ? 'ring-2 ring-[#0c66e4]' : ''}`}
						style={{ background: dark ? '#1f2937' : '#eef0f3' }}
					>
						<div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-1.5">
							<h4 className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-gray-600 uppercase dark:text-gray-300">
								{column.name} <span className="font-normal text-gray-500">{byColumn[i].length}</span>
							</h4>
							{active && canEdit && (
								<button
									type="button"
									title={`Create an issue in ${column.name}`}
									onClick={() => env?.createIn(el.id, column.name)}
									className="rounded p-0.5 text-gray-500 hover:bg-white hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-white"
								>
									<Plus size={14} />
									<span className="sr-only">Create an issue in {column.name}</span>
								</button>
							)}
						</div>
						<ol data-scroll className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-1.5 pb-1.5">
							{byColumn[i].map((issue) => (
								<Card
									key={issue.key}
									elementId={el.id}
									issue={issue}
									dark={dark}
									tracked={!!env?.trackedKeys.has(issue.key)}
									dragging={!!drag?.moving && drag.key === issue.key}
									draggable={canEdit}
									onDown={onDown}
									onMove={onMove}
									onUp={onUp}
								/>
							))}
						</ol>
					</section>
				)
			})}
		</div>
	)
}

function Card({
	elementId,
	issue,
	dark,
	tracked,
	dragging,
	draggable,
	onDown,
	onMove,
	onUp,
}: {
	elementId: string
	issue: KanbanIssue
	dark: boolean
	tracked: boolean
	dragging: boolean
	draggable: boolean
	onDown: (e: React.PointerEvent, issue: KanbanIssue) => void
	onMove: (e: React.PointerEvent) => void
	onUp: (e: React.PointerEvent, issue: KanbanIssue) => void
}) {
	const env = useKanbanEnv()
	const cat = CATEGORY_COLOR[issue.category] ?? CATEGORY_COLOR.new
	return (
		<li
			data-issue={issue.key}
			tabIndex={0}
			role="button"
			aria-label={`${issue.key} ${issue.summary}`}
			onPointerDown={(e) => onDown(e, issue)}
			onPointerMove={onMove}
			onPointerUp={(e) => onUp(e, issue)}
			onPointerCancel={(e) => onUp(e, issue)}
			onKeyDown={(e) => {
				if (e.key === 'Enter') env?.openIssue(elementId, issue.key)
			}}
			className={`rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs shadow-sm select-none dark:border-gray-700 dark:bg-gray-900 ${draggable ? 'cursor-grab' : 'cursor-pointer'} ${dragging ? 'opacity-40' : 'hover:border-[#0c66e4]'}`}
			style={{ touchAction: 'none' }}
		>
			<p className="line-clamp-3 leading-snug">{issue.summary}</p>
			<div className="mt-1.5 flex items-center gap-1.5">
				<span
					className={`font-semibold ${issue.category === 'done' ? 'text-gray-400 line-through' : 'text-[#0c66e4] dark:text-[#579dff]'}`}
				>
					{issue.key}
				</span>
				{issue.type && <span className="truncate text-[10px] text-gray-500">{issue.type}</span>}
				{tracked && (
					<span title="Followed up in the daily" className="text-brand-600 dark:text-brand-300">
						<CalendarCheck size={12} />
					</span>
				)}
				<span className="flex-1" />
				{issue.priority && (
					<span
						title={`Priority: ${issue.priority}`}
						className="h-2 w-2 shrink-0 rounded-full"
						style={{ background: PRIORITY_COLOR[issue.priority] ?? '#9ca3af' }}
					/>
				)}
				<span
					className="max-w-[90px] truncate rounded px-1 py-px text-[10px] font-medium"
					style={{ background: dark ? cat.darkBg : cat.bg, color: dark ? cat.darkFg : cat.fg }}
				>
					{issue.status}
				</span>
				{issue.assignee ? (
					<span
						title={issue.assignee.name}
						className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
						style={{ background: personColor(issue.assignee.name) }}
					>
						{initials(issue.assignee.name)}
					</span>
				) : (
					<span title="Unassigned" className="h-5 w-5 shrink-0 rounded-full border border-dashed border-gray-400" />
				)}
			</div>
		</li>
	)
}
