import type { HocuspocusProvider } from '@hocuspocus/provider'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'

export type TopicKind = 'topic' | 'agreement'
export type TopicStatus = 'open' | 'in_progress' | 'blocked' | 'done'
export type TopicPriority = 'high' | 'medium' | 'low'

export interface TopicNote {
	id: number
	day: string
	text: string
	userId: number | null
	author: string
	createdAt: string
	editedAt: string | null
}

/** A topic or an agreement a team follows up in its dailies, outside Jira. */
export interface Topic {
	id: number
	kind: TopicKind
	title: string
	status: TopicStatus
	priority: TopicPriority
	ownerId: number | null
	ownerName: string | null
	ownerColor: string | null
	dueDate: string | null
	parentId: number | null
	jira: { key: string; url: string; status: string; category: string } | null
	createdBy: string | null
	createdAt: string
	closedAt: string | null
	notes: TopicNote[]
}

export interface Daily {
	day: string
	frameId: string | null
}

export const STATUS: Record<TopicStatus, { label: string; color: string }> = {
	open: { label: 'Open', color: '#3b82f6' },
	in_progress: { label: 'In progress', color: '#d97706' },
	blocked: { label: 'Blocked', color: '#dc2626' },
	done: { label: 'Done', color: '#16a34a' },
}

export const PRIORITY: Record<TopicPriority, { label: string; color: string }> = {
	high: { label: 'High', color: '#dc2626' },
	medium: { label: 'Medium', color: '#d97706' },
	low: { label: 'Low', color: '#6b7280' },
}

export const KIND_LABEL: Record<TopicKind, string> = { topic: 'Topic', agreement: 'Agreement' }

const pad = (n: number) => String(n).padStart(2, '0')

/** Today in the person's own calendar, as 2026-12-01: dailies follow the team's clock, not the server's. */
export function today(): string {
	const d = new Date()
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 2026-12-01 as "Tue, Dec 1". */
export function dayLabel(day: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
	const [y, m, d] = day.split('-').map(Number)
	return new Date(y, m - 1, d).toLocaleDateString(undefined, opts)
}

export const isOverdue = (t: Pick<Topic, 'status' | 'dueDate'>, on = today()) => t.status !== 'done' && !!t.dueDate && t.dueDate < on
export const isDueToday = (t: Pick<Topic, 'status' | 'dueDate'>, on = today()) => t.status !== 'done' && t.dueDate === on

/** Overdue first, then by due date, then by priority, then the oldest. */
export function byUrgency(a: Topic, b: Topic): number {
	const rank = (t: Topic) => (t.status === 'done' ? 2 : isOverdue(t) ? 0 : 1)
	const prio = { high: 0, medium: 1, low: 2 }
	return rank(a) - rank(b) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || prio[a.priority] - prio[b.priority] || a.id - b.id
}

/** A board's topics and dailies, reloaded when someone changes them (the server says so) and every minute. */
export function useTopics(boardId: string, provider: HocuspocusProvider, enabled = true) {
	const [state, setState] = useState<{ topics: Topic[]; dailies: Daily[] } | null>(null)
	const reload = useCallback(async () => {
		if (!enabled) return setState({ topics: [], dailies: [] })
		try {
			setState(await api<{ topics: Topic[]; dailies: Daily[] }>(`/api/boards/${boardId}/topics`))
		} catch {
			/* keep what we have */
		}
	}, [boardId, enabled])
	useEffect(() => {
		void reload()
		const onStateless = ({ payload }: { payload: string }) => payload === 'topics' && void reload()
		provider.on('stateless', onStateless)
		const id = setInterval(reload, 60_000)
		return () => {
			provider.off('stateless', onStateless)
			clearInterval(id)
		}
	}, [provider, reload])
	return { topics: state?.topics ?? [], dailies: state?.dailies ?? [], loaded: state !== null, reload }
}

export interface TopicInput {
	kind?: TopicKind
	title?: string
	status?: TopicStatus
	priority?: TopicPriority
	ownerId?: number | null
	dueDate?: string | null
	parentId?: number | null
}

export const topicApi = (boardId: string) => ({
	create: (input: TopicInput & { note?: string; day?: string; jiraKey?: string }) =>
		api<{ id: number }>(`/api/boards/${boardId}/topics`, { method: 'POST', body: input }),
	update: (id: number, input: TopicInput) => api(`/api/boards/${boardId}/topics/${id}`, { method: 'PUT', body: input }),
	remove: (id: number) => api(`/api/boards/${boardId}/topics/${id}`, { method: 'DELETE' }),
	addNote: (id: number, text: string, day: string) =>
		api(`/api/boards/${boardId}/topics/${id}/notes`, { method: 'POST', body: { text, day } }),
	editNote: (noteId: number, text: string) => api(`/api/boards/${boardId}/topic-notes/${noteId}`, { method: 'PUT', body: { text } }),
	removeNote: (noteId: number) => api(`/api/boards/${boardId}/topic-notes/${noteId}`, { method: 'DELETE' }),
	recordDaily: (day: string, frameId: string) => api(`/api/boards/${boardId}/dailies`, { method: 'POST', body: { day, frameId } }),
	jira: (id: number, boardUrl: string) =>
		api<{ key: string; url: string }>(`/api/boards/${boardId}/topics/${id}/jira`, { method: 'POST', body: { boardUrl } }),
	publish: (day: string, boardUrl: string) =>
		api<{ url: string; updated: boolean }>(`/api/boards/${boardId}/dailies/${day}/confluence`, { method: 'POST', body: { boardUrl } }),
})

/**
 * Whether a note sits in a daily's "Topics to revisit" (topic) or "Agreements to follow up" (agreement) frame:
 * the smallest frame its middle is in, inside a daily's frame (one started here, or a frame called "Daily…").
 */
export function dailyDropKind(
	el: { x: number; y: number; w: number; h: number },
	frames: { id: string; x: number; y: number; w: number; h: number; title: string }[],
	dailyFrameIds: Set<string>,
): 'topic' | 'agreement' | null {
	const cx = el.x + el.w / 2
	const cy = el.y + el.h / 2
	const holds = (f: { x: number; y: number; w: number; h: number }, px: number, py: number) =>
		px >= f.x && px <= f.x + f.w && py >= f.y && py <= f.y + f.h
	const sub = frames.filter((f) => holds(f, cx, cy)).sort((a, b) => a.w * a.h - b.w * b.h)[0]
	if (!sub) return null
	const title = sub.title.trim().toLowerCase()
	const kind = title.includes('agreement') ? 'agreement' : title.includes('topic') ? 'topic' : null
	if (!kind) return null
	const inDaily = frames.some(
		(f) =>
			f.id !== sub.id && (dailyFrameIds.has(f.id) || /^daily\b/i.test(f.title.trim())) && holds(f, sub.x + sub.w / 2, sub.y + sub.h / 2),
	)
	return inDaily ? kind : null
}
