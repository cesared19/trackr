import { TestCaseSection } from '~/models/types'
import { sectionAndDescendants } from './Sections'

/** The drop target for "make it a suite": the top level, above every suite. */
export const TOP_LEVEL = 'top'

/** What is being dragged in the suites and sections sidebar. */
export type DragItem =
	| { kind: 'section'; sectionID: string; label: string }
	| {
			kind: 'cases'
			testCaseIDs: string[]
			// where each one is now, to leave out drops that change nothing
			sectionIDs: (string | undefined)[]
			label: string
	  }

/**
 * Whether the item can be dropped on the target (a section's ID, or TOP_LEVEL). A section can't go inside itself or
 * its own sections, and dropping where it already is changes nothing.
 */
export function canDrop(
	sections: TestCaseSection[],
	item: DragItem,
	target?: string,
): boolean {
	if (!target) return false
	if (item.kind === 'cases') {
		// test cases always live in a section
		return target !== TOP_LEVEL && item.sectionIDs.some((id) => id !== target)
	}
	const section = sections.find((s) => s.sectionID === item.sectionID)
	if (!section) return false
	if (target === TOP_LEVEL) return !!section.parentID
	if (sectionAndDescendants(sections, item.sectionID).has(target)) return false
	return section.parentID !== target
}
