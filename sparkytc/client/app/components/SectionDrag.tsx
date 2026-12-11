import {
	createContext,
	useContext,
	useEffect,
	useRef,
	useState,
	type PointerEvent,
	type ReactNode,
} from 'react'
import { useFetcher } from 'react-router'
import { ErrorMessage } from '~/components/ErrorMessage'
import { ErrorResponse, TestCaseSection } from '~/models/types'
import { Route } from '~/utility/Routes'
import { sectionPath } from '~/utility/Sections'
import { canDrop, DragItem, TOP_LEVEL } from '~/utility/SectionDrop'

interface DragState {
	item: DragItem
	x: number
	y: number
	// the section (or TOP_LEVEL) under the pointer
	target?: string
	// what scrolls the page, so a long list keeps moving when the pointer is near its edge
	scroller: HTMLElement | null
}

type Notice = { type: 'moved'; text: string } | { type: 'error'; text: string }

interface SectionDragApi {
	drag: DragState | null
	// the section something was just dropped into, which its tree opens
	movedInto?: string
	notice?: Notice
	dismissNotice: () => void
	startDrag: (event: PointerEvent<HTMLElement>, item: DragItem) => void
	moveDrag: (event: PointerEvent<HTMLElement>) => void
	endDrag: (event: PointerEvent<HTMLElement>, drop: boolean) => void
	isValidTarget: (target: string) => boolean
}

const SectionDragContext = createContext<SectionDragApi | null>(null)

export function useSectionDrag() {
	const context = useContext(SectionDragContext)
	if (!context) throw new Error('SectionDragProvider is missing')
	return context
}

/** Reports how a move ended once its fetcher is done: what to say if it went well, or the error. */
function useMoveOutcome(
	fetcher: { state: string; data?: ErrorResponse | { ok: true } },
	pendingText: { current?: string },
	setNotice: (notice: Notice) => void,
) {
	useEffect(() => {
		if (fetcher.state !== 'idle' || !fetcher.data || !pendingText.current) {
			return
		}
		const text = pendingText.current
		pendingText.current = undefined
		setNotice(
			'message' in fetcher.data
				? { type: 'error', text: fetcher.data.message }
				: { type: 'moved', text },
		)
		// the notice is set once per finished move
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [fetcher.state, fetcher.data])
}

function scrollParent(element: HTMLElement): HTMLElement | null {
	let current = element.parentElement
	while (current) {
		const { overflowY } = getComputedStyle(current)
		if (
			(overflowY === 'auto' || overflowY === 'scroll') &&
			current.scrollHeight > current.clientHeight
		) {
			return current
		}
		current = current.parentElement
	}
	return null
}

function targetAt(x: number, y: number) {
	for (const element of document.elementsFromPoint(x, y)) {
		const target = element.closest<HTMLElement>('[data-drop-section]')
		if (target) return target.dataset.dropSection
	}
	return undefined
}

/**
 * Moves test cases and sections by dragging them onto a section of the suites sidebar. It uses pointer events, so
 * it works with a mouse and with a finger, and shares the drag between the list and the tree.
 */
export function SectionDragProvider({
	sections,
	children,
}: {
	sections: TestCaseSection[]
	children: ReactNode
}) {
	const [drag, setDrag] = useState<DragState | null>(null)
	const dragRef = useRef<DragState | null>(null)
	const [notice, setNotice] = useState<Notice>()
	const [movedInto, setMovedInto] = useState<string>()
	const sectionFetcher = useFetcher<ErrorResponse | { ok: true }>()
	const bulkFetcher = useFetcher<ErrorResponse | { ok: true }>()
	// what to say when the move that is under way ends well
	const pendingText = useRef<string>()

	const update = (next: DragState | null) => {
		dragRef.current = next
		setDrag(next)
	}

	// a move that ended: say how it went
	useMoveOutcome(sectionFetcher, pendingText, setNotice)
	useMoveOutcome(bulkFetcher, pendingText, setNotice)

	// the notice of a move goes away by itself
	useEffect(() => {
		if (notice?.type !== 'moved') return
		const timer = setTimeout(() => setNotice(undefined), 6000)
		return () => clearTimeout(timer)
	}, [notice])

	// Escape cancels, and nothing is selected or scrolled by accident while dragging
	useEffect(() => {
		if (!drag) return
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') update(null)
		}
		window.addEventListener('keydown', onKeyDown)
		const previous = document.body.style.userSelect
		document.body.style.userSelect = 'none'
		return () => {
			window.removeEventListener('keydown', onKeyDown)
			document.body.style.userSelect = previous
		}
		// the drag only matters here while it exists
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [drag !== null])

	const isValidTarget = (target: string) =>
		!!dragRef.current && canDrop(sections, dragRef.current.item, target)

	const perform = (item: DragItem, target: string) => {
		setNotice(undefined)
		const where =
			target === TOP_LEVEL
				? 'to the top level, as a suite'
				: `into ${sectionPath(sections, target)}`
		if (item.kind === 'section') {
			const section = sections.find((s) => s.sectionID === item.sectionID)
			if (!section) return
			pendingText.current = `Moved ${section.name} ${where}`
			sectionFetcher.submit(
				{
					intent: 'update',
					sectionID: section.sectionID,
					name: section.name,
					parentID: target === TOP_LEVEL ? null : target,
				},
				{ method: 'post', action: Route.sections, encType: 'application/json' },
			)
		} else {
			const count = item.testCaseIDs.length
			pendingText.current = `Moved ${
				count === 1 ? item.label : `${count} test cases`
			} to ${sectionPath(sections, target)}`
			bulkFetcher.submit(
				JSON.stringify({
					intent: 'edit',
					testCaseIDs: item.testCaseIDs,
					sectionID: target,
				}),
				{ method: 'post', action: Route.bulkEdit, encType: 'application/json' },
			)
		}
		if (target !== TOP_LEVEL) setMovedInto(target)
	}

	const api: SectionDragApi = {
		drag,
		movedInto,
		notice,
		dismissNotice: () => setNotice(undefined),
		isValidTarget,
		startDrag: (event, item) => {
			if (event.pointerType === 'mouse' && event.button !== 0) return
			event.preventDefault()
			event.stopPropagation()
			event.currentTarget.setPointerCapture(event.pointerId)
			update({
				item,
				x: event.clientX,
				y: event.clientY,
				scroller: scrollParent(event.currentTarget),
			})
		},
		moveDrag: (event) => {
			const current = dragRef.current
			if (!current) return
			// near the top or bottom of what scrolls, it keeps going
			const box = current.scroller?.getBoundingClientRect()
			const top = Math.max(box?.top ?? 0, 0)
			const bottom = Math.min(box?.bottom ?? innerHeight, innerHeight)
			if (current.scroller) {
				if (event.clientY < top + 48) current.scroller.scrollBy(0, -14)
				else if (event.clientY > bottom - 48) current.scroller.scrollBy(0, 14)
			}
			update({
				...current,
				x: event.clientX,
				y: event.clientY,
				target: targetAt(event.clientX, event.clientY),
			})
		},
		endDrag: (event, drop) => {
			const current = dragRef.current
			update(null)
			if (!current) return
			// the pointer may have moved since the last move event
			const target = drop ? targetAt(event.clientX, event.clientY) : undefined
			if (target && canDrop(sections, current.item, target)) {
				perform(current.item, target)
			}
		},
	}

	return (
		<SectionDragContext.Provider value={api}>
			{children}
			{drag && (
				<div
					aria-hidden="true"
					className="pointer-events-none fixed z-50 max-w-xs truncate rounded-md bg-brand-600 px-2 py-1 text-xs font-medium text-white shadow-lg"
					style={{ left: drag.x + 14, top: drag.y + 14 }}
				>
					{drag.item.kind === 'cases' && drag.item.testCaseIDs.length > 1
						? `${drag.item.testCaseIDs.length} test cases`
						: drag.item.label}
				</div>
			)}
		</SectionDragContext.Provider>
	)
}

/** How the last move went, as a message for screen readers too. */
export function SectionDragNotice() {
	const { notice, dismissNotice } = useSectionDrag()
	if (!notice)
		return <p role="status" aria-label="Last move" className="sr-only" />
	if (notice.type === 'error') {
		return (
			<div role="alert">
				<ErrorMessage message={notice.text} />
			</div>
		)
	}
	return (
		<p
			role="status"
			aria-label="Last move"
			className="flex items-center justify-between gap-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800"
		>
			{notice.text}
			<button
				type="button"
				onClick={dismissNotice}
				aria-label="Dismiss"
				className="rounded px-1 text-green-800 hover:bg-green-100"
			>
				×
			</button>
		</p>
	)
}

/** The grip to drag a test case or a section by. */
export function DragHandle({
	item,
	className = '',
}: {
	// read when the drag starts, so it knows the current selection
	item: () => DragItem
	className?: string
}) {
	const { startDrag, moveDrag, endDrag } = useSectionDrag()
	return (
		// the keyboard and screen readers move things with the Move actions, so the grip is only for pointers
		<span
			aria-hidden="true"
			title="Drag to move"
			data-drag-handle=""
			data-drag-label={item().label}
			onPointerDown={(event) => startDrag(event, item())}
			onPointerMove={moveDrag}
			onPointerUp={(event) => endDrag(event, true)}
			onPointerCancel={(event) => endDrag(event, false)}
			onClick={(event) => event.stopPropagation()}
			className={`inline-flex cursor-grab touch-none select-none items-center justify-center text-gray-400 hover:text-gray-700 active:cursor-grabbing ${className}`}
		>
			⠿
		</span>
	)
}
