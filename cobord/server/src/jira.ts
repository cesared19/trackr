import type { SecretBox } from './crypto.js'
import type { Db } from './db.js'
import { HttpError } from './errors.js'
import { unreachable } from './net.js'
import { credentialsFor } from './acting.js'

export interface JiraConfig {
	url: string
	email: string
	token: string
	projectKey: string
	issueType: string
}

export type JiraAuth = Pick<JiraConfig, 'url' | 'email' | 'token'>

/** The Jira connection of a project, or null when it has none. */
export async function jiraConfig(db: Db, secrets: SecretBox, projectId: number): Promise<JiraConfig | null> {
	const { rows } = await db.query(
		'SELECT jira_url, jira_email, jira_token, jira_project_key, jira_issue_type FROM projects WHERE id = $1',
		[projectId],
	)
	const r = rows[0]
	if (!r?.jira_url || !r.jira_token) return null
	return {
		url: r.jira_url,
		email: r.jira_email,
		token: secrets.decrypt(r.jira_token),
		projectKey: r.jira_project_key,
		issueType: r.jira_issue_type,
	}
}

/** Calls Jira Cloud's REST API with the account's email and API token; failures become clear errors. */
export async function jiraRequest<T>(stored: JiraAuth, path: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
	const auth = await credentialsFor(stored)
	const headers: Record<string, string> = {
		Authorization: `Basic ${Buffer.from(`${auth.email}:${auth.token}`).toString('base64')}`,
		Accept: 'application/json',
	}
	if (init.json !== undefined) headers['Content-Type'] = 'application/json'
	let res: Response
	try {
		res = await fetch(`${auth.url}${path}`, {
			method: init.method ?? 'GET',
			headers,
			body: init.json === undefined ? undefined : JSON.stringify(init.json),
			signal: AbortSignal.timeout(20_000),
		})
	} catch (e) {
		throw unreachable('Jira', auth.url, e)
	}
	const text = await res.text()
	let data: unknown = null
	try {
		data = text ? JSON.parse(text) : null
	} catch {
		data = null
	}
	if (res.status === 401)
		throw new HttpError(502, 'Jira rejected the email or API token. Create a new token and save the connection again.')
	if (res.status === 403) throw new HttpError(502, "The Jira account doesn't have permission for this. Check its project permissions.")
	if (res.status === 404) throw new HttpError(404, 'Not found in Jira')
	if (!res.ok) throw new HttpError(502, `Jira: ${jiraMessage(data) ?? `error ${res.status}`}`)
	return data as T
}

function jiraMessage(data: unknown): string | null {
	if (!data || typeof data !== 'object') return null
	const d = data as { errorMessages?: string[]; errors?: Record<string, string> }
	const all = [...(d.errorMessages ?? []), ...Object.values(d.errors ?? {})]
	return all.length ? all.join('; ') : null
}

export interface JiraProject {
	key: string
	name: string
	issueTypes: string[]
}

interface RawProject {
	key: string
	name: string
	issueTypes?: { name: string; subtask?: boolean }[]
}

const toProject = (p: RawProject): JiraProject => ({
	key: p.key,
	name: p.name,
	issueTypes: (p.issueTypes ?? []).filter((t) => !t.subtask).map((t) => t.name),
})

/** The projects the account can see, with their issue types. */
export async function jiraProjects(auth: JiraAuth): Promise<JiraProject[]> {
	const r = await jiraRequest<{ values: RawProject[] }>(auth, '/rest/api/3/project/search?expand=issueTypes&maxResults=100&orderBy=name')
	return r.values.map(toProject)
}

export async function jiraProject(auth: JiraAuth, key: string): Promise<JiraProject> {
	return toProject(await jiraRequest<RawProject>(auth, `/rest/api/3/project/${encodeURIComponent(key)}`))
}

export interface IssueStatus {
	status: string
	/** Jira's status category: new, indeterminate or done. */
	category: string
}

export interface CreatedIssue extends IssueStatus {
	key: string
	url: string
}

/** Text as Atlassian Document Format: one paragraph per line, with an optional link at the end. */
export function adf(text: string, link?: { text: string; href: string }) {
	const paragraphs = text
		.split(/\n+/)
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }))
	if (link)
		paragraphs.push({
			type: 'paragraph',
			content: [{ type: 'text', text: link.text, marks: [{ type: 'link', attrs: { href: link.href } }] } as never],
		})
	return { type: 'doc', version: 1, content: paragraphs }
}

/**
 * Inside Trackr, co-bord reaches Trackr's Jira and Confluence APIs at Trackr's internal address
 * (COBORD_TRACKR_INTERNAL_URL, set by Trackr when it runs co-bord in its own process). People's browsers can't open
 * that address, so links to it are written relative: /browse/WEB-12 opens in Trackr wherever people use it.
 */
export const siteLink = (site: string) => {
	const internal = (process.env.COBORD_TRACKR_INTERNAL_URL ?? '').replace(/\/+$/, '')
	return internal && site.replace(/\/+$/, '') === internal ? '' : site.replace(/\/+$/, '')
}

export const issueUrl = (config: Pick<JiraConfig, 'url'>, key: string) => `${siteLink(config.url)}/browse/${key}`

export async function createIssue(
	config: JiraConfig,
	o: { summary: string; description: string; link?: { text: string; href: string } },
): Promise<CreatedIssue> {
	const summary = o.summary.replace(/\s+/g, ' ').trim().slice(0, 250) || 'Item from co-bord'
	const created = await jiraRequest<{ key: string }>(config, '/rest/api/3/issue', {
		method: 'POST',
		json: {
			fields: {
				project: { key: config.projectKey },
				issuetype: { name: config.issueType },
				summary,
				description: adf(o.description, o.link),
			},
		},
	})
	const status = await issueStatus(config, created.key).catch(() => ({ status: '', category: 'new' }))
	return { key: created.key, url: issueUrl(config, created.key), ...status }
}

export async function issueStatus(auth: JiraAuth, key: string): Promise<IssueStatus & { key: string }> {
	const issue = await jiraRequest<{ key: string; fields: { status?: { name?: string; statusCategory?: { key?: string } } } }>(
		auth,
		`/rest/api/3/issue/${encodeURIComponent(key)}?fields=status`,
	)
	return { key: issue.key, status: issue.fields.status?.name ?? '', category: issue.fields.status?.statusCategory?.key ?? '' }
}

/** The plain text of an Atlassian Document Format value: paragraphs and list items on their own lines. */
export function adfText(node: unknown): string {
	if (!node || typeof node !== 'object') return ''
	const n = node as { type?: string; text?: string; content?: unknown[]; attrs?: { text?: string } }
	if (n.type === 'text') return n.text ?? ''
	if (n.type === 'mention' || n.type === 'emoji') return n.attrs?.text ?? ''
	if (n.type === 'hardBreak') return '\n'
	const inner = (n.content ?? []).map(adfText)
	const block = ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'panel', 'tableRow']
	const joined = block.includes(n.type ?? '') ? inner.join('') : inner.join(n.type === 'doc' || n.type?.endsWith('List') ? '\n' : '')
	return n.type === 'listItem' ? `• ${joined}` : joined
}

// ---------- boards (Jira Software's Agile API) ----------

export interface AgileBoard {
	id: number
	name: string
	/** scrum or kanban (also simple, for team-managed projects). */
	type: string
	projectKey: string | null
}

interface RawBoard {
	id: number
	name: string
	type: string
	location?: { projectKey?: string }
}

const toBoard = (b: RawBoard): AgileBoard => ({ id: b.id, name: b.name, type: b.type, projectKey: b.location?.projectKey ?? null })

/** The Jira boards the account can see, optionally those whose name contains `name`. */
export async function agileBoards(auth: JiraAuth, name = ''): Promise<AgileBoard[]> {
	const q = new URLSearchParams({ maxResults: '50', ...(name ? { name } : {}) })
	const r = await jiraRequest<{ values: RawBoard[] }>(auth, `/rest/agile/1.0/board?${q}`)
	return r.values.map(toBoard)
}

export async function agileBoard(auth: JiraAuth, id: number): Promise<AgileBoard> {
	return toBoard(await jiraRequest<RawBoard>(auth, `/rest/agile/1.0/board/${id}`))
}

export interface KanbanStatus {
	id: string
	name: string
	category: string
}

export interface KanbanColumn {
	name: string
	statuses: KanbanStatus[]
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

export interface Sprint {
	id: number
	name: string
	endDate: string | null
	goal: string | null
}

export interface KanbanData {
	board: AgileBoard
	sprint: Sprint | null
	/** A scrum board without an active sprint: nothing to show. */
	noActiveSprint: boolean
	columns: KanbanColumn[]
	issues: KanbanIssue[]
	/** More issues match than are shown. */
	truncated: boolean
}

/** The most issues a Kanban block shows. */
export const MAX_KANBAN_ISSUES = 300
const ISSUE_FIELDS = 'summary,status,assignee,priority,issuetype'

interface RawIssue {
	key: string
	fields: {
		summary?: string
		status?: { id?: string; name?: string; statusCategory?: { key?: string } }
		assignee?: { accountId: string; displayName?: string } | null
		priority?: { name?: string } | null
		issuetype?: { name?: string } | null
		description?: unknown
		reporter?: { displayName?: string } | null
		created?: string
		updated?: string
	}
}

const toIssue = (auth: JiraAuth, i: RawIssue): KanbanIssue => ({
	key: i.key,
	url: issueUrl(auth, i.key),
	summary: i.fields.summary ?? '',
	statusId: i.fields.status?.id ?? '',
	status: i.fields.status?.name ?? '',
	category: i.fields.status?.statusCategory?.key ?? '',
	assignee: i.fields.assignee ? { accountId: i.fields.assignee.accountId, name: i.fields.assignee.displayName ?? '' } : null,
	priority: i.fields.priority?.name ?? null,
	type: i.fields.issuetype?.name ?? null,
})

/** Issues of a board (or of its sprint) page by page, up to MAX_KANBAN_ISSUES. */
async function boardIssues(auth: JiraAuth, path: string, jql: string): Promise<{ issues: KanbanIssue[]; truncated: boolean }> {
	const issues: KanbanIssue[] = []
	for (let startAt = 0; ; ) {
		const q = new URLSearchParams({ fields: ISSUE_FIELDS, maxResults: '50', startAt: String(startAt), ...(jql ? { jql } : {}) })
		const r = await jiraRequest<{ issues: RawIssue[]; total?: number; isLast?: boolean }>(auth, `${path}?${q}`)
		issues.push(...r.issues.map((i) => toIssue(auth, i)))
		startAt += r.issues.length
		const done = !r.issues.length || r.isLast === true || (r.total !== undefined && startAt >= r.total)
		if (done) return { issues: issues.slice(0, MAX_KANBAN_ISSUES), truncated: issues.length > MAX_KANBAN_ISSUES }
		if (issues.length >= MAX_KANBAN_ISSUES) return { issues: issues.slice(0, MAX_KANBAN_ISSUES), truncated: true }
	}
}

/** Combines the block's filter with co-bord's own conditions. */
const andJql = (...parts: string[]) =>
	parts
		.map((p) => p.trim())
		.filter(Boolean)
		.map((p) => `(${p})`)
		.join(' AND ')

/**
 * A board as a Kanban: its columns (from the board's configuration) and its issues. Scrum boards show the active
 * sprint; Kanban boards their issues, leaving out the ones done more than two weeks ago (Jira hides them too).
 * `jql` narrows it further.
 */
export async function kanban(auth: JiraAuth, boardId: number, jql = ''): Promise<KanbanData> {
	const [board, config, statuses] = await Promise.all([
		agileBoard(auth, boardId),
		jiraRequest<{ columnConfig?: { columns?: { name: string; statuses?: { id: string }[] }[] } }>(
			auth,
			`/rest/agile/1.0/board/${boardId}/configuration`,
		),
		jiraRequest<{ id: string; name: string; statusCategory?: { key?: string } }[]>(auth, '/rest/api/3/status'),
	])
	const byId = new Map(statuses.map((s) => [String(s.id), { id: String(s.id), name: s.name, category: s.statusCategory?.key ?? '' }]))
	const columns = (config.columnConfig?.columns ?? [])
		.map((c) => ({
			name: c.name,
			statuses: (c.statuses ?? []).map((s) => byId.get(String(s.id)) ?? { id: String(s.id), name: '', category: '' }),
		}))
		.filter((c) => c.statuses.length)
	let sprint: Sprint | null = null
	let result: { issues: KanbanIssue[]; truncated: boolean } = { issues: [], truncated: false }
	let noActiveSprint = false
	if (board.type === 'scrum') {
		const sprints = await jiraRequest<{ values: { id: number; name: string; endDate?: string; goal?: string }[] }>(
			auth,
			`/rest/agile/1.0/board/${boardId}/sprint?state=active`,
		)
		const s = sprints.values[0]
		if (s) {
			sprint = { id: s.id, name: s.name, endDate: s.endDate ?? null, goal: s.goal || null }
			result = await boardIssues(auth, `/rest/agile/1.0/board/${boardId}/sprint/${s.id}/issue`, jql)
		} else noActiveSprint = true
	} else {
		result = await boardIssues(auth, `/rest/agile/1.0/board/${boardId}/issue`, andJql(jql, 'statusCategory != Done OR updated >= -14d'))
	}
	// issues whose status isn't on the board (unmapped) aren't shown, like in Jira
	const shown = new Set(columns.flatMap((c) => c.statuses.map((s) => s.id)))
	return { board, sprint, noActiveSprint, columns, issues: result.issues.filter((i) => shown.has(i.statusId)), truncated: result.truncated }
}

/** Whether the issue is one of the board's (in its sprint, for scrum boards) and matches the filter: what can be changed from it. */
export async function boardHasIssue(auth: JiraAuth, boardId: number, key: string, jql = ''): Promise<boolean> {
	const q = new URLSearchParams({ fields: 'status', maxResults: '1', jql: andJql(jql, `key = "${key}"`) })
	const r = await jiraRequest<{ issues: RawIssue[] }>(auth, `/rest/agile/1.0/board/${boardId}/issue?${q}`)
	return r.issues.length > 0
}

export interface IssueDetail extends KanbanIssue {
	description: string
	reporter: string | null
	created: string | null
	updated: string | null
	comments: { id: string; author: string; text: string; created: string }[]
	commentTotal: number
}

export async function issueDetail(auth: JiraAuth, key: string): Promise<IssueDetail> {
	const k = encodeURIComponent(key)
	const [issue, comments] = await Promise.all([
		jiraRequest<RawIssue>(auth, `/rest/api/3/issue/${k}?fields=${ISSUE_FIELDS},description,reporter,created,updated`),
		jiraRequest<{ comments: { id: string; author?: { displayName?: string }; body?: unknown; created: string }[]; total?: number }>(
			auth,
			`/rest/api/3/issue/${k}/comment?orderBy=-created&maxResults=20`,
		),
	])
	return {
		...toIssue(auth, issue),
		description: adfText(issue.fields.description).trim(),
		reporter: issue.fields.reporter?.displayName ?? null,
		created: issue.fields.created ?? null,
		updated: issue.fields.updated ?? null,
		comments: comments.comments.map((c) => ({
			id: c.id,
			author: c.author?.displayName ?? '',
			text: adfText(c.body).trim(),
			created: c.created,
		})),
		commentTotal: comments.total ?? comments.comments.length,
	}
}

export interface Transition {
	id: string
	name: string
	to: KanbanStatus
}

export async function transitions(auth: JiraAuth, key: string): Promise<Transition[]> {
	const r = await jiraRequest<{
		transitions: { id: string; name: string; to: { id: string; name: string; statusCategory?: { key?: string } } }[]
	}>(auth, `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`)
	return r.transitions.map((t) => ({
		id: t.id,
		name: t.name,
		to: { id: String(t.to.id), name: t.to.name, category: t.to.statusCategory?.key ?? '' },
	}))
}

export async function transition(auth: JiraAuth, key: string, transitionId: string) {
	await jiraRequest(auth, `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, {
		method: 'POST',
		json: { transition: { id: transitionId } },
	})
}

/** People an issue (or new issues of a project) can be assigned to. */
export async function assignableUsers(
	auth: JiraAuth,
	o: { issueKey?: string; projectKey?: string; query?: string },
): Promise<KanbanPerson[]> {
	const q = new URLSearchParams({
		maxResults: '20',
		...(o.issueKey ? { issueKey: o.issueKey } : { project: o.projectKey ?? '' }),
		...(o.query ? { query: o.query } : {}),
	})
	const users = await jiraRequest<{ accountId: string; displayName?: string; accountType?: string; active?: boolean }[]>(
		auth,
		`/rest/api/3/user/assignable/search?${q}`,
	)
	return users
		.filter((u) => u.active !== false && u.accountType !== 'app')
		.map((u) => ({ accountId: u.accountId, name: u.displayName ?? '' }))
}

export async function assign(auth: JiraAuth, key: string, accountId: string | null) {
	await jiraRequest(auth, `/rest/api/3/issue/${encodeURIComponent(key)}/assignee`, { method: 'PUT', json: { accountId } })
}

export async function addComment(auth: JiraAuth, key: string, text: string, link?: { text: string; href: string }) {
	await jiraRequest(auth, `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', json: { body: adf(text, link) } })
}

/** Creates an issue in a Jira project, with an issue type and optionally an assignee, in a sprint when given. */
export async function createBoardIssue(
	auth: JiraAuth,
	o: {
		projectKey: string
		issueType: string
		summary: string
		description: string
		assignee?: string | null
		sprintId?: number | null
		link?: { text: string; href: string }
	},
): Promise<KanbanIssue> {
	const created = await jiraRequest<{ key: string }>(auth, '/rest/api/3/issue', {
		method: 'POST',
		json: {
			fields: {
				project: { key: o.projectKey },
				issuetype: { name: o.issueType },
				summary: o.summary.replace(/\s+/g, ' ').trim().slice(0, 250),
				description: adf(o.description, o.link),
				...(o.assignee ? { assignee: { accountId: o.assignee } } : {}),
			},
		},
	})
	if (o.sprintId) await jiraRequest(auth, `/rest/agile/1.0/sprint/${o.sprintId}/issue`, { method: 'POST', json: { issues: [created.key] } })
	return toIssue(auth, await jiraRequest<RawIssue>(auth, `/rest/api/3/issue/${encodeURIComponent(created.key)}?fields=${ISSUE_FIELDS}`))
}
