import { newId } from '../lib/id'
import type { ElementMap } from './geometry'
import type { BoardElement, ConnectorElement, MindInfo, ShapeElement } from './types'

/**
 * Mind maps are rounded shapes with `mind` (their map, parent, order and side) joined by curved connectors with
 * `mind` (the map's root). Their places are worked out here: the root stays where it is and its branches go to
 * the right and to the left, each child to the side of its parent, siblings stacked in order.
 */

export type MindNode = ShapeElement & { mind: MindInfo }
export type MindEdge = ConnectorElement & { mind: string }

export const isMindNode = (el: BoardElement | undefined | null): el is MindNode => el?.type === 'shape' && !!el.mind
export const isMindEdge = (el: BoardElement | undefined | null): el is MindEdge => el?.type === 'connector' && !!el.mind

/** Space between a parent and its children, and between siblings. */
const GAP_X = 64
const GAP_Y = 18

/** The branches' colors, one per child of the root, in turn. */
export const BRANCH_COLORS = ['#3b82f6', '#22c55e', '#f97316', '#a855f7', '#ec4899', '#14b8a6', '#eab308', '#ef4444']

/** A light tint of a branch color for its first nodes. */
const TINTS: Record<string, string> = {
	'#3b82f6': '#dbeafe',
	'#22c55e': '#dcfce7',
	'#f97316': '#ffedd5',
	'#a855f7': '#f3e8ff',
	'#ec4899': '#fce7f3',
	'#14b8a6': '#ccfbf1',
	'#eab308': '#fef9c3',
	'#ef4444': '#fee2e2',
}

const textStyle = (fontSize: number, bold: boolean, textColor = '#1f2937') => ({
	fontSize,
	bold,
	align: 'center' as const,
	textColor,
})

/** The central idea of a new map, at `at` (its center). */
export function newMindMap(at: { x: number; y: number }, text = 'Central idea'): MindNode {
	const id = newId()
	return {
		id,
		z: 0,
		type: 'shape',
		shape: 'rounded',
		x: Math.round(at.x - 120),
		y: Math.round(at.y - 38),
		w: 240,
		h: 76,
		fill: '#c01c37',
		stroke: '#c01c37',
		strokeWidth: 2,
		text,
		...textStyle(22, true, '#ffffff'),
		mind: { root: id, order: 0 },
	}
}

/**
 * Each node's children and each node's edge, worked out once per version of the board (the element maps are
 * new on every change), so laying out or drawing a big map doesn't look through the whole board per node.
 * A map changed in place keeps its old index: make a new map instead (see withPatches).
 */
interface MindIndex {
	children: Map<string, MindNode[]>
	edges: Map<string, MindEdge>
	any: boolean
}
const indexes = new WeakMap<ElementMap, MindIndex>()
function indexOf(elements: ElementMap): MindIndex {
	let index = indexes.get(elements)
	if (index) return index
	index = { children: new Map(), edges: new Map(), any: false }
	for (const el of elements.values()) {
		if (isMindNode(el)) {
			index.any = true
			if (!el.mind.parent) continue
			const list = index.children.get(el.mind.parent)
			if (list) list.push(el)
			else index.children.set(el.mind.parent, [el])
		} else if (isMindEdge(el) && el.to.id) index.edges.set(el.to.id, el)
	}
	for (const list of index.children.values()) list.sort((a, b) => a.mind.order - b.mind.order)
	indexes.set(elements, index)
	return index
}

export function children(elements: ElementMap, id: string): MindNode[] {
	return indexOf(elements).children.get(id) ?? []
}

/** A node's children, their children and so on. */
export function descendants(elements: ElementMap, id: string): MindNode[] {
	const out: MindNode[] = []
	const walk = (parent: string) => {
		for (const c of children(elements, parent)) {
			out.push(c)
			walk(c.id)
		}
	}
	walk(id)
	return out
}

/** The side of the root a node is on: its first-level ancestor's. */
export function sideOf(elements: ElementMap, node: MindNode): 'left' | 'right' {
	let n: MindNode | undefined = node
	while (n && n.mind.parent && n.mind.parent !== n.mind.root) {
		const parent = elements.get(n.mind.parent)
		n = isMindNode(parent) ? parent : undefined
	}
	return n?.mind.side ?? 'right'
}

const depthOf = (elements: ElementMap, node: MindNode) => {
	let depth = 0
	let n: MindNode | undefined = node
	while (n?.mind.parent) {
		depth++
		const parent = elements.get(n.mind.parent)
		n = isMindNode(parent) ? parent : undefined
	}
	return depth
}

/** The edge that joins a node to its parent. */
export const edgeTo = (elements: ElementMap, id: string): MindEdge | undefined => indexOf(elements).edges.get(id)

/** A new child of `parentId` (last of its siblings) and the edge to it. */
export function newChild(elements: ElementMap, parentId: string, after?: string): [MindNode, MindEdge] | null {
	const parent = elements.get(parentId)
	if (!isMindNode(parent)) return null
	const siblings = children(elements, parentId)
	const index = after ? siblings.findIndex((s) => s.id === after) : -1
	const order =
		index >= 0
			? index + 1 < siblings.length
				? (siblings[index].mind.order + siblings[index + 1].mind.order) / 2
				: siblings[index].mind.order + 1
			: (siblings.at(-1)?.mind.order ?? -1) + 1
	const isRoot = parent.mind.root === parent.id
	let side: 'left' | 'right' | undefined
	let color: string
	if (isRoot) {
		const right = siblings.filter((s) => (s.mind.side ?? 'right') === 'right').length
		const left = siblings.length - right
		side = after ? (siblings[index]?.mind.side ?? 'right') : right <= left ? 'right' : 'left'
		color = BRANCH_COLORS[siblings.length % BRANCH_COLORS.length]
	} else color = parent.stroke
	const depth = depthOf(elements, parent) + 1
	const id = newId()
	const node: MindNode = {
		id,
		z: 0,
		type: 'shape',
		shape: 'rounded',
		x: parent.x,
		y: parent.y,
		w: depth === 1 ? 190 : 170,
		h: depth === 1 ? 56 : 46,
		fill: depth === 1 ? (TINTS[color] ?? '#ffffff') : '#ffffff',
		stroke: color,
		strokeWidth: 2,
		text: '',
		...textStyle(depth === 1 ? 17 : 15, depth === 1),
		mind: { root: parent.mind.root, parent: parentId, order, ...(side ? { side } : {}) },
	}
	const edge: MindEdge = {
		id: newId(),
		z: 0,
		type: 'connector',
		from: { id: parentId, x: parent.x, y: parent.y },
		to: { id, x: parent.x, y: parent.y },
		route: 'curved',
		stroke: color,
		strokeWidth: depth === 1 ? 3 : 2,
		dash: false,
		startArrow: false,
		endArrow: false,
		label: '',
		mind: parent.mind.root,
	}
	return [node, edge]
}

/** Nodes and edges hidden inside collapsed nodes: not drawn, found or selected. */
export function hiddenByCollapse(elements: ElementMap): Set<string> {
	const hidden = new Set<string>()
	if (!indexOf(elements).any) return hidden
	for (const el of elements.values()) {
		if (!isMindNode(el) || !el.mind.collapsed) continue
		for (const d of descendants(elements, el.id)) hidden.add(d.id)
	}
	const { edges } = indexOf(elements)
	for (const id of [...hidden]) {
		const edge = edges.get(id)
		if (edge) hidden.add(edge.id)
	}
	return hidden
}

/**
 * Where everything in the map goes, from the root's place: each child to the side of its parent, siblings
 * stacked around the parent's middle, each taking the room its own branch needs. Edges leave the parent's
 * outer side and reach the child's inner one.
 */
export function layoutMindMap(elements: ElementMap, rootId: string): [string, Partial<BoardElement>][] {
	const root = elements.get(rootId)
	if (!isMindNode(root)) return []
	const patches: [string, Partial<BoardElement>][] = []
	const heights = new Map<string, number>()
	const height = (n: MindNode): number => {
		const cached = heights.get(n.id)
		if (cached !== undefined) return cached
		const kids = n.mind.collapsed ? [] : children(elements, n.id)
		const sum = kids.reduce((s, k) => s + height(k), 0) + GAP_Y * Math.max(0, kids.length - 1)
		const h = Math.max(n.h, sum)
		heights.set(n.id, h)
		return h
	}
	const { edges } = indexOf(elements)

	const place = (parent: { id: string; x: number; y: number; w: number; h: number }, kids: MindNode[], side: 'left' | 'right') => {
		const total = kids.reduce((s, k) => s + height(k), 0) + GAP_Y * Math.max(0, kids.length - 1)
		let y = parent.y + parent.h / 2 - total / 2
		for (const k of kids) {
			const kh = height(k)
			const x = side === 'right' ? parent.x + parent.w + GAP_X : parent.x - GAP_X - k.w
			const pos = { x: Math.round(x), y: Math.round(y + kh / 2 - k.h / 2) }
			if (pos.x !== k.x || pos.y !== k.y) patches.push([k.id, pos])
			const edge = edges.get(k.id)
			if (edge) {
				const from = { id: parent.id, x: 0, y: 0, side: side === 'right' ? ('right' as const) : ('left' as const) }
				const to = { id: k.id, x: 0, y: 0, side: side === 'right' ? ('left' as const) : ('right' as const) }
				if (edge.from.id !== parent.id || edge.from.side !== from.side || edge.to.side !== to.side)
					patches.push([edge.id, { from, to } as Partial<ConnectorElement>])
			}
			if (!k.mind.collapsed) place({ ...k, ...pos }, children(elements, k.id), side)
			y += kh + GAP_Y
		}
	}
	const first = children(elements, root.id)
	place(
		root,
		first.filter((k) => (k.mind.side ?? 'right') === 'right'),
		'right',
	)
	place(
		root,
		first.filter((k) => k.mind.side === 'left'),
		'left',
	)
	return patches
}

/** The roots of the maps these elements belong to. */
export const rootsOf = (elements: ElementMap, ids: Iterable<string>) => {
	const roots = new Set<string>()
	for (const id of ids) {
		const el = elements.get(id)
		if (isMindNode(el)) roots.add(el.mind.root)
		else if (isMindEdge(el)) roots.add(el.mind)
	}
	return roots
}

/** What goes with these when they're deleted: the branches under mind map nodes, and the edges to them. */
export function withBranches(elements: ElementMap, ids: string[]): string[] {
	const out = new Set(ids)
	for (const id of ids) {
		const el = elements.get(id)
		if (!isMindNode(el)) continue
		for (const d of descendants(elements, id)) out.add(d.id)
	}
	const { edges } = indexOf(elements)
	for (const id of [...out]) {
		const edge = edges.get(id)
		if (edge) out.add(edge.id)
	}
	return [...out]
}

/**
 * Moves a node (with its branch) under another node of its map. Not under itself or its own branch. On the
 * root, the side is the one it was dropped on.
 */
export function reparent(elements: ElementMap, id: string, parentId: string, dropX: number): [string, Partial<BoardElement>][] | null {
	const node = elements.get(id)
	const parent = elements.get(parentId)
	if (!isMindNode(node) || !isMindNode(parent) || node.mind.root !== parent.mind.root || node.id === node.mind.root) return null
	if (id === parentId || descendants(elements, id).some((d) => d.id === parentId)) return null
	const siblings = children(elements, parentId).filter((s) => s.id !== id)
	const toRoot = parentId === parent.mind.root
	const side = toRoot ? (dropX < parent.x + parent.w / 2 ? 'left' : 'right') : undefined
	const mind: MindInfo = {
		root: node.mind.root,
		parent: parentId,
		order: (siblings.at(-1)?.mind.order ?? -1) + 1,
		...(side ? { side } : {}),
	}
	if (node.mind.collapsed) mind.collapsed = true
	const patches: [string, Partial<BoardElement>][] = [[id, { mind } as Partial<ShapeElement>]]
	const edge = edgeTo(elements, id)
	if (edge) patches.push([edge.id, { from: { ...edge.from, id: parentId } } as Partial<ConnectorElement>])
	return patches
}

/** The elements with these changes, to lay out what they become. */
export function withPatches(elements: ElementMap, patches: [string, Partial<BoardElement>][]): ElementMap {
	const next = new Map(elements)
	for (const [id, patch] of patches) {
		const el = next.get(id)
		if (el) next.set(id, { ...el, ...patch } as BoardElement)
	}
	return next
}
