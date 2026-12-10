import type { HocuspocusProvider } from '@hocuspocus/provider'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from '../lib/api'

export interface KanbanStatus {
	id: string
	name: string
	category: string
}

export interface KanbanPerson {
	accountId: string
	name: string
}

export interface KanbanIssue {
	key: string
	url: string
	summary: string
	statusId: string
	status: string
	category: string
	assignee: KanbanPerson | null
	priority: string | null
	type: string | null
}

export interface KanbanData {
	board: { id: number; name: string; type: string; projectKey: string | null }
	sprint: { id: number; name: string; endDate: string | null; goal: string | null } | null
	noActiveSprint: boolean
	columns: { name: string; statuses: KanbanStatus[] }[]
	issues: KanbanIssue[]
	truncated: boolean
}

export interface Transition {
	id: string
	name: string
	to: KanbanStatus
}

export interface IssueDetail extends KanbanIssue {
	description: string
	reporter: string | null
	created: string | null
	updated: string | null
	comments: { id: string; author: string; text: string; created: string }[]
	commentTotal: number
	transitions: Transition[]
}

export interface AgileBoard {
	id: number
	name: string
	type: string
	projectKey: string | null
}

/** The last Kanban read for each block, so the PNG export can draw it. */
export const lastKanban = new Map<string, KanbanData>()

/** What Kanban blocks need from the board around them. */
export interface KanbanEnv {
	boardId: string
	provider: HocuspocusProvider | null
	canEdit: boolean
	/** Issue keys followed up as daily topics, to mark their cards. */
	trackedKeys: Set<string>
	openIssue: (elementId: string, key: string) => void
	createIn: (elementId: string, column: string) => void
	setJql: (elementId: string, jql: string) => void
}

export const KanbanContext = createContext<KanbanEnv | null>(null)
export const useKanbanEnv = () => useContext(KanbanContext)

export const boardUrl = (boardId: string) => `${window.location.origin}/boards/${boardId}`

/** A Kanban block's issues, read again when someone changes them through co-bord (the server says so) and every minute. */
export function useKanban(
	boardId: string,
	elementId: string,
	provider: HocuspocusProvider | null,
	jql: string | undefined,
	enabled: boolean,
) {
	const [data, setData] = useState<KanbanData | null>(() => lastKanban.get(elementId) ?? null)
	const [error, setError] = useState('')
	const [loading, setLoading] = useState(false)
	const reload = useCallback(
		async (fresh = false) => {
			if (!enabled) return
			setLoading(true)
			try {
				const d = await api<KanbanData>(`/api/boards/${boardId}/kanban/${encodeURIComponent(elementId)}${fresh ? '?fresh=1' : ''}`)
				lastKanban.set(elementId, d)
				setData(d)
				setError('')
			} catch (e) {
				setError((e as Error).message)
			} finally {
				setLoading(false)
			}
		},
		[boardId, elementId, enabled],
	)
	useEffect(() => {
		// the filter is part of the element: read again when it changes (the server reads it from the board)
		const id = setTimeout(() => void reload(), jql === undefined ? 0 : 400)
		return () => clearTimeout(id)
	}, [reload, jql])
	useEffect(() => {
		if (!provider) return
		const onStateless = ({ payload }: { payload: string }) => payload === 'kanban' && void reload()
		provider.on('stateless', onStateless)
		const id = setInterval(() => void reload(), 60_000)
		return () => {
			provider.off('stateless', onStateless)
			clearInterval(id)
		}
	}, [provider, reload])
	return { data, error, loading, reload, setData }
}

export const kanbanApi = (boardId: string, elementId: string) => {
	const base = `/api/boards/${boardId}/kanban/${encodeURIComponent(elementId)}`
	return {
		issue: (key: string) => api<IssueDetail>(`${base}/issues/${key}`),
		move: (key: string, column: string | null, transitionId?: string) =>
			api<{ moved: boolean; status?: KanbanStatus; choose?: Transition[] }>(`${base}/issues/${key}/move`, {
				method: 'POST',
				body: { ...(column ? { column } : {}), boardUrl: boardUrl(boardId), ...(transitionId ? { transitionId } : {}) },
			}),
		assignable: (q: string, key?: string) =>
			api<{ users: KanbanPerson[] }>(`${base}/assignable?q=${encodeURIComponent(q)}${key ? `&key=${key}` : ''}`).then((r) => r.users),
		assign: (key: string, person: KanbanPerson | null) =>
			api(`${base}/issues/${key}/assignee`, {
				method: 'PUT',
				body: { accountId: person?.accountId ?? null, name: person?.name ?? '', boardUrl: boardUrl(boardId) },
			}),
		comment: (key: string, text: string) =>
			api(`${base}/issues/${key}/comments`, { method: 'POST', body: { text, boardUrl: boardUrl(boardId) } }),
		newIssueOptions: () =>
			api<{ projectKey: string; projectName: string; issueTypes: string[]; issueType: string | null }>(`${base}/new-issue`),
		create: (input: { summary: string; issueType: string; column?: string; assignee?: string | null; description?: string }) =>
			api<KanbanIssue>(`${base}/issues`, { method: 'POST', body: { ...input, boardUrl: boardUrl(boardId) } }),
	}
}

export const searchJiraBoards = (boardId: string, q: string) =>
	api<{ boards: AgileBoard[] }>(`/api/boards/${boardId}/jira/boards?q=${encodeURIComponent(q)}`).then((r) => r.boards)

/** Jira's colors for its status categories. */
export const CATEGORY_COLOR: Record<string, { bg: string; fg: string; darkBg: string; darkFg: string }> = {
	new: { bg: '#dfe1e6', fg: '#42526e', darkBg: '#374151', darkFg: '#d1d5db' },
	indeterminate: { bg: '#deebff', fg: '#0747a6', darkBg: '#1c2b41', darkFg: '#85b8ff' },
	done: { bg: '#e3fcef', fg: '#006644', darkBg: '#1c3329', darkFg: '#7ee2b8' },
}

export const PRIORITY_COLOR: Record<string, string> = {
	Highest: '#dc2626',
	High: '#ea580c',
	Medium: '#d97706',
	Low: '#2563eb',
	Lowest: '#6b7280',
}

/** "Alice Doe" as "AD". */
export const initials = (name: string) =>
	name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((w) => w[0]!.toUpperCase())
		.join('') || '?'

/** A steady color for a person, from their name. */
export function personColor(name: string): string {
	let h = 0
	for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360
	return `hsl(${h} 55% 45%)`
}

/** The column an issue is in: the one with its status. */
export const columnOf = (data: KanbanData, issue: Pick<KanbanIssue, 'statusId'>) =>
	data.columns.findIndex((c) => c.statuses.some((s) => s.id === issue.statusId))
