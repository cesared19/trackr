import { TONAL_FRAME } from './geometry'
import { newId } from '../lib/id'
import { newChild, newMindMap, layoutMindMap, withPatches } from './mindmap'
import { newTable } from './table'
import type {
	BoardElement,
	ConnectorElement,
	FrameElement,
	ShapeElement,
	ShapeKind,
	StickyElement,
	TableElement,
	TextElement,
} from './types'

/** Who a template is for: the picker shows them in sections by the work people do on their boards. */
export type TemplateRole = 'pm' | 'testing' | 'development' | 'marketing' | 'admin'

export const TEMPLATE_ROLES: { id: TemplateRole; label: string; description: string }[] = [
	{ id: 'pm', label: 'Product managers', description: 'Plan, prioritize and run the team’s rituals.' },
	{ id: 'testing', label: 'Testers', description: 'Plan testing, explore and triage bugs.' },
	{ id: 'development', label: 'Developers', description: 'Design, diagram and learn from incidents.' },
	{ id: 'marketing', label: 'Marketing', description: 'Plan campaigns and content, and map the customer.' },
	{ id: 'admin', label: 'Admins', description: 'Run meetings, processes and onboarding.' },
]

export interface Template {
	id: string
	name: string
	description: string
	roles: TemplateRole[]
	build: () => BoardElement[]
}

let z = 0
const base = () => ({ id: newId(), z: ++z })

function frame(x: number, y: number, w: number, h: number, title: string, fill = TONAL_FRAME): FrameElement {
	return { ...base(), type: 'frame', x, y, w, h, title, fill }
}

function text(
	x: number,
	y: number,
	w: number,
	value: string,
	opts: Partial<Pick<TextElement, 'fontSize' | 'bold' | 'textColor' | 'h'>> = {},
): TextElement {
	const fontSize = opts.fontSize ?? 18
	const lines = value.split('\n').length
	return {
		...base(),
		type: 'text',
		x,
		y,
		w,
		h: opts.h ?? Math.ceil(lines * fontSize * 1.3 + 8),
		text: value,
		fontSize,
		bold: opts.bold ?? false,
		align: 'left',
		textColor: opts.textColor ?? 'auto',
	}
}

function shape(kind: ShapeKind, x: number, y: number, w: number, h: number, value: string, fill = '#ffffff'): ShapeElement {
	return {
		...base(),
		type: 'shape',
		shape: kind,
		x,
		y,
		w,
		h,
		text: value,
		fill,
		stroke: 'auto',
		strokeWidth: 2,
		fontSize: 16,
		bold: false,
		align: 'center',
		textColor: 'auto',
	}
}

function sticky(x: number, y: number, value: string, fill: string, w = 180, h = 180): StickyElement {
	return {
		...base(),
		type: 'sticky',
		x,
		y,
		w,
		h,
		text: value,
		fill,
		fontSize: 16,
		bold: false,
		align: 'center',
		textColor: 'auto',
	}
}

function connect(from: { id: string; x: number; y: number }, to: { id: string; x: number; y: number }, label = ''): ConnectorElement {
	return {
		...base(),
		type: 'connector',
		from: { id: from.id, x: from.x, y: from.y },
		to: { id: to.id, x: to.x, y: to.y },
		route: 'elbow',
		stroke: 'auto',
		strokeWidth: 2,
		dash: false,
		startArrow: false,
		endArrow: true,
		label,
	}
}

/** A line between two free points: a lifeline or a message in a sequence diagram. */
function line(x1: number, y1: number, x2: number, y2: number, opts: Partial<ConnectorElement> = {}): ConnectorElement {
	return {
		...base(),
		type: 'connector',
		from: { x: x1, y: y1 },
		to: { x: x2, y: y2 },
		route: 'straight',
		stroke: 'auto',
		strokeWidth: 2,
		dash: false,
		startArrow: false,
		endArrow: true,
		label: '',
		...opts,
	}
}

const MUTED = '#6b7280'

interface Column {
	title: string
	prompt: string
	tint: string
	note: string
}

function retrospective(name: string, columns: Column[]): BoardElement[] {
	const colW = 440
	const colH = 640
	const gap = 40
	const pad = 48
	const width = pad * 2 + columns.length * colW + (columns.length - 1) * gap
	const top = 200
	const actionsY = top + colH + 80
	const height = actionsY + 300 + pad
	const out: BoardElement[] = [
		frame(0, 0, width, height, `Retrospective: ${name}`),
		text(pad, 36, width - pad * 2, `Retrospective: ${name}`, { fontSize: 40, bold: true }),
		text(pad, 96, width - pad * 2, 'Write one idea per sticky note in each column. Then vote, and agree on the action items below.', {
			textColor: MUTED,
		}),
	]
	columns.forEach((c, i) => {
		const x = pad + i * (colW + gap)
		// the frame's own title names the column
		out.push(frame(x, top, colW, colH, c.title, c.tint))
		out.push(text(x + 24, top + 20, colW - 48, c.prompt, { fontSize: 20, textColor: MUTED }))
		out.push(sticky(x + 24, top + 72, '', c.note))
	})
	out.push(frame(pad, actionsY, width - pad * 2, 300, 'Action items'))
	out.push(text(pad + 24, actionsY + 20, width - pad * 2 - 48, 'Who does what, and by when.', { fontSize: 20, textColor: MUTED }))
	return out
}

function workflow(): BoardElement[] {
	const f = frame(0, 0, 1520, 640, 'Workflow')
	const title = text(48, 36, 900, 'Workflow', { fontSize: 40, bold: true })
	const hint = text(48, 96, 1100, 'Rename the steps, add or remove shapes, and drag the + handles of a shape to connect it.', {
		textColor: MUTED,
	})
	const start = shape('terminator', 48, 260, 180, 70, 'Start', '#dcfce7')
	const input = shape('parallelogram', 288, 250, 200, 90, 'Request')
	const step = shape('rect', 548, 250, 200, 90, 'Review')
	const decision = shape('diamond', 808, 235, 200, 120, 'Approved?', '#fef3c7')
	const next = shape('rect', 1068, 250, 200, 90, 'Do the work')
	const end = shape('terminator', 1318, 260, 160, 70, 'End', '#fee2e2')
	const rework = shape('rect', 808, 450, 200, 90, 'Ask for changes')
	return [
		f,
		title,
		hint,
		start,
		input,
		step,
		decision,
		next,
		end,
		rework,
		connect(start, input),
		connect(input, step),
		connect(step, decision),
		connect(decision, next, 'Yes'),
		connect(next, end),
		connect(decision, rework, 'No'),
		// back into the bottom of the step, clear of the line that leaves it
		{
			...connect(rework, step),
			from: { id: rework.id, x: rework.x, y: rework.y, side: 'left' },
			to: { id: step.id, x: step.x, y: step.y, side: 'bottom' },
		},
	]
}

function designDocument(): BoardElement[] {
	const docW = 1100
	const out: BoardElement[] = []
	const sections: [string, string][] = [
		['Context and problem', 'What is happening today, who it affects and why it matters now.'],
		['Goals', 'What this design must achieve. Measurable when possible.'],
		['Non-goals', 'What is deliberately left out.'],
		['Proposed design', 'How it works: components, data, flows. Add diagrams, screenshots, videos or PDFs below.'],
		['Alternatives considered', 'Other options and why they were not chosen.'],
		['Risks and open questions', 'What could go wrong, and what still needs an answer.'],
		['Decision log', 'Date, decision, who decided.'],
	]
	let y = 160
	const blocks: BoardElement[] = []
	for (const [heading, body] of sections) {
		blocks.push(text(56, y, docW - 112, heading, { fontSize: 28, bold: true }))
		blocks.push(text(56, y + 48, docW - 112, body, { textColor: MUTED }))
		y += 140
		if (heading === 'Proposed design') {
			blocks.push(shape('rounded', 56, y - 30, docW - 112, 320, 'Diagram area', '#f8fafc'))
			y += 330
		}
	}
	const docH = y + 40
	out.push(frame(0, 0, docW, docH, 'Design document'))
	out.push(text(56, 40, docW - 112, 'Design: Title', { fontSize: 44, bold: true }))
	out.push(text(56, 104, docW - 112, 'Author · Reviewers · Status: Draft · Date', { textColor: MUTED }))
	out.push(...blocks)
	const side = docW + 60
	out.push(frame(side, 0, 460, docH, 'Review comments', '#fefce8'))
	out.push(text(side + 32, 40, 400, 'Leave a sticky note next to what it is about.', { textColor: MUTED }))
	out.push(sticky(side + 32, 100, '', '#fef08a'))
	return out
}

function storyMap(): BoardElement[] {
	const pad = 48
	const labelW = 220
	const noteW = 180
	const gap = 20
	const activities: [string, string[]][] = [
		['Find a product', ['Search', 'Browse categories']],
		['Buy it', ['Add to cart', 'Pay']],
		['Get it', ['Track the order', 'Return it']],
	]
	const colW = 2 * noteW + gap
	const width = pad * 2 + labelW + activities.length * colW + (activities.length - 1) * 40 + 40
	const releaseH = 300
	const top = 180
	const releasesY = top + 290
	const height = releasesY + 2 * (releaseH + 40) + pad
	const out: BoardElement[] = [
		frame(0, 0, width, height, 'User story map'),
		text(pad, 36, width - pad * 2, 'User story map', { fontSize: 40, bold: true }),
		text(
			pad,
			96,
			width - pad * 2,
			'Left to right, what people do (activities and their steps). Top to bottom, the stories for each step, by release.',
			{ textColor: MUTED },
		),
		text(pad, top + 40, labelW - 24, 'Activities', { fontSize: 20, bold: true }),
		text(pad, top + 170, labelW - 24, 'Steps', { fontSize: 20, bold: true }),
	]
	activities.forEach(([activity, steps], i) => {
		const x = pad + labelW + i * (colW + 40)
		out.push(sticky(x, top, activity, '#fed7aa', colW, 110))
		steps.forEach((step, j) => {
			const sx = x + j * (noteW + gap)
			out.push(sticky(sx, top + 140, step, '#bae6fd', noteW, 110))
			out.push(sticky(sx, releasesY + 60, '', '#fef08a', noteW, 110))
		})
	})
	;['Release 1 (MVP)', 'Release 2'].forEach((name, i) => {
		const y = releasesY + i * (releaseH + 40)
		out.push(frame(pad, y, width - pad * 2, releaseH, name, i ? '#f8fafc' : '#f0fdf4'))
		out.push(text(pad + 20, y + 20, labelW - 40, i ? 'Next' : 'The smallest useful version', { textColor: MUTED }))
	})
	return out
}

function priorityMatrix(): BoardElement[] {
	const pad = 48
	const axis = 80
	const cell = 520
	const gap = 16
	const left = pad + axis
	const top = 180
	const width = left + cell * 2 + gap + pad + 260
	const height = top + cell * 2 + gap + axis + pad
	const quadrants: [string, string, string, number, number][] = [
		['Quick wins', 'High impact, little effort: do these first.', '#f0fdf4', 0, 0],
		['Big bets', 'High impact, a lot of effort: plan them.', '#eff6ff', 1, 0],
		['Fill-ins', 'Little impact, little effort: when there is time.', '#fefce8', 0, 1],
		['Money pits', 'Little impact, a lot of effort: avoid them.', '#fef2f2', 1, 1],
	]
	const out: BoardElement[] = [
		frame(0, 0, width, height, 'Priority matrix'),
		text(pad, 36, width - pad * 2, 'Priority matrix: impact and effort', { fontSize: 40, bold: true }),
		text(pad, 96, width - pad * 2, 'Write the ideas on sticky notes and drag each one to where it belongs.', { textColor: MUTED }),
	]
	for (const [title, hint, tint, col, row] of quadrants) {
		const x = left + col * (cell + gap)
		const y = top + row * (cell + gap)
		out.push(frame(x, y, cell, cell, title, tint))
		out.push(text(x + 20, y + 20, cell - 40, hint, { textColor: MUTED }))
	}
	// axis labels: impact up the left side (turned), effort along the bottom
	const impact = text(left - axis / 2 - 140, top + cell + gap / 2 - 18, 280, 'Impact →', { fontSize: 22, bold: true })
	out.push({ ...impact, align: 'center', rotation: 270 })
	out.push({
		...text(left, top + cell * 2 + gap + 24, cell * 2 + gap, 'Effort →', { fontSize: 22, bold: true }),
		align: 'center',
	})
	const side = left + cell * 2 + gap + 40
	out.push(text(side, top, 220, 'Ideas to sort', { fontSize: 20, bold: true }))
	out.push(sticky(side, top + 50, '', '#fef08a'))
	out.push(sticky(side, top + 250, '', '#fef08a'))
	return out
}

function sequenceDiagram(): BoardElement[] {
	const pad = 48
	const top = 180
	const colW = 280
	const boxW = 200
	const participants: [string, 'rect' | 'cylinder'][] = [
		['User', 'rect'],
		['Web app', 'rect'],
		['API', 'rect'],
		['Database', 'cylinder'],
	]
	const messages: [number, number, string, boolean][] = [
		[0, 1, 'Sign in', false],
		[1, 2, 'POST /login', false],
		[2, 3, 'Find the user', false],
		[3, 2, 'User', true],
		[2, 1, 'Session', true],
		[1, 0, 'Home page', true],
	]
	const firstMessage = top + 150
	const step = 80
	const bottom = firstMessage + messages.length * step + 20
	const width = pad * 2 + participants.length * colW - (colW - boxW)
	const height = bottom + pad + 40
	const out: BoardElement[] = [
		frame(0, 0, width, height, 'Sequence diagram'),
		text(pad, 36, width - pad * 2, 'Sequence diagram: Sign in', { fontSize: 40, bold: true }),
		text(pad, 96, width - pad * 2, 'Rename the participants, then edit the messages: arrows are calls, dashed ones are replies.', {
			textColor: MUTED,
		}),
	]
	const lifeline = (i: number) => pad + i * colW + boxW / 2
	participants.forEach(([name, kind], i) => {
		// each participant and its lifeline move together
		const group = newId()
		const box = shape(kind, pad + i * colW, top, boxW, kind === 'cylinder' ? 100 : 70, name, kind === 'cylinder' ? '#f5f3ff' : '#eff6ff')
		const life = line(lifeline(i), top + (kind === 'cylinder' ? 100 : 70), lifeline(i), bottom, {
			dash: true,
			endArrow: false,
			stroke: '#9ca3af',
		})
		out.push({ ...box, groups: [group] }, { ...life, groups: [group] })
	})
	messages.forEach(([from, to, label, reply], i) => {
		const y = firstMessage + i * step
		out.push(line(lifeline(from), y, lifeline(to), y, { label, dash: reply }))
	})
	return out
}

/** A topic or agreement carried into a daily: its card shows the title and stands for it. */
export interface CarriedItem {
	id: number
	kind: 'topic' | 'agreement'
	title: string
	status: string
	ownerName: string | null
	dueDate: string | null
}

const CARRY_COLOR: Record<string, string> = { blocked: '#fecdd3', in_progress: '#fed7aa', open: '#fef08a' }

/**
 * The frame of one daily: what each person did yesterday and does today, blockers, and below, the topics and
 * agreements still open, carried from earlier dailies as cards linked to them.
 */
export function dailyFrame(title: string, carried: CarriedItem[]): BoardElement[] {
	const pad = 48
	const colW = 560
	const gap = 32
	const width = pad * 2 + colW * 3 + gap * 2
	const top = 170
	const rowH = 400
	const noteW = 200
	const noteH = 130
	const perRow = 4
	const half = (width - pad * 2 - gap) / 2
	const topics = carried.filter((c) => c.kind === 'topic')
	const agreements = carried.filter((c) => c.kind === 'agreement')
	const rows = Math.max(1, Math.ceil(topics.length / perRow), Math.ceil(agreements.length / perRow))
	const followH = Math.max(rowH, 100 + rows * (noteH + 30) + 24)
	const followY = top + rowH + 48
	const height = followY + followH + pad
	const out: BoardElement[] = [
		frame(0, 0, width, height, title),
		text(pad, 36, width - pad * 2, title, { fontSize: 36, bold: true }),
		text(
			pad,
			92,
			width - pad * 2,
			'One sticky note per update. Topics and agreements still open come from earlier dailies: add notes and change them in the Daily panel. Select a note and click Track to follow it up too.',
			{ textColor: MUTED },
		),
	]
	const columns: [string, string, string][] = [
		['Yesterday', 'What each person finished', '#eff6ff'],
		['Today', 'What each person works on', '#f0fdf4'],
		['Blockers', 'What gets in the way, and who can help', '#fef2f2'],
	]
	columns.forEach(([name, prompt, tint], i) => {
		const x = pad + i * (colW + gap)
		out.push(frame(x, top, colW, rowH, name, tint))
		out.push(text(x + 20, top + 16, colW - 40, prompt, { textColor: MUTED }))
		out.push(sticky(x + 20, top + 60, '', i === 2 ? '#fecdd3' : '#fef08a', noteW, noteH))
	})
	const followUp = (x: number, name: string, prompt: string, items: CarriedItem[], tint: string) => {
		out.push(frame(x, followY, half, followH, name, tint))
		out.push(text(x + 20, followY + 16, half - 40, prompt, { textColor: MUTED }))
		items.forEach((item, i) => {
			const nx = x + 20 + (i % perRow) * (noteW + 12)
			// room above each card for its badge
			const ny = followY + 84 + Math.floor(i / perRow) * (noteH + 30)
			const meta = [item.ownerName, item.dueDate ? `due ${item.dueDate}` : null].filter(Boolean).join(' · ')
			out.push({
				...sticky(nx, ny, meta ? `${item.title}\n${meta}` : item.title, CARRY_COLOR[item.status] ?? '#fef08a', noteW, noteH),
				topic: item.id,
			})
		})
	}
	followUp(
		pad,
		'Topics to revisit',
		topics.length ? 'Still open from earlier dailies.' : 'Nothing open: new topics go here.',
		topics,
		'#f5f3ff',
	)
	followUp(
		pad + half + gap,
		'Agreements to follow up',
		agreements.length ? 'Who does what, by when.' : 'No open agreements.',
		agreements,
		'#fff7ed',
	)
	return out
}

const DAILY_PROMPTS = {
	topics: ['Still open from earlier dailies.', 'Nothing open: new topics go here.'],
	agreements: ['Who does what, by when.', 'No open agreements.'],
}

/** The card of a carried topic or agreement, with its owner and due date, linked to it. */
function carriedCard(item: CarriedItem, x: number, y: number, w: number, h: number): StickyElement {
	const meta = [item.ownerName, item.dueDate ? `due ${item.dueDate}` : null].filter(Boolean).join(' · ')
	return { ...sticky(x, y, meta ? `${item.title}\n${meta}` : item.title, CARRY_COLOR[item.status] ?? '#fef08a', w, h), topic: item.id }
}

/**
 * The next daily, made from the one before: the same frame with everything in it, its sizes and places (the
 * Kanban, blockers, prompts), titled for today. What was in Today moves to Yesterday, keeping its layout;
 * yesterday's Yesterday is left behind and Today starts empty. Topics and agreements are made again from the
 * Daily panel, in their frames, as big as the cards were; those frames grow, pushing down what's below, when
 * there are more cards than fit. Elements keep their ids: the board copies them with new ones.
 */
export function nextDaily(previous: FrameElement, inside: BoardElement[], title: string, carried: CarriedItem[]): BoardElement[] {
	const frames = inside.filter((el): el is FrameElement => el.type === 'frame' && el.id !== previous.id)
	const find = (word: string) => frames.find((f) => f.title.trim().toLowerCase().includes(word))
	const yesterday = find('yesterday')
	const today = find('today')
	const topicsFrame = find('topic')
	const agreementsFrame = find('agreement')
	/** The smallest frame of the daily an element's middle is in. */
	const frameOf = (el: BoardElement) => {
		if (el.type === 'connector' || el.type === 'frame') return undefined
		const cx = el.x + el.w / 2
		const cy = el.y + el.h / 2
		return frames.filter((f) => cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]
	}
	const isNote = (el: BoardElement) => el.type === 'sticky' || el.type === 'shape'
	const cardSize = { topics: { w: 200, h: 130, top: 84, seen: false }, agreements: { w: 200, h: 130, top: 84, seen: false } }

	const out: BoardElement[] = []
	for (const el of inside) {
		if (el.id === previous.id) {
			out.push({ ...previous, title })
			continue
		}
		const owner = frameOf(el)
		if (owner && isNote(el)) {
			if (yesterday && owner === yesterday) continue
			if (today && owner === today) {
				// today's notes are tomorrow's yesterday, in the same places
				if (yesterday) out.push({ ...el, x: el.x - today.x + yesterday.x, y: el.y - today.y + yesterday.y })
				continue
			}
			const kind = owner === topicsFrame ? 'topics' : owner === agreementsFrame ? 'agreements' : null
			if (kind && el.topic) {
				// made again below, as big as these were
				const size = cardSize[kind]
				if (!size.seen) Object.assign(size, { w: el.w, h: el.h, top: el.y - owner.y, seen: true })
				else size.top = Math.min(size.top, el.y - owner.y)
				continue
			}
		}
		if (el.type === 'text' && el.text.trim() === previous.title.trim()) {
			out.push({ ...el, text: title })
			continue
		}
		if (el.type === 'text' && owner && (owner === topicsFrame || owner === agreementsFrame)) {
			const kind = owner === topicsFrame ? 'topics' : 'agreements'
			const items = carried.filter((c) => c.kind === (kind === 'topics' ? 'topic' : 'agreement'))
			if (DAILY_PROMPTS[kind].includes(el.text.trim())) {
				out.push({ ...el, text: DAILY_PROMPTS[kind][items.length ? 0 : 1] })
				continue
			}
		}
		out.push(el)
	}

	// the carried cards, in rows inside their frames; a frame grows when they don't fit
	let grow = 0
	let bandBottom = -Infinity
	const resized = new Map<string, number>()
	for (const [kind, f] of [
		['topics', topicsFrame],
		['agreements', agreementsFrame],
	] as const) {
		if (!f) continue
		const items = carried.filter((c) => c.kind === (kind === 'topics' ? 'topic' : 'agreement'))
		const { w, h, top } = cardSize[kind]
		const gapX = 12
		const gapY = 30
		const perRow = Math.max(1, Math.floor((f.w - 40 + gapX) / (w + gapX)))
		items.forEach((item, i) =>
			out.push(
				carriedCard(
					item,
					Math.round(f.x + 20 + (i % perRow) * (w + gapX)),
					Math.round(f.y + top + Math.floor(i / perRow) * (h + gapY)),
					w,
					h,
				),
			),
		)
		const rows = Math.ceil(items.length / perRow)
		const needed = rows ? top + rows * (h + gapY) - gapY + 24 : 0
		if (needed > f.h) {
			resized.set(f.id, needed)
			grow = Math.max(grow, needed - f.h)
		}
		bandBottom = Math.max(bandBottom, f.y + f.h)
	}
	if (!grow) return out
	// what's below the topics and agreements moves down by as much as they grew, and the daily gets taller
	return out.map((el) => {
		if (resized.has(el.id)) return { ...el, h: resized.get(el.id)! } as BoardElement
		if (el.id === previous.id) return { ...el, h: (el as FrameElement).h + grow } as BoardElement
		if (el.type !== 'connector' && el.y >= bandBottom - 1) return { ...el, y: el.y + grow } as BoardElement
		return el
	})
}

interface Section {
	title: string
	prompt: string
	tint: string
	/** Starter notes, in the section's note color. */
	notes?: string[]
	note?: string
	/** Share of the row's width (1 by default). */
	weight?: number
}

/**
 * A titled board of sections in rows: each section is a frame with a prompt and starter notes. Most planning
 * templates are this, with their own sections.
 */
function sectionsBoard(title: string, intro: string, rows: { height: number; sections: Section[] }[]): BoardElement[] {
	const width = 1840
	const pad = 48
	const gap = 32
	// the outer frame first: frames are drawn in the order they were made, and it must be under its sections
	const height = rows.reduce((sum, row) => sum + row.height + 48, 170)
	const out: BoardElement[] = [
		frame(0, 0, width, height, title),
		text(pad, 36, width - pad * 2, title, { fontSize: 40, bold: true }),
		text(pad, 96, width - pad * 2, intro, { textColor: MUTED }),
	]
	let y = 170
	for (const row of rows) {
		const total = row.sections.reduce((sum, sec) => sum + (sec.weight ?? 1), 0)
		const inner = width - pad * 2 - gap * (row.sections.length - 1)
		let x = pad
		for (const sec of row.sections) {
			const w = Math.round((inner * (sec.weight ?? 1)) / total)
			out.push(frame(x, y, w, row.height, sec.title, sec.tint))
			out.push(text(x + 20, y + 16, w - 40, sec.prompt, { textColor: MUTED }))
			const noteW = 180
			const noteH = 110
			const perRow = Math.max(1, Math.floor((w - 40 + 12) / (noteW + 12)))
			sec.notes?.forEach((n, i) =>
				out.push(
					sticky(
						x + 20 + (i % perRow) * (noteW + 12),
						y + 64 + Math.floor(i / perRow) * (noteH + 12),
						n,
						sec.note ?? '#fef08a',
						noteW,
						noteH,
					),
				),
			)
			x += w + gap
		}
		y += row.height + 48
	}
	return out
}

/** A table with a header row and its first column filled in, sized for its text. */
function table(x: number, y: number, header: string[], rows: string[][], widths: number[]): TableElement {
	const t = newTable(rows.length + 1, header.length)
	const cols = t.cols.map((c, i) => ({ ...c, size: widths[i] ?? 160 }))
	const cells: TableElement['cells'] = {}
	;[header, ...rows].forEach((row, r) =>
		row.forEach((value, c) => {
			if (value) cells[`${t.rows[r].id}:${cols[c].id}`] = { text: value }
		}),
	)
	return { ...t, ...base(), x, y, cols, w: cols.reduce((sum, c) => sum + c.size, 0), cells }
}

/** A titled frame around a table, with a hint below the title. */
function tableBoard(title: string, intro: string, header: string[], rows: string[][], widths: number[]): BoardElement[] {
	const pad = 48
	const t = table(pad, 170, header, rows, widths)
	const width = Math.max(1100, t.w + pad * 2)
	return [
		frame(0, 0, width, 170 + t.h + pad, title),
		text(pad, 36, width - pad * 2, title, { fontSize: 40, bold: true }),
		text(pad, 96, width - pad * 2, intro, { textColor: MUTED }),
		t,
	]
}

function roadmap(): BoardElement[] {
	return sectionsBoard(
		'Roadmap: Now, Next, Later',
		'What the team works on now, what comes next and what comes later. Move notes to the right as plans change; link them to Jira or SparkyTC.',
		[
			{
				height: 620,
				sections: [
					{ title: 'Now', prompt: 'This sprint or month: committed.', tint: '#f0fdf4', note: '#bbf7d0', notes: ['Feature', 'Fix'] },
					{ title: 'Next', prompt: 'The following weeks: likely.', tint: '#eff6ff', note: '#bae6fd', notes: ['Feature'] },
					{ title: 'Later', prompt: 'Ideas worth keeping: not yet planned.', tint: '#f5f3ff', note: '#f5d0fe', notes: ['Idea'] },
				],
			},
		],
	)
}

function kickoff(): BoardElement[] {
	return sectionsBoard('Project kickoff', 'Agree on why, what and who before starting. Fill each section together, one idea per note.', [
		{
			height: 360,
			sections: [
				{ title: 'Goals', prompt: 'What success looks like, and how it is measured.', tint: '#f0fdf4', note: '#bbf7d0', notes: [''] },
				{ title: 'Scope', prompt: 'What is in.', tint: '#eff6ff', note: '#bae6fd', notes: [''] },
				{ title: 'Out of scope', prompt: 'What is deliberately left out.', tint: '#f9fafb', note: '#e5e7eb', notes: [''] },
			],
		},
		{
			height: 360,
			sections: [
				{ title: 'People', prompt: 'Who decides, who does the work, who is informed.', tint: '#fff7ed', note: '#fed7aa', notes: [''] },
				{ title: 'Risks', prompt: 'What could get in the way, and what to do about it.', tint: '#fef2f2', note: '#fecdd3', notes: [''] },
				{ title: 'Milestones', prompt: 'The main dates.', tint: '#f5f3ff', note: '#f5d0fe', notes: [''] },
			],
		},
	])
}

function testPlan(): BoardElement[] {
	return sectionsBoard(
		'Test plan',
		'What will be tested, how, where and when it is done. Link the notes to SparkyTC sections and plans to see their results.',
		[
			{
				height: 360,
				sections: [
					{ title: 'In scope', prompt: 'Features and changes to test.', tint: '#f0fdf4', note: '#bbf7d0', notes: [''] },
					{ title: 'Out of scope', prompt: 'What is not tested this time, and why.', tint: '#f9fafb', note: '#e5e7eb', notes: [''] },
					{ title: 'Approach', prompt: 'Manual, automated, exploratory, regression…', tint: '#eff6ff', note: '#bae6fd', notes: [''] },
				],
			},
			{
				height: 360,
				sections: [
					{
						title: 'Devices and environments',
						prompt: 'Builds, devices, versions and data.',
						tint: '#f5f3ff',
						note: '#f5d0fe',
						notes: [''],
					},
					{ title: 'Risks', prompt: 'What is most likely to break, tested first.', tint: '#fef2f2', note: '#fecdd3', notes: [''] },
					{
						title: 'Entry and exit criteria',
						prompt: 'When testing starts, and when it is done.',
						tint: '#fff7ed',
						note: '#fed7aa',
						notes: ['Start when…', 'Done when…'],
					},
				],
			},
		],
	)
}

function exploratorySession(): BoardElement[] {
	return sectionsBoard(
		'Exploratory testing session',
		'One charter per session: explore, write down what you see, and sort it at the end.',
		[
			{
				height: 260,
				sections: [
					{
						title: 'Charter',
						prompt: 'Explore <area> with <resources> to discover <information>.',
						tint: '#eff6ff',
						note: '#bae6fd',
						notes: ['Explore…'],
						weight: 2,
					},
					{
						title: 'Setup',
						prompt: 'Build, device, account, time box.',
						tint: '#f9fafb',
						note: '#e5e7eb',
						notes: ['Build', 'Device', '60 min'],
					},
				],
			},
			{
				height: 420,
				sections: [
					{ title: 'Notes', prompt: 'What you tried and saw.', tint: '#fefce8', note: '#fef08a', notes: [''] },
					{ title: 'Bugs', prompt: 'One per note; create the Jira issue from the note.', tint: '#fef2f2', note: '#fecdd3', notes: [''] },
					{ title: 'Questions', prompt: 'What to ask the team.', tint: '#f5f3ff', note: '#f5d0fe', notes: [''] },
					{ title: 'Ideas', prompt: 'Tests and sessions for next time.', tint: '#f0fdf4', note: '#bbf7d0', notes: [''] },
				],
			},
		],
	)
}

function bugTriage(): BoardElement[] {
	return sectionsBoard('Bug triage', 'Move each bug to where it belongs. Red notes are critical, orange major, yellow minor.', [
		{
			height: 640,
			sections: [
				{ title: 'New', prompt: 'Reported, not looked at yet.', tint: '#f9fafb', note: '#fef08a', notes: ['Bug'] },
				{ title: 'Needs info', prompt: 'Waiting for steps, logs or a build.', tint: '#fff7ed', note: '#fed7aa' },
				{ title: 'Accepted', prompt: 'Will be fixed: link the Jira issue.', tint: '#f0fdf4', note: '#bbf7d0' },
				{ title: "Won't fix", prompt: 'Duplicate, works as intended, or not worth it.', tint: '#f3f4f6', note: '#e5e7eb' },
			],
		},
	])
}

function postmortem(): BoardElement[] {
	return sectionsBoard(
		'Incident postmortem',
		'What happened, why, and what changes so it doesn’t happen again. Blameless: about systems, not people.',
		[
			{
				height: 320,
				sections: [
					{ title: 'Summary', prompt: 'What happened, in two sentences.', tint: '#f9fafb', note: '#e5e7eb', notes: [''] },
					{ title: 'Impact', prompt: 'Who was affected, for how long.', tint: '#fef2f2', note: '#fecdd3', notes: [''] },
					{
						title: 'Timeline',
						prompt: 'Detected, escalated, mitigated, resolved: with times.',
						tint: '#eff6ff',
						note: '#bae6fd',
						notes: ['00:00 Detected'],
						weight: 2,
					},
				],
			},
			{
				height: 360,
				sections: [
					{ title: 'Root cause', prompt: 'Ask why until it’s a cause you can fix.', tint: '#fff7ed', note: '#fed7aa', notes: [''] },
					{ title: 'What went well', prompt: 'Keep doing.', tint: '#f0fdf4', note: '#bbf7d0', notes: [''] },
					{
						title: 'Action items',
						prompt: 'Owner and date on each; track them in the Daily panel.',
						tint: '#f5f3ff',
						note: '#f5d0fe',
						notes: [''],
					},
				],
			},
		],
	)
}

function architecture(): BoardElement[] {
	const f = frame(0, 0, 1520, 760, 'Architecture overview')
	const title = text(48, 36, 1200, 'Architecture overview', { fontSize: 40, bold: true })
	const hint = text(48, 96, 1300, 'The parts of the system and how they talk. Rename the boxes, and add the protocol on each connector.', {
		textColor: MUTED,
	})
	const client = shape('rounded', 60, 300, 220, 100, 'Web and mobile apps', '#eff6ff')
	const api = shape('rect', 420, 300, 220, 100, 'API', '#f0fdf4')
	const worker = shape('rect', 420, 500, 220, 100, 'Background jobs', '#f0fdf4')
	const db = shape('cylinder', 800, 280, 160, 140, 'Database', '#f5f3ff')
	const queue = shape('rect', 800, 500, 160, 100, 'Queue', '#fff7ed')
	const external = shape('document', 1120, 300, 260, 110, 'External services', '#fefce8')
	return [
		f,
		title,
		hint,
		client,
		api,
		worker,
		db,
		queue,
		external,
		connect(client, api, 'HTTPS'),
		connect(api, db, 'SQL'),
		connect(api, queue),
		connect(queue, worker),
		{
			...connect(worker, db),
			from: { id: worker.id, x: worker.x, y: worker.y, side: 'right' },
			to: { id: db.id, x: db.x, y: db.y, side: 'bottom' },
		},
		connect(db, external),
	]
}

function campaign(): BoardElement[] {
	return sectionsBoard(
		'Campaign plan',
		'From the goal to the results: who it is for, what it says, where it runs and how it is measured.',
		[
			{
				height: 340,
				sections: [
					{ title: 'Goal', prompt: 'What the campaign must achieve, and by when.', tint: '#f0fdf4', note: '#bbf7d0', notes: [''] },
					{ title: 'Audience', prompt: 'Who it speaks to.', tint: '#eff6ff', note: '#bae6fd', notes: [''] },
					{ title: 'Key message', prompt: 'One idea people should remember.', tint: '#fefce8', note: '#fef08a', notes: [''] },
				],
			},
			{
				height: 340,
				sections: [
					{ title: 'Channels', prompt: 'Email, social, events, ads…', tint: '#f5f3ff', note: '#f5d0fe', notes: [''] },
					{ title: 'Budget and timeline', prompt: 'How much, and the main dates.', tint: '#fff7ed', note: '#fed7aa', notes: [''] },
					{ title: 'Metrics', prompt: 'What is measured, and the target.', tint: '#fef2f2', note: '#fecdd3', notes: [''] },
				],
			},
		],
	)
}

function contentCalendar(): BoardElement[] {
	return tableBoard(
		'Content calendar',
		'What goes out, where and when. One row per week; add rows with the table’s bar.',
		['Week', 'Blog', 'Social', 'Email', 'Owner', 'Status'],
		[
			['Week 1', '', '', '', '', ''],
			['Week 2', '', '', '', '', ''],
			['Week 3', '', '', '', '', ''],
			['Week 4', '', '', '', '', ''],
		],
		[140, 260, 260, 260, 160, 140],
	)
}

function journeyMap(): BoardElement[] {
	return tableBoard(
		'Customer journey map',
		'How customers live each stage: what they do, where they meet us, what they feel, what gets in the way, and what we can do better.',
		['', 'Awareness', 'Consideration', 'Purchase', 'Use', 'Loyalty'],
		[['Actions'], ['Touchpoints'], ['Thoughts and feelings'], ['Pain points'], ['Opportunities']],
		[200, 260, 260, 260, 260, 260],
	)
}

function brainstorm(): BoardElement[] {
	const root = newMindMap({ x: 0, y: 0 }, 'Topic')
	// a new map each time: the mind map index is kept per map
	let map: Map<string, BoardElement> = new Map([[root.id, root]])
	for (const idea of ['Idea', 'Idea', 'Idea', 'Idea']) {
		const made = newChild(map, root.id)
		if (!made) continue
		const [node, edge] = made
		map = new Map([...map, [edge.id, edge], [node.id, { ...node, text: idea }]])
	}
	return [...withPatches(map, layoutMindMap(map, root.id)).values()]
}

function meeting(): BoardElement[] {
	return sectionsBoard(
		'Meeting agenda and notes',
		'Share it before the meeting; take notes during it. Action items can be tracked in the Daily panel.',
		[
			{
				height: 380,
				sections: [
					{ title: 'Agenda', prompt: 'Topics in order, with their time.', tint: '#eff6ff', note: '#bae6fd', notes: ['1. ', '2. ', '3. '] },
					{ title: 'Notes', prompt: 'What was said.', tint: '#fefce8', note: '#fef08a', notes: [''], weight: 2 },
				],
			},
			{
				height: 320,
				sections: [
					{ title: 'Decisions', prompt: 'What was decided.', tint: '#f0fdf4', note: '#bbf7d0', notes: [''] },
					{ title: 'Action items', prompt: 'Who does what, by when.', tint: '#fff7ed', note: '#fed7aa', notes: [''] },
					{ title: 'Parking lot', prompt: 'For another meeting.', tint: '#f9fafb', note: '#e5e7eb', notes: [''] },
				],
			},
		],
	)
}

function swimlanes(): BoardElement[] {
	const lanes = ['Requester', 'Team', 'Approver']
	const laneH = 200
	const width = 1700
	const top = 170
	const out: BoardElement[] = [
		frame(0, 0, width, top + lanes.length * laneH + 48, 'Process map'),
		text(48, 36, width - 96, 'Process map', { fontSize: 40, bold: true }),
		text(48, 96, width - 96, 'Who does each step, in order. Rename the lanes, move the steps between them and connect them.', {
			textColor: MUTED,
		}),
	]
	lanes.forEach((lane, i) => out.push(frame(48, top + i * laneH, width - 96, laneH - 16, lane, i % 2 ? '#f9fafb' : '#eff6ff')))
	const at = (lane: number, col: number, kind: ShapeKind, value: string, fill?: string) =>
		shape(
			kind,
			120 + col * 290,
			top + lane * laneH + (kind === 'diamond' ? 32 : 47),
			kind === 'diamond' ? 180 : 200,
			kind === 'diamond' ? 120 : 90,
			value,
			fill,
		)
	const start = at(0, 0, 'terminator', 'Need', '#dcfce7')
	const request = at(0, 1, 'rect', 'Send request')
	const prepare = at(1, 2, 'rect', 'Prepare')
	const approve = at(2, 3, 'diamond', 'Approved?', '#fef3c7')
	const deliver = at(1, 4, 'rect', 'Deliver')
	const end = at(0, 4, 'terminator', 'Done', '#fee2e2')
	out.push(start, request, prepare, approve, deliver, end)
	out.push(
		connect(start, request),
		connect(request, prepare),
		connect(prepare, approve),
		connect(approve, deliver, 'Yes'),
		connect(deliver, end),
	)
	out.push({
		...connect(approve, prepare, 'No'),
		from: { id: approve.id, x: approve.x, y: approve.y, side: 'bottom' },
		to: { id: prepare.id, x: prepare.x, y: prepare.y, side: 'bottom' },
	})
	return out
}

function raci(): BoardElement[] {
	return tableBoard(
		'RACI matrix',
		'For each task: R does it, A owns it (one per task), C is consulted, I is informed.',
		['Task', 'Person or team', 'Person or team', 'Person or team', 'Person or team'],
		[
			['Task 1', 'R', 'A', 'C', 'I'],
			['Task 2', '', '', '', ''],
			['Task 3', '', '', '', ''],
			['Task 4', '', '', '', ''],
		],
		[320, 200, 200, 200, 200],
	)
}

function onboarding(): BoardElement[] {
	return tableBoard(
		'Onboarding checklist',
		'Everything a new person needs in their first weeks. Mark each step done with its date.',
		['Step', 'Owner', 'Due', 'Done'],
		[
			['Accounts and access (email, co-bord, SparkyTC, Jira)', '', 'Day 1', ''],
			['Equipment and devices', '', 'Day 1', ''],
			['Meet the team', '', 'Week 1', ''],
			['Read the team’s handbook', '', 'Week 1', ''],
			['First task with a buddy', '', 'Week 2', ''],
			['Check-in with the manager', '', 'Week 4', ''],
		],
		[480, 200, 140, 140],
	)
}

export const TEMPLATES: Template[] = [
	{
		id: 'retro-ssc',
		roles: ['pm', 'development', 'testing'],
		name: 'Retrospective: Start, Stop, Continue',
		description: 'What to start doing, stop doing and keep doing, plus action items.',
		build: () =>
			retrospective('Start, Stop, Continue', [
				{ title: 'Start', prompt: 'What should we start doing?', tint: '#f0fdf4', note: '#bbf7d0' },
				{ title: 'Stop', prompt: 'What should we stop doing?', tint: '#fef2f2', note: '#fecdd3' },
				{ title: 'Continue', prompt: 'What is working and should continue?', tint: '#eff6ff', note: '#bae6fd' },
			]),
	},
	{
		id: 'retro-msg',
		roles: ['pm', 'development', 'testing'],
		name: 'Retrospective: Mad, Sad, Glad',
		description: 'How the sprint felt, to talk about what frustrated, disappointed or pleased the team.',
		build: () =>
			retrospective('Mad, Sad, Glad', [
				{ title: 'Mad', prompt: 'What frustrated you?', tint: '#fef2f2', note: '#fecdd3' },
				{ title: 'Sad', prompt: 'What disappointed you?', tint: '#eff6ff', note: '#c7d2fe' },
				{ title: 'Glad', prompt: 'What made you happy?', tint: '#f0fdf4', note: '#bbf7d0' },
			]),
	},
	{
		id: 'retro-4l',
		roles: ['pm', 'development', 'testing'],
		name: 'Retrospective: 4Ls',
		description: 'Liked, Learned, Lacked and Longed for.',
		build: () =>
			retrospective('4Ls', [
				{ title: 'Liked', prompt: 'What did you like?', tint: '#f0fdf4', note: '#bbf7d0' },
				{ title: 'Learned', prompt: 'What did you learn?', tint: '#eff6ff', note: '#bae6fd' },
				{ title: 'Lacked', prompt: 'What was missing?', tint: '#fff7ed', note: '#fed7aa' },
				{ title: 'Longed for', prompt: 'What do you wish we had?', tint: '#f5f3ff', note: '#f5d0fe' },
			]),
	},
	{
		id: 'workflow',
		roles: ['development', 'testing', 'admin'],
		name: 'Workflow',
		description: 'A flowchart with a start, steps, a decision and an end, already connected.',
		build: workflow,
	},
	{
		id: 'design-doc',
		roles: ['development'],
		name: 'Design document',
		description: 'Context, goals, proposal, alternatives, risks and a decision log, with room for diagrams and review comments.',
		build: designDocument,
	},
	{
		id: 'daily-scrum',
		roles: ['pm', 'development'],
		name: 'Daily SCRUM',
		description:
			'Yesterday, today, blockers, and the topics and agreements to follow up. Start each day from the Daily panel to bring what is still open.',
		build: () => dailyFrame('Daily SCRUM', []),
	},
	{
		id: 'story-map',
		roles: ['pm'],
		name: 'User story map',
		description: 'Activities and their steps from left to right, and the stories for each step by release.',
		build: storyMap,
	},
	{
		id: 'priority-matrix',
		roles: ['pm', 'marketing'],
		name: 'Priority matrix',
		description: 'Impact and effort in four quadrants: quick wins, big bets, fill-ins and money pits.',
		build: priorityMatrix,
	},
	{
		id: 'sequence-diagram',
		roles: ['development'],
		name: 'Sequence diagram',
		description: 'Participants with their lifelines, and the calls and replies between them in order.',
		build: sequenceDiagram,
	},
	{
		id: 'roadmap',
		roles: ['pm'],
		name: 'Roadmap: Now, Next, Later',
		description: 'What the team works on now, next and later, without dates to defend.',
		build: roadmap,
	},
	{
		id: 'kickoff',
		roles: ['pm', 'admin'],
		name: 'Project kickoff',
		description: 'Goals, scope, people, risks and milestones agreed before starting.',
		build: kickoff,
	},
	{
		id: 'mind-map',
		roles: ['pm', 'marketing'],
		name: 'Brainstorm mind map',
		description: 'A central topic with ideas branching out; Tab adds an idea under the selected one, Enter one next to it.',
		build: brainstorm,
	},
	{
		id: 'test-plan',
		roles: ['testing'],
		name: 'Test plan',
		description: 'Scope, approach, devices and environments, risks, and when testing starts and ends.',
		build: testPlan,
	},
	{
		id: 'exploratory',
		roles: ['testing'],
		name: 'Exploratory testing session',
		description: 'A charter and setup, then notes, bugs, questions and ideas found while exploring.',
		build: exploratorySession,
	},
	{
		id: 'bug-triage',
		roles: ['testing', 'development'],
		name: 'Bug triage',
		description: 'New, needs info, accepted and won’t fix: move each bug where it belongs.',
		build: bugTriage,
	},
	{
		id: 'architecture',
		roles: ['development'],
		name: 'Architecture overview',
		description: 'Apps, API, jobs, database, queue and external services, already connected.',
		build: architecture,
	},
	{
		id: 'postmortem',
		roles: ['development', 'testing'],
		name: 'Incident postmortem',
		description: 'Summary, impact, timeline, root cause, what went well and action items.',
		build: postmortem,
	},
	{
		id: 'campaign',
		roles: ['marketing'],
		name: 'Campaign plan',
		description: 'Goal, audience, message, channels, budget and timeline, and metrics.',
		build: campaign,
	},
	{
		id: 'content-calendar',
		roles: ['marketing'],
		name: 'Content calendar',
		description: 'A table of what goes out each week on the blog, social and email, with owners and status.',
		build: contentCalendar,
	},
	{
		id: 'journey-map',
		roles: ['marketing', 'pm'],
		name: 'Customer journey map',
		description: 'Actions, touchpoints, feelings, pain points and opportunities at each stage.',
		build: journeyMap,
	},
	{
		id: 'meeting',
		roles: ['admin', 'pm'],
		name: 'Meeting agenda and notes',
		description: 'Agenda, notes, decisions, action items and a parking lot.',
		build: meeting,
	},
	{
		id: 'process-map',
		roles: ['admin'],
		name: 'Process map',
		description: 'Swimlanes for who does each step, with a decision and the way back.',
		build: swimlanes,
	},
	{
		id: 'raci',
		roles: ['admin', 'pm'],
		name: 'RACI matrix',
		description: 'Who is responsible, accountable, consulted and informed for each task.',
		build: raci,
	},
	{
		id: 'onboarding',
		roles: ['admin'],
		name: 'Onboarding checklist',
		description: 'Access, equipment, people and first tasks for someone new, with owners and dates.',
		build: onboarding,
	},
]
