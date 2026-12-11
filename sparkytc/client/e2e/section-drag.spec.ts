import { test, expect, type Locator, type Page } from '@playwright/test'
import {
	AUTH_FILE,
	createProject,
	createTestCase,
	testProject,
	unique,
} from './support'

const tree = (page: Page) =>
	page.locator('aside', {
		has: page.getByRole('heading', { name: 'Suites and sections' }),
	})
// the row of a suite or section in the tree
const row = (page: Page, name: string) =>
	tree(page)
		.locator('[data-drop-section]')
		.filter({ has: page.getByRole('button', { name, exact: true }) })
const handleOf = (page: Page, label: string) =>
	page.locator(`[data-drag-handle][data-drag-label="${label}"]`)

// the sections in the tree, top to bottom, with how deep each one is
async function outline(page: Page) {
	return tree(page)
		.locator('[data-drop-section]')
		.evaluateAll((rows) =>
			rows
				.filter((r) => r.querySelector('button[title]'))
				.map((r) => {
					const name = r.querySelector('button[title]')?.getAttribute('title')
					const depth = parseInt((r as HTMLElement).style.paddingLeft, 10) / 14
					return `${'-'.repeat(depth)}${name}`
				}),
		)
}

async function addSuite(page: Page, name: string) {
	await tree(page).getByRole('button', { name: '+ New suite' }).click()
	await tree(page).getByLabel('Name of the new suite').fill(name)
	await tree(page).getByRole('button', { name: 'Save' }).click()
	await expect(row(page, name)).toBeVisible()
}

async function addSection(page: Page, parent: string, name: string) {
	await row(page, parent)
		.getByRole('button', { name: `Actions for ${parent}` })
		.click()
	await tree(page).getByRole('button', { name: 'Add section' }).click()
	await tree(page).getByLabel(`Name of the new section in ${parent}`).fill(name)
	await tree(page).getByRole('button', { name: 'Save' }).click()
	await expect(row(page, name)).toBeVisible()
}

// presses on the grip, moves in steps over the target and lets go
async function dragTo(page: Page, grip: Locator, target: Locator) {
	const from = (await grip.boundingBox())!
	const to = (await target.boundingBox())!
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
	await page.mouse.down()
	await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 10 })
	await page.mouse.up()
}

test('drags a test case onto a section', async ({ page }) => {
	const { code } = testProject()
	const suite = unique('Drop suite')
	const title = unique('Drag me')
	await createTestCase(page, code, title)
	await page.goto(`/test-cases/${code}`)
	await addSuite(page, suite)

	await dragTo(
		page,
		handleOf(page, title).filter({ visible: true }),
		row(page, suite),
	)
	await expect(page.getByRole('status', { name: 'Last move' })).toContainText(
		`Moved ${title} to ${suite}`,
	)

	// the suite now holds it
	await expect(row(page, suite)).toContainText('1')
	await row(page, suite)
		.getByRole('button', { name: suite, exact: true })
		.click()
	await expect(
		page.getByRole('cell', { name: title }).filter({ visible: true }),
	).toHaveCount(1)
})

test('drags sections and suites, with what is inside them', async ({
	page,
}) => {
	const { code } = testProject()
	const [one, two, child] = [
		unique('Suite one'),
		unique('Suite two'),
		unique('Child'),
	]
	await page.goto(`/test-cases/${code}`)
	await addSuite(page, one)
	await addSection(page, one, child)
	await addSuite(page, two)
	const start = (await outline(page)).filter((name) =>
		[one, two, child].some((n) => name.endsWith(n)),
	)
	expect(start).toEqual([`${one}`, `-${child}`, `${two}`])

	// a subsection onto another suite
	await dragTo(
		page,
		tree(page).locator(`[data-drag-label="${child}"]`),
		row(page, two),
	)
	await expect(page.getByRole('status', { name: 'Last move' })).toContainText(
		`Moved ${child} into ${two}`,
	)
	await expect
		.poll(async () =>
			(await outline(page)).filter((name) =>
				[one, two, child].some((n) => name.endsWith(n)),
			),
		)
		.toEqual([`${one}`, `${two}`, `-${child}`])

	// a whole suite, with its subsections, inside another
	await dragTo(
		page,
		tree(page).locator(`[data-drag-label="${two}"]`),
		row(page, one),
	)
	await expect
		.poll(async () =>
			(await outline(page)).filter((name) =>
				[one, two, child].some((n) => name.endsWith(n)),
			),
		)
		.toEqual([`${one}`, `-${two}`, `--${child}`])

	// a section onto the top level, to be a suite again
	const grip = tree(page).locator(`[data-drag-label="${child}"]`)
	const from = (await grip.boundingBox())!
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
	await page.mouse.down()
	await page.mouse.move(from.x + 40, from.y + 40, { steps: 4 })
	const zone = tree(page).getByText('Drop here to make it a suite')
	await expect(zone).toBeVisible()
	const to = (await zone.boundingBox())!
	await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 })
	await page.mouse.up()
	await expect(page.getByRole('status', { name: 'Last move' })).toContainText(
		`Moved ${child} to the top level`,
	)
	await expect
		.poll(async () =>
			(await outline(page)).filter((name) =>
				[one, two, child].some((n) => name.endsWith(n)),
			),
		)
		.toEqual([`${one}`, `-${two}`, `${child}`])
})

test("a section can't be dropped inside itself or where it already is", async ({
	page,
}) => {
	const { code } = testProject()
	const [parent, inner] = [unique('Parent'), unique('Inner')]
	await page.goto(`/test-cases/${code}`)
	await addSuite(page, parent)
	await addSection(page, parent, inner)
	const before = await outline(page)

	// into its own subsection
	await dragTo(
		page,
		tree(page).locator(`[data-drag-label="${parent}"]`),
		row(page, inner),
	)
	// into the section it already is in
	await dragTo(
		page,
		tree(page).locator(`[data-drag-label="${inner}"]`),
		row(page, parent),
	)
	await page.waitForTimeout(500)

	expect(await outline(page)).toEqual(before)
	await expect(page.getByRole('status', { name: 'Last move' })).toHaveText('')
	await expect(page.getByRole('alert')).toHaveCount(0)
})

test('the chosen test cases move together', async ({ page }) => {
	const { code } = testProject()
	const suite = unique('Group suite')
	const [first, second, third] = [
		unique('Group one'),
		unique('Group two'),
		unique('Group three'),
	]
	for (const title of [first, second, third])
		await createTestCase(page, code, title)
	await page.goto(`/test-cases/${code}`)
	await addSuite(page, suite)

	await page.getByRole('button', { name: 'Select' }).click()
	for (const title of [first, second]) {
		await page
			.getByRole('cell', { name: title })
			.filter({ visible: true })
			.click()
	}
	await dragTo(
		page,
		handleOf(page, first).filter({ visible: true }),
		row(page, suite),
	)
	await expect(page.getByRole('status', { name: 'Last move' })).toContainText(
		`Moved 2 test cases to ${suite}`,
	)

	await expect(row(page, suite)).toContainText('2')
	await row(page, suite)
		.getByRole('button', { name: suite, exact: true })
		.click()
	await expect(
		page.getByRole('cell', { name: third }).filter({ visible: true }),
	).toHaveCount(0)
	await expect(
		page.getByRole('cell', { name: first }).filter({ visible: true }),
	).toHaveCount(1)
	await expect(
		page.getByRole('cell', { name: second }).filter({ visible: true }),
	).toHaveCount(1)
})

test('a test case can be dragged on a phone, into the folded tree', async ({
	browser,
	page: desktop,
}) => {
	// a project of its own: the tree and the list are short enough to see both at 390 px
	const stamp = Date.now().toString(36).toUpperCase()
	const code = `Q${stamp}`
	await createProject(desktop, code, unique('Phone project'))
	const context = await browser.newContext({
		storageState: AUTH_FILE,
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
	})
	const suite = unique('Phone suite')
	const title = unique('Phone drag')
	// the list is a table on desktop, where the helper finds the new test case
	await createTestCase(desktop, code, title)
	const page = await context.newPage()
	await page.goto(`/test-cases/${code}`)

	// the tree folds above the list: open it, and add a suite to drop into
	await page.getByText('Suites and sections', { exact: false }).first().click()
	const phoneTree = page.locator('details', {
		has: page.getByText('Suites and sections'),
	})
	await phoneTree.getByRole('button', { name: '+ New suite' }).click()
	await phoneTree.getByLabel('Name of the new suite').fill(suite)
	await phoneTree.getByRole('button', { name: 'Save' }).click()
	const target = phoneTree
		.locator('[data-drop-section]')
		.filter({ has: page.getByRole('button', { name: suite, exact: true }) })
	await expect(target).toBeVisible()

	await dragTo(page, handleOf(page, title).filter({ visible: true }), target)
	await expect(page.getByRole('status', { name: 'Last move' })).toContainText(
		`Moved ${title} to ${suite}`,
	)
	await expect(target).toContainText('1')
	await context.close()
})
