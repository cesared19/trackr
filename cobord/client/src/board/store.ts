import * as Y from 'yjs'
import { newId } from '../lib/id'
import { connectorGeometry, type ElementMap } from './geometry'
import { copiedGroups } from './groups'
import type { BoardElement, DistributiveOmit, Point } from './types'
import { isBox } from './types'
import { isDrawable } from './validate'

/** Marks local edits so undo only reverts what this user did. */
export const LOCAL = Symbol('local')

type Patch = Partial<BoardElement> & Record<string, unknown>

/**
 * The board lives in a Yjs map `elements` (id -> plain element object). Each edit replaces the
 * whole element, so concurrent edits on one element keep the last one.
 */
export class BoardStore {
	readonly map: Y.Map<BoardElement>
	readonly undo: Y.UndoManager
	readOnly = false

	constructor(readonly doc: Y.Doc) {
		this.map = doc.getMap<BoardElement>('elements')
		this.undo = new Y.UndoManager(this.map, { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 })
	}

	/** The elements this co-bord can draw (see isDrawable). */
	elements(): ElementMap {
		const all: ElementMap = new Map()
		for (const [id, el] of this.map.entries()) if (isDrawable(el)) all.set(id, el)
		return all
	}

	get(id: string): BoardElement | undefined {
		const el = this.map.get(id)
		return isDrawable(el) ? el : undefined
	}

	private transact(fn: () => void) {
		if (this.readOnly) return
		this.doc.transact(fn, LOCAL)
	}

	maxZ() {
		let z = 0
		for (const el of this.elements().values()) z = Math.max(z, el.z)
		return z
	}

	add(elements: (DistributiveOmit<BoardElement, 'id' | 'z'> & { id?: string })[]): string[] {
		const ids: string[] = []
		this.transact(() => {
			let z = this.maxZ()
			for (const el of elements) {
				const id = el.id ?? newId()
				ids.push(id)
				this.map.set(id, { ...el, id, z: ++z } as BoardElement)
			}
		})
		return ids
	}

	update(patches: Map<string, Patch> | [string, Patch][]) {
		this.transact(() => {
			for (const [id, patch] of patches) {
				const current = this.get(id)
				if (current) this.map.set(id, { ...current, ...patch } as BoardElement)
			}
		})
	}

	/** Deletes elements; connectors attached to them stay, detached where they were. */
	remove(ids: Iterable<string>) {
		const gone = new Set(ids)
		this.transact(() => {
			const all = this.elements()
			for (const el of all.values()) {
				if (el.type !== 'connector' || gone.has(el.id)) continue
				const fromGone = el.from.id && gone.has(el.from.id)
				const toGone = el.to.id && gone.has(el.to.id)
				if (!fromGone && !toGone) continue
				const g = connectorGeometry(el, all)
				this.map.set(el.id, {
					...el,
					from: fromGone ? { x: g.start.x, y: g.start.y } : el.from,
					to: toGone ? { x: g.end.x, y: g.end.y } : el.to,
				})
			}
			for (const id of gone) this.map.delete(id)
		})
	}

	bringToFront(ids: string[]) {
		const sorted = ids
			.map((id) => this.get(id))
			.filter((e): e is BoardElement => !!e)
			.sort((a, b) => a.z - b.z)
		let z = this.maxZ()
		this.update(sorted.map((el) => [el.id, { z: ++z }]))
	}

	sendToBack(ids: string[]) {
		const sorted = ids
			.map((id) => this.get(id))
			.filter((e): e is BoardElement => !!e)
			.sort((a, b) => b.z - a.z)
		let z = Math.min(0, ...[...this.elements().values()].map((e) => e.z))
		this.update(sorted.map((el) => [el.id, { z: --z }]))
	}

	/**
	 * Copies elements with new ids, moved by `offset`. Connectors between copied elements
	 * attach to the copies; ends attached to elements left out become free.
	 */
	clone(elements: BoardElement[], offset: Point, source: ElementMap = this.elements()): string[] {
		const ids = new Map(elements.map((el) => [el.id, newId()]))
		const groups = copiedGroups(elements, this.elements())
		const regroup = (el: BoardElement) => {
			if (!el.groups?.length) return el
			const path = el.groups.map((g) => groups.get(g)).filter((g): g is string => !!g)
			return { ...el, groups: path }
		}
		// mind maps: copies point at the copied root and parent; a node copied without its root is a plain shape
		const remind = (el: BoardElement): BoardElement => {
			if (el.type === 'shape' && el.mind) {
				const root = ids.get(el.mind.root)
				const parent = el.mind.parent ? ids.get(el.mind.parent) : undefined
				if (!root || (el.mind.parent && !parent)) return { ...el, mind: undefined }
				return { ...el, mind: { ...el.mind, root, ...(parent ? { parent } : {}) } }
			}
			if (el.type === 'connector' && el.mind) {
				const root = ids.get(el.mind)
				if (!root) return { ...el, mind: undefined }
				return { ...el, mind: root }
			}
			return el
		}
		const copies = elements
			.map(regroup)
			.map(remind)
			.map((el): BoardElement => {
				if (isBox(el)) return { ...el, id: ids.get(el.id)!, x: el.x + offset.x, y: el.y + offset.y }
				const g = connectorGeometry(el, source)
				const end = (e: typeof el.from, p: Point) =>
					e.id && ids.has(e.id)
						? { id: ids.get(e.id), x: p.x + offset.x, y: p.y + offset.y, ...(e.side ? { side: e.side } : {}) }
						: { x: p.x + offset.x, y: p.y + offset.y }
				return { ...el, id: ids.get(el.id)!, from: end(el.from, g.start), to: end(el.to, g.end) }
			})
		copies.sort((a, b) => a.z - b.z)
		return this.add(copies)
	}

	/** Groups the next changes into their own undo step. */
	checkpoint() {
		this.undo.stopCapturing()
	}
}
