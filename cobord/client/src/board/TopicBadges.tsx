import { useEffect, useRef, useState } from 'react'
import { elementBounds, type ElementMap, toScreen } from './geometry'
import { dayLabel, isDueToday, isOverdue, KIND_LABEL, STATUS, type Topic } from './topics'
import type { Camera } from './types'

/** Size of the bubble, in screen pixels. */
const BUBBLE = 16

/**
 * Cards that stand for a daily topic or agreement get a border in the color of its status (red when overdue)
 * and a bubble of that color in their corner. Hovering or focusing the bubble shows the badge (kind, owner and
 * due date); clicking it, or the badge, opens the topic in the Daily panel. On touch screens the first tap
 * shows the badge and the second opens it.
 */
export function TopicBadges({
	elements,
	topics,
	camera,
	onOpen,
}: {
	elements: ElementMap
	topics: Map<number, Topic>
	camera: Camera
	onOpen: (topicId: number) => void
}) {
	/** The card whose badge is showing. */
	const [shown, setShown] = useState<string | null>(null)
	const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
	/** How the bubble was last pressed: touch screens show the badge on the first tap. */
	const pressedWith = useRef('mouse')
	const show = (id: string) => {
		if (hideTimer.current) clearTimeout(hideTimer.current)
		setShown(id)
	}
	// a moment to move from the bubble to the badge
	const hideSoon = () => {
		if (hideTimer.current) clearTimeout(hideTimer.current)
		hideTimer.current = setTimeout(() => setShown(null), 250)
	}
	useEffect(() => () => void (hideTimer.current && clearTimeout(hideTimer.current)), [])

	return (
		<>
			{[...elements.values()].map((el) => {
				if (el.type === 'connector' || !el.topic) return null
				const t = topics.get(el.topic)
				if (!t) return null
				const b = elementBounds(el, elements)
				const p = toScreen(camera, { x: b.x, y: b.y })
				const w = b.w * camera.zoom
				const h = b.h * camera.zoom
				const overdue = isOverdue(t)
				const color = overdue ? '#dc2626' : STATUS[t.status].color
				const due =
					t.dueDate && t.status !== 'done'
						? `${overdue ? 'Overdue ' : isDueToday(t) ? 'Today ' : ''}${dayLabel(t.dueDate, { month: 'short', day: 'numeric' })}`
						: null
				const label = `${KIND_LABEL[t.kind]}: ${t.title} (${overdue ? 'overdue' : STATUS[t.status].label})`
				const open = shown === el.id
				return (
					<div key={el.id}>
						<div
							aria-hidden
							className="pointer-events-none absolute rounded"
							style={{ left: p.x - 5, top: p.y - 5, width: w + 10, height: h + 10, border: `3px solid ${color}` }}
						/>
						<button
							type="button"
							data-ui
							aria-label={label}
							aria-expanded={open}
							onPointerDown={(e) => {
								e.stopPropagation()
								pressedWith.current = e.pointerType
							}}
							onPointerEnter={(e) => e.pointerType === 'mouse' && show(el.id)}
							onPointerLeave={(e) => e.pointerType === 'mouse' && hideSoon()}
							// keyboard focus shows the badge; a tap's focus comes before its click, which decides
							onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(el.id)}
							onBlur={hideSoon}
							onClick={() => {
								// touch: the first tap shows the badge, the next one opens the topic
								if (pressedWith.current !== 'mouse' && !open) return show(el.id)
								onOpen(t.id)
							}}
							className="pointer-events-auto absolute rounded-full border-2 border-white shadow dark:border-gray-900"
							style={{
								left: p.x + w + 5 - BUBBLE / 2,
								top: p.y - 5 - BUBBLE / 2,
								width: BUBBLE,
								height: BUBBLE,
								background: color,
							}}
						/>
						{open && (
							<button
								type="button"
								data-ui
								tabIndex={-1}
								title={label}
								onPointerDown={(e) => e.stopPropagation()}
								onPointerEnter={() => show(el.id)}
								onPointerLeave={hideSoon}
								onClick={() => onOpen(t.id)}
								className="pointer-events-auto absolute z-10 flex h-5 max-w-60 -translate-x-full -translate-y-full items-center gap-1 rounded-full border bg-white px-1.5 text-[11px] font-semibold whitespace-nowrap text-gray-800 shadow-sm dark:bg-gray-900 dark:text-gray-100"
								style={{ left: p.x + w + 5 + BUBBLE / 2, top: p.y - 5 - BUBBLE / 2 - 4, borderColor: color }}
							>
								<span className="size-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
								<span>{t.status === 'done' ? 'Done' : KIND_LABEL[t.kind]}</span>
								{t.ownerName && <span className="truncate font-normal text-gray-600 dark:text-gray-300">{t.ownerName}</span>}
								{due && (
									<span className={overdue ? 'text-red-600 dark:text-red-400' : 'font-normal text-gray-600 dark:text-gray-300'}>{due}</span>
								)}
							</button>
						)}
					</div>
				)
			})}
		</>
	)
}
