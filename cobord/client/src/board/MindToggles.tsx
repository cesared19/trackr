import { memo } from 'react'
import type { ElementMap } from './geometry'
import { children, descendants, isMindNode, sideOf } from './mindmap'
import type { BoardElement } from './types'

/**
 * The fold buttons of mind map nodes with children: on the node's outer side, a minus to fold its branch, or
 * how many nodes are folded away to open it again. Viewers see the count but can't fold.
 */
export const MindToggles = memo(function MindToggles({
	elements,
	drawn,
	hidden,
	canEdit,
	onToggle,
}: {
	elements: ElementMap
	drawn: BoardElement[]
	hidden: Set<string>
	canEdit: boolean
	onToggle: (id: string) => void
}) {
	const buttons = drawn.flatMap((el) => {
		if (!isMindNode(el) || el.mind.root === el.id || hidden.has(el.id)) return []
		if (!children(elements, el.id).length) return []
		const right = sideOf(elements, el) === 'right'
		const count = el.mind.collapsed ? descendants(elements, el.id).length : 0
		return [{ el, right, count }]
	})
	if (!buttons.length) return null
	return (
		<>
			{buttons.map(({ el, right, count }) => (
				<button
					key={el.id}
					type="button"
					data-ui
					disabled={!canEdit}
					aria-expanded={!el.mind!.collapsed}
					aria-label={el.mind!.collapsed ? `Show ${count} hidden ideas` : 'Fold this branch'}
					title={el.mind!.collapsed ? `Show ${count} hidden ideas` : 'Fold this branch'}
					onPointerDown={(e) => e.stopPropagation()}
					onClick={() => onToggle(el.id)}
					style={{
						position: 'absolute',
						left: right ? el.x + el.w + 6 : el.x - 6 - 22,
						top: el.y + el.h / 2 - 11,
						width: 22,
						height: 22,
						borderRadius: 11,
						border: `2px solid ${el.stroke}`,
						background: el.mind!.collapsed ? el.stroke : '#ffffff',
						color: el.mind!.collapsed ? '#ffffff' : el.stroke,
						fontSize: 11,
						fontWeight: 700,
						lineHeight: '18px',
						textAlign: 'center',
						padding: 0,
						cursor: canEdit ? 'pointer' : 'default',
						zIndex: 1,
					}}
				>
					{el.mind!.collapsed ? count : '−'}
				</button>
			))}
		</>
	)
})
