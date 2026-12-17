import { CalendarCheck, Columns3, ExternalLink, LoaderCircle, RefreshCw, Send, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { CATEGORY_COLOR, initials, type IssueDetail, type KanbanPerson, kanbanApi, personColor } from './kanban'
import { named } from '../lib/trackr'

const when = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const field =
	'w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm focus:border-brand-600 focus:outline-none dark:border-gray-600 dark:bg-gray-800'
const aside =
	'absolute top-0 right-0 bottom-0 z-30 flex w-full max-w-sm flex-col border-l border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900'

function Header({ title, onClose, children }: { title: React.ReactNode; onClose: () => void; children?: React.ReactNode }) {
	return (
		<div className="flex items-center justify-between gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
			<h2 className="flex min-w-0 items-center gap-2 font-semibold">
				<Columns3 size={18} className="shrink-0 text-[#0c66e4] dark:text-[#579dff]" />
				<span className="truncate">{title}</span>
			</h2>
			<span className="flex items-center gap-0.5">
				{children}
				<button type="button" onClick={onClose} className="rounded p-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">
					<X size={18} />
					<span className="sr-only">Close</span>
				</button>
			</span>
		</div>
	)
}

/** Picks a person Jira lets the issue be assigned to, searching as you type. */
function AssigneePicker({
	search,
	current,
	disabled,
	onPick,
}: {
	search: (q: string) => Promise<KanbanPerson[]>
	current: KanbanPerson | null
	disabled?: boolean
	onPick: (p: KanbanPerson | null) => void
}) {
	const [open, setOpen] = useState(false)
	const [query, setQuery] = useState('')
	const [people, setPeople] = useState<KanbanPerson[] | null>(null)
	const [error, setError] = useState('')
	useEffect(() => {
		if (!open) return
		let cancelled = false
		const id = setTimeout(() => {
			search(query)
				.then((p) => !cancelled && (setPeople(p), setError('')))
				.catch((e) => !cancelled && setError((e as Error).message))
		}, 250)
		return () => {
			cancelled = true
			clearTimeout(id)
		}
	}, [open, query, search])
	return (
		<div className="relative">
			<button
				type="button"
				disabled={disabled}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className="flex w-full items-center gap-2 rounded-md border border-gray-300 px-2 py-1.5 text-left text-sm hover:border-gray-400 disabled:opacity-60 dark:border-gray-600"
			>
				<Person person={current} />
				<span className="min-w-0 flex-1 truncate">{current?.name ?? 'Unassigned'}</span>
			</button>
			{open && (
				<div className="absolute inset-x-0 top-full z-10 mt-1 rounded-md border border-gray-200 bg-white p-1.5 shadow-lg dark:border-gray-700 dark:bg-gray-800">
					<input
						aria-label="Search people"
						autoFocus
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="Search people"
						className={field}
					/>
					{error && <p className="px-1 pt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
					<ul className="mt-1 max-h-48 overflow-auto">
						<li>
							<button
								type="button"
								onClick={() => {
									setOpen(false)
									onPick(null)
								}}
								className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-700"
							>
								<Person person={null} /> Unassigned
							</button>
						</li>
						{people?.map((p) => (
							<li key={p.accountId}>
								<button
									type="button"
									onClick={() => {
										setOpen(false)
										onPick(p)
									}}
									className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-700"
								>
									<Person person={p} /> {p.name}
								</button>
							</li>
						))}
						{people?.length === 0 && <li className="px-1.5 py-1 text-xs text-gray-500">Nobody found.</li>}
					</ul>
				</div>
			)}
		</div>
	)
}

function Person({ person }: { person: KanbanPerson | null }) {
	return person ? (
		<span
			className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
			style={{ background: personColor(person.name) }}
		>
			{initials(person.name)}
		</span>
	) : (
		<span className="h-6 w-6 shrink-0 rounded-full border border-dashed border-gray-400" />
	)
}

/**
 * An issue of a Kanban block: its status, assignee, description and latest comments. Editors move it (any
 * transition Jira offers), assign it, comment, and follow it up in the daily.
 */
export function JiraIssuePanel({
	boardId,
	elementId,
	issueKey,
	canEdit,
	dark,
	trackedTopic,
	onTrack,
	onOpenTopic,
	onClose,
}: {
	boardId: string
	elementId: string
	issueKey: string
	canEdit: boolean
	dark: boolean
	trackedTopic: number | null
	onTrack: (issue: IssueDetail) => Promise<void>
	onOpenTopic: (id: number) => void
	onClose: () => void
}) {
	const k = kanbanApi(boardId, elementId)
	const [issue, setIssue] = useState<IssueDetail | null>(null)
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)
	const [comment, setComment] = useState('')
	const [loading, setLoading] = useState(true)

	const load = useCallback(() => {
		setLoading(true)
		kanbanApi(boardId, elementId)
			.issue(issueKey)
			.then((d) => {
				setIssue(d)
				setError('')
			})
			.catch((e: Error) => setError(e.message))
			.finally(() => setLoading(false))
	}, [boardId, elementId, issueKey])
	useEffect(() => {
		setIssue(null)
		load()
	}, [load])

	const act = async (fn: () => Promise<unknown>) => {
		setBusy(true)
		try {
			await fn()
			setError('')
			load()
		} catch (e) {
			setError((e as Error).message)
		} finally {
			setBusy(false)
		}
	}
	const search = useCallback((q: string) => kanbanApi(boardId, elementId).assignable(q, issueKey), [boardId, elementId, issueKey])
	const cat = issue ? (CATEGORY_COLOR[issue.category] ?? CATEGORY_COLOR.new) : null

	return (
		<aside data-ui aria-label={named("Jira issue")} onPointerDown={(e) => e.stopPropagation()} className={aside}>
			<Header title={issueKey} onClose={onClose}>
				<button
					type="button"
					onClick={load}
					disabled={loading}
					title="Reload"
					className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800"
				>
					<RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
					<span className="sr-only">Reload</span>
				</button>
				{issue && (
					<a
						href={issue.url}
						target="_blank"
						rel="noopener noreferrer"
						title={named("Open in Jira")}
						className="rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-800 dark:hover:text-white"
					>
						<ExternalLink size={16} />
						<span className="sr-only">{named("Open in Jira")}</span>
					</a>
				)}
			</Header>
			<div className="relative flex-1 space-y-4 overflow-auto p-4 text-sm">
				{error && (
					<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700 dark:bg-red-900/30 dark:text-red-300">
						{error}
					</p>
				)}
				{!issue && loading && (
					<p className="flex items-center gap-2 text-gray-500">
						<LoaderCircle size={16} className="animate-spin" /> {named("Loading from Jira…")}
					</p>
				)}
				{issue && cat && (
					<>
						<section className="space-y-1">
							<h3 className="text-base font-semibold break-words">{issue.summary}</h3>
							<p className="text-xs text-gray-500">
								{[issue.type, issue.priority && `${issue.priority} priority`, issue.reporter && `reported by ${issue.reporter}`]
									.filter(Boolean)
									.join(' · ')}
							</p>
						</section>

						<section className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
							<span className="text-xs font-medium text-gray-500">Status</span>
							{canEdit && issue.transitions.length > 0 ? (
								<select
									aria-label="Status"
									disabled={busy}
									value=""
									onChange={(e) => {
										const t = issue.transitions.find((x) => x.id === e.target.value)
										if (!t) return
										void act(() => k.move(issueKey, null, t.id))
									}}
									className={field}
									style={{ background: dark ? cat.darkBg : cat.bg, color: dark ? cat.darkFg : cat.fg }}
								>
									<option value="">{issue.status}</option>
									{issue.transitions.map((t) => (
										<option key={t.id} value={t.id}>
											{t.name === t.to.name ? t.to.name : `${t.name} → ${t.to.name}`}
										</option>
									))}
								</select>
							) : (
								<span
									className="w-fit rounded px-1.5 py-0.5 text-xs font-medium"
									style={{ background: dark ? cat.darkBg : cat.bg, color: dark ? cat.darkFg : cat.fg }}
								>
									{issue.status}
								</span>
							)}
							<span className="text-xs font-medium text-gray-500">Assignee</span>
							<AssigneePicker
								search={search}
								current={issue.assignee}
								disabled={!canEdit || busy}
								onPick={(p) => void act(() => k.assign(issueKey, p))}
							/>
						</section>

						<section className="flex flex-wrap gap-2">
							{trackedTopic !== null ? (
								<button
									type="button"
									onClick={() => onOpenTopic(trackedTopic)}
									className="flex items-center gap-1.5 rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-medium hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-800"
								>
									<CalendarCheck size={14} /> Open in the daily
								</button>
							) : (
								canEdit && (
									<button
										type="button"
										disabled={busy}
										onClick={() => void act(() => onTrack(issue))}
										title="Follow it up in the dailies, as a topic with this issue"
										className="flex items-center gap-1.5 rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-medium hover:bg-gray-50 disabled:opacity-60 dark:border-gray-600 dark:hover:bg-gray-800"
									>
										<CalendarCheck size={14} /> Track in the daily
									</button>
								)
							)}
						</section>

						{issue.description && (
							<section>
								<h4 className="text-xs font-semibold tracking-wide text-gray-500 uppercase">Description</h4>
								<p className="mt-1 whitespace-pre-wrap text-gray-700 dark:text-gray-300">{issue.description}</p>
							</section>
						)}

						<section className="space-y-2">
							<h4 className="text-xs font-semibold tracking-wide text-gray-500 uppercase">
								Comments{issue.commentTotal ? ` (${issue.commentTotal})` : ''}
							</h4>
							{canEdit && (
								<form
									className="space-y-1.5"
									onSubmit={(e) => {
										e.preventDefault()
										const text = comment.trim()
										if (!text) return
										void act(async () => {
											await k.comment(issueKey, text)
											setComment('')
										})
									}}
								>
									<textarea
										aria-label="Comment"
										value={comment}
										onChange={(e) => setComment(e.target.value)}
										rows={2}
										placeholder={named("Add a comment in Jira")}
										className={field}
									/>
									<button
										type="submit"
										disabled={busy || !comment.trim()}
										className="flex items-center gap-1.5 rounded-md bg-brand-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
									>
										<Send size={13} /> Comment
									</button>
								</form>
							)}
							{!issue.comments.length && <p className="text-gray-500">No comments yet.</p>}
							<ol className="space-y-2">
								{issue.comments.map((c) => (
									<li key={c.id} className="rounded-lg border border-gray-200 p-2.5 dark:border-gray-700">
										<p className="text-xs text-gray-500">
											{c.author} · {when(c.created)}
										</p>
										<p className="mt-1 whitespace-pre-wrap">{c.text}</p>
									</li>
								))}
							</ol>
						</section>
					</>
				)}
			</div>
		</aside>
	)
}

/** Creates an issue in a column of a Kanban block: in the Jira board's project, and in its sprint for scrum boards. */
export function NewJiraIssuePanel({
	boardId,
	elementId,
	column,
	onCreated,
	onClose,
}: {
	boardId: string
	elementId: string
	column: string
	onCreated: (key: string) => void
	onClose: () => void
}) {
	const k = kanbanApi(boardId, elementId)
	const [options, setOptions] = useState<{
		projectKey: string
		projectName: string
		issueTypes: string[]
		issueType: string | null
	} | null>(null)
	const [summary, setSummary] = useState('')
	const [description, setDescription] = useState('')
	const [type, setType] = useState('')
	const [assignee, setAssignee] = useState<KanbanPerson | null>(null)
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)
	useEffect(() => {
		kanbanApi(boardId, elementId)
			.newIssueOptions()
			.then((o) => {
				setOptions(o)
				setType(o.issueType ?? o.issueTypes[0] ?? '')
			})
			.catch((e: Error) => setError(e.message))
	}, [boardId, elementId])
	const search = useCallback((q: string) => kanbanApi(boardId, elementId).assignable(q), [boardId, elementId])

	return (
		<aside data-ui aria-label={named("New Jira issue")} onPointerDown={(e) => e.stopPropagation()} className={aside}>
			<Header title={`New issue in ${column}`} onClose={onClose} />
			<form
				className="relative flex-1 space-y-3 overflow-auto p-4 text-sm"
				onSubmit={(e) => {
					e.preventDefault()
					if (!summary.trim() || !type) return
					setBusy(true)
					k.create({
						summary: summary.trim(),
						issueType: type,
						column,
						assignee: assignee?.accountId ?? null,
						description: description.trim(),
					})
						.then((issue) => onCreated(issue.key))
						.catch((err: Error) => setError(err.message))
						.finally(() => setBusy(false))
				}}
			>
				{error && (
					<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700 dark:bg-red-900/30 dark:text-red-300">
						{error}
					</p>
				)}
				{options && (
					<p className="text-xs text-gray-500">
						In {options.projectName} ({options.projectKey}{named("). Created by the project's Jira account; the issue says you created it.")}
					</p>
				)}
				<label className="block space-y-1">
					<span className="text-xs font-medium text-gray-500">Summary</span>
					<input autoFocus value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={250} required className={field} />
				</label>
				<label className="block space-y-1">
					<span className="text-xs font-medium text-gray-500">Type</span>
					<select value={type} onChange={(e) => setType(e.target.value)} className={field} disabled={!options}>
						{options?.issueTypes.map((t) => (
							<option key={t}>{t}</option>
						))}
					</select>
				</label>
				<div className="space-y-1">
					<span className="text-xs font-medium text-gray-500">Assignee</span>
					<AssigneePicker search={search} current={assignee} onPick={setAssignee} />
				</div>
				<label className="block space-y-1">
					<span className="text-xs font-medium text-gray-500">Description</span>
					<textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className={field} />
				</label>
				<button
					type="submit"
					disabled={busy || !options || !summary.trim()}
					className="flex items-center gap-1.5 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
				>
					{busy && <LoaderCircle size={14} className="animate-spin" />} Create issue
				</button>
			</form>
		</aside>
	)
}
