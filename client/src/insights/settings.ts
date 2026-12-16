import { useCallback, useState } from 'react'
import type { EstimateScope } from './api'
import type { Lang } from './i18n'

export type BlockId = 'open' | 'closed' | 'eta' | 'statuses' | 'stuck' | 'times' | 'trajectory' | 'epics' | 'bugs'

export const BLOCKS: BlockId[] = ['open', 'closed', 'eta', 'statuses', 'stuck', 'bugs', 'times', 'trajectory', 'epics']

export type Period = 30 | 90 | 180 | 365 | 'all'

export type EpicView = 'pace' | 'status' | 'delivery'

export type Settings = {
	projectKey: string | null
	period: Period
	order: BlockId[]
	hidden: BlockId[]
	// Excluded issue type IDs per project; missing = defaults (bugs and epics).
	excluded: Record<string, string[]>
	bigText: boolean
	lang: Lang
	/** Set once the person picks a language here; until then Insights speaks Trackr's language, English. */
	langChosen?: boolean
	epicView: EpicView
	// Days typed per status in Customize, per project: { APP: { 'En revisión': 2 } }.
	statusDays: Record<string, Record<string, number>>
	// Saved view open per project (absent = General), and the estimate scope chosen per view.
	selectedView: Record<string, string | null>
	viewScope: Record<string, EstimateScope>
	// Show the bug breakdown on the General dashboard (views have their own switch).
	bugsGeneral: boolean
}

const DEFAULTS: Settings = {
	projectKey: null,
	period: 90,
	order: BLOCKS,
	hidden: [],
	excluded: {},
	bigText: false,
	lang: 'en', // Trackr's language (ProDash on its own followed the browser's)
	epicView: 'pace',
	statusDays: {},
	selectedView: {},
	viewScope: {},
	bugsGeneral: false,
}

const STORAGE_KEY = 'prodash-settings'

function load(): Settings {
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Settings>
		const merged = { ...DEFAULTS, ...saved }
		// a language saved along with other settings, without being picked, gives way to Trackr's
		if (!saved.langChosen) merged.lang = DEFAULTS.lang
		// Keep the order valid if blocks are added or removed in a new version:
		// a new block goes right after the one that precedes it by default.
		const order = merged.order.filter((id) => BLOCKS.includes(id))
		for (const id of BLOCKS) {
			if (order.includes(id)) continue
			const before = BLOCKS.slice(0, BLOCKS.indexOf(id)).reverse().find((b) => order.includes(b))
			order.splice(before ? order.indexOf(before) + 1 : 0, 0, id)
		}
		merged.order = order
		return merged
	} catch {
		return DEFAULTS
	}
}

export function useSettings() {
	const [settings, setSettings] = useState<Settings>(load)
	const update = useCallback((patch: Partial<Settings>) => {
		setSettings((current) => {
			const next = { ...current, ...patch, ...('lang' in patch ? { langChosen: true } : {}) }
			try {
				localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
			} catch {
				// Private mode or blocked storage: settings last for this visit only.
			}
			return next
		})
	}, [])
	return [settings, update] as const
}
