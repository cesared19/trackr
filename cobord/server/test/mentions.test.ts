import { describe, expect, it } from 'vitest'
import { describe as describeElement, mentionsIn } from '../src/notify.js'

describe('mentions and descriptions', () => {
	it('finds mentions in table cells, and describes tables by their first text', () => {
		const table = {
			type: 'table',
			cells: { 'r1:c1': { text: '' }, 'r1:c2': { text: 'Ask @ana.' }, 'r2:c1': { text: 'and @Bob_2 too' } },
		}
		expect([...mentionsIn(table)].sort()).toEqual(['ana', 'bob_2'])
		expect(describeElement(table)).toBe('Ask @ana.')
		expect(describeElement({ type: 'table', cells: {} })).toBe('A table')
		expect([...mentionsIn({ type: 'shape', text: 'hi @carla' })]).toEqual(['carla'])
	})
})
