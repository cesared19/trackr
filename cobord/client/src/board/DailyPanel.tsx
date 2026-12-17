import {
	BookOpenText,
	CalendarCheck,
	ChevronDown,
	ChevronRight,
	ExternalLink,
	LoaderCircle,
	LocateFixed,
	Plus,
	Ticket,
	Trash2,
	X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Member } from '../lib/api'
import {
	byUrgency,
	type Daily,
	dayLabel,
	isDueToday,
	isOverdue,
	KIND_LABEL,
	PRIORITY,
	STATUS,
	today,
	type Topic,
	type TopicKind,
	type TopicPriority,
	type TopicStatus,
	topicApi,
} from './topics'
import { named } from '../lib/trackr'

type Filter = 'open' | 'overdue' | 'mine' | 'done' | 'all'

const field = 'rounded-md border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-800'
const small = 'rounded-md border border-gray-300 bg-white px-1.5 py-0.5 text-xs dark:border-gray-600 dark:bg-gray-800'

/**
 * The daily follow-up of a board: topics and agreements tracked outside Jira, with an owner, a due date, a status,
 * a priority and what was said about them in each daily. Editors change them; everyone reads.
 */
export function DailyPanel({
	boardId,
	topics,
	dailies,
	members,
	userId,
	readOnly,
	jiraReady,
	confluenceReady,
	linked,
	focusId,
	onStartDaily,
	onShow,
	onClose,
}: {
	boardId: string
	topics: Topic[]
	dailies: Daily[]
	members: Member[]
	userId: number
	readOnly: boolean
	jiraReady: boolean
	confluenceReady: boolean
	/** Topics with a card on the board. */
	linked: Set<number>
	/** A topic to open, from a notification or a card's badge. */
	focusId: number | null
	onStartDaily: () => Promise<void>
	onShow: (topicId: number) => void
	onClose: () => void
}) {
	const call = useMemo(() => topicApi(boardId), [boardId])
	const [filter, setFilter] = useState<Filter>('open')
	const [kind, setKind] = useState<'all' | TopicKind>('all')
	const [open, setOpen] = useState<number | null>(null)
	const [error, setError] = useState('')
	const [starting, setStarting] = useState(false)
	const [publishing, setPublishing] = useState<{ day: string; busy: boolean; url?: string; error?: string } | null>(null)
	const listRef = useRef<HTMLDivElement>(null)
	const day = today()

	// a topic asked for from outside the panel: show it, whatever the filter
	useEffect(() => {
		if (focusId === null) return
		setOpen(focusId)
		const t = topics.find((x) => x.id === focusId)
		if (t && !matches(t, filter, kind, userId)) {
			setFilter('all')
			setKind('all')
		}
		requestAnimationFrame(() => listRef.current?.querySelector(`[data-topic="${focusId}"]`)?.scrollIntoView({ block: 'nearest' }))
		// only when asked again
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [focusId])

	const run = async (action: () => Promise<unknown>) => {
		setError('')
		try {
			await action()
		} catch (e) {
			setError((e as Error).message)
		}
	}

	const shown = topics.filter((t) => matches(t, filter, kind, userId)).sort(byUrgency)
	const counts = {
		open: topics.filter((t) => t.status !== 'done').length,
		overdue: topics.filter((t) => isOverdue(t)).length,
		mine: topics.filter((t) => t.status !== 'done' && t.ownerId === userId).length,
	}
	const days = [...new Set([...dailies.map((d) => d.day), ...topics.flatMap((t) => t.notes.map((n) => n.day))])].sort().reverse()
	const topicsOnly = topics.filter((t) => t.kind === 'topic')
	const held = dailies.some((d) => d.day === day)

	return (
		<aside
			data-ui
			aria-label="Daily follow-up"
			onPointerDown={(e) => e.stopPropagation()}
			className="absolute top-0 right-0 bottom-0 z-30 flex w-full max-w-md flex-col border-l border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900"
		>
			<div className="flex items-center justify-between border-b border-gray-200 px-4 py-3 dark:border-gray-700">
				<h2 className="flex items-center gap-2 font-semibold">
					<CalendarCheck size={18} /> Daily follow-up
				</h2>
				<button type="button" onClick={onClose} className="rounded p-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">
					<X size={18} />
					<span className="sr-only">Close</span>
				</button>
			</div>

			{!readOnly && (
				<div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
					<button
						type="button"
						disabled={starting}
						onClick={() => {
							setStarting(true)
							void run(onStartDaily).finally(() => setStarting(false))
						}}
						className="flex items-center gap-1.5 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
						title={held ? "Show today's daily on the board" : 'Add a frame for today with the topics and agreements still open'}
					>
						{starting ? <LoaderCircle size={15} className="animate-spin" /> : <CalendarCheck size={15} />}
						{held ? "Go to today's daily" : "Start today's daily"}
					</button>
					{confluenceReady && days.length > 0 && (
						<span className="flex items-center gap-1">
							<select
								aria-label="Daily to publish"
								value={publishing?.day ?? days[0]}
								onChange={(e) => setPublishing({ day: e.target.value, busy: false })}
								className={small}
							>
								{days.map((d) => (
									<option key={d} value={d}>
										{dayLabel(d)}
									</option>
								))}
							</select>
							<button
								type="button"
								disabled={publishing?.busy}
								onClick={() => {
									const d = publishing?.day ?? days[0]
									setPublishing({ day: d, busy: true })
									topicApi(boardId)
										.publish(d, `${window.location.origin}/boards/${boardId}`)
										.then((r) => setPublishing({ day: d, busy: false, url: r.url }))
										.catch((e: Error) => setPublishing({ day: d, busy: false, error: e.message }))
								}}
								className="flex items-center gap-1 rounded-md border border-gray-300 px-2 py-1 text-xs font-medium hover:bg-gray-50 disabled:opacity-60 dark:border-gray-600 dark:hover:bg-gray-800"
								title={named("Publish this daily's minutes to Confluence: what was discussed, the agreements and what is still open")}
							>
								{publishing?.busy ? <LoaderCircle size={13} className="animate-spin" /> : <BookOpenText size={13} />}
								Publish minutes
							</button>
						</span>
					)}
					{publishing?.url && (
						<a
							href={publishing.url}
							target="_blank"
							rel="noopener noreferrer"
							className="flex items-center gap-1 text-xs text-brand-600 hover:underline dark:text-brand-300"
						>
							Minutes published <ExternalLink size={11} />
						</a>
					)}
					{publishing?.error && (
						<p role="alert" className="w-full text-xs text-red-600 dark:text-red-400">
							{publishing.error}
						</p>
					)}
				</div>
			)}

			{!readOnly && <NewItem members={members} topics={topicsOnly} onAdd={(input) => run(() => call.create(input))} />}

			<div className="flex flex-wrap items-center gap-1 border-b border-gray-200 px-4 py-2 text-xs dark:border-gray-700">
				{(
					[
						['open', `Open ${counts.open}`],
						['overdue', `Overdue ${counts.overdue}`],
						['mine', `Mine ${counts.mine}`],
						['done', 'Done'],
						['all', 'All'],
					] as [Filter, string][]
				).map(([f, label]) => (
					<button
						key={f}
						type="button"
						aria-pressed={filter === f}
						onClick={() => setFilter(f)}
						className={`rounded-full px-2 py-0.5 ${filter === f ? 'bg-brand-600 text-white' : 'bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700'} ${f === 'overdue' && counts.overdue ? 'font-semibold' : ''}`}
					>
						{label}
					</button>
				))}
				<select
					aria-label="Kind"
					value={kind}
					onChange={(e) => setKind(e.target.value as 'all' | TopicKind)}
					className={`${small} ml-auto`}
				>
					<option value="all">Topics and agreements</option>
					<option value="topic">Topics</option>
					<option value="agreement">Agreements</option>
				</select>
			</div>

			{error && (
				<p role="alert" className="mx-4 mt-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
					{error}
				</p>
			)}

			<div ref={listRef} className="relative flex-1 overflow-auto">
				{shown.length === 0 ? (
					<p className="px-4 py-6 text-center text-sm text-gray-500">
						{topics.length
							? 'Nothing here with this filter.'
							: 'Add the topics and agreements to follow up, or select a note on the board and click Track.'}
					</p>
				) : (
					<ul className="divide-y divide-gray-100 dark:divide-gray-800">
						{shown.map((t) => (
							<TopicItem
								key={t.id}
								topic={t}
								topics={topicsOnly}
								parent={t.parentId ? topics.find((x) => x.id === t.parentId) : undefined}
								members={members}
								readOnly={readOnly}
								jiraReady={jiraReady}
								onBoard={linked.has(t.id)}
								expanded={open === t.id}
								onToggle={() => setOpen(open === t.id ? null : t.id)}
								onShow={() => onShow(t.id)}
								run={run}
								call={call}
								boardId={boardId}
							/>
						))}
					</ul>
				)}
			</div>
		</aside>
	)
}

function matches(t: Topic, filter: Filter, kind: 'all' | TopicKind, userId: number): boolean {
	if (kind !== 'all' && t.kind !== kind) return false
	if (filter === 'open') return t.status !== 'done'
	if (filter === 'overdue') return isOverdue(t)
	if (filter === 'mine') return t.status !== 'done' && t.ownerId === userId
	if (filter === 'done') return t.status === 'done'
	return true
}

function NewItem({
	members,
	topics,
	onAdd,
}: {
	members: Member[]
	topics: Topic[]
	onAdd: (input: {
		kind: TopicKind
		title: string
		ownerId: number | null
		dueDate: string | null
		priority: TopicPriority
		parentId: number | null
	}) => Promise<void>
}) {
	const [kind, setKind] = useState<TopicKind>('topic')
	const [title, setTitle] = useState('')
	const [ownerId, setOwnerId] = useState('')
	const [dueDate, setDueDate] = useState('')
	const [priority, setPriority] = useState<TopicPriority>('medium')
	const [parentId, setParentId] = useState('')
	const [more, setMore] = useState(false)
	return (
		<form
			className="space-y-2 border-b border-gray-200 px-4 py-3 dark:border-gray-700"
			onSubmit={(e) => {
				e.preventDefault()
				if (!title.trim()) return
				void onAdd({
					kind,
					title: title.trim(),
					ownerId: ownerId ? Number(ownerId) : null,
					dueDate: dueDate || null,
					priority,
					parentId: kind === 'agreement' && parentId ? Number(parentId) : null,
				}).then(() => {
					setTitle('')
					setOwnerId('')
					setDueDate('')
					setPriority('medium')
					setParentId('')
				})
			}}
		>
			<div className="flex gap-2">
				<select aria-label="New item kind" value={kind} onChange={(e) => setKind(e.target.value as TopicKind)} className={field}>
					<option value="topic">Topic</option>
					<option value="agreement">Agreement</option>
				</select>
				<input
					value={title}
					onChange={(e) => setTitle(e.target.value)}
					maxLength={500}
					placeholder={kind === 'topic' ? 'A topic to follow up' : 'What was agreed'}
					aria-label="Title"
					className={`${field} min-w-0 flex-1`}
				/>
				<button
					type="submit"
					disabled={!title.trim()}
					className="flex items-center gap-1 rounded-md bg-gray-900 px-2.5 py-1 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900 dark:hover:bg-gray-300"
				>
					<Plus size={15} /> Add
				</button>
			</div>
			<button
				type="button"
				aria-expanded={more}
				onClick={() => setMore(!more)}
				className="flex items-center gap-0.5 text-xs text-gray-500 hover:text-gray-900 dark:hover:text-white"
			>
				{more ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Owner, due date and priority
			</button>
			{more && (
				<div className="grid grid-cols-2 gap-2 text-xs">
					<label className="flex flex-col gap-0.5">
						Owner
						<OwnerSelect members={members} value={ownerId} onChange={setOwnerId} />
					</label>
					<label className="flex flex-col gap-0.5">
						Due
						<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={small} />
					</label>
					<label className="flex flex-col gap-0.5">
						Priority
						<select value={priority} onChange={(e) => setPriority(e.target.value as TopicPriority)} className={small}>
							{(Object.keys(PRIORITY) as TopicPriority[]).map((p) => (
								<option key={p} value={p}>
									{PRIORITY[p].label}
								</option>
							))}
						</select>
					</label>
					{kind === 'agreement' && topics.length > 0 && (
						<label className="flex flex-col gap-0.5">
							On the topic
							<select value={parentId} onChange={(e) => setParentId(e.target.value)} className={small}>
								<option value="">None</option>
								{topics.map((t) => (
									<option key={t.id} value={t.id}>
										{t.title}
									</option>
								))}
							</select>
						</label>
					)}
				</div>
			)}
		</form>
	)
}

function OwnerSelect({ members, value, onChange }: { members: Member[]; value: string; onChange: (v: string) => void }) {
	return (
		<select aria-label="Owner" value={value} onChange={(e) => onChange(e.target.value)} className={small}>
			<option value="">No owner</option>
			{members.map((m) => (
				<option key={m.id} value={m.id}>
					{m.displayName}
				</option>
			))}
		</select>
	)
}

function TopicItem({
	topic: t,
	topics,
	parent,
	members,
	readOnly,
	jiraReady,
	onBoard,
	expanded,
	onToggle,
	onShow,
	run,
	call,
	boardId,
}: {
	topic: Topic
	topics: Topic[]
	parent?: Topic
	members: Member[]
	readOnly: boolean
	jiraReady: boolean
	onBoard: boolean
	expanded: boolean
	onToggle: () => void
	onShow: () => void
	run: (action: () => Promise<unknown>) => Promise<void>
	call: ReturnType<typeof topicApi>
	boardId: string
}) {
	const [note, setNote] = useState('')
	const [title, setTitle] = useState(t.title)
	const [creatingIssue, setCreatingIssue] = useState(false)
	useEffect(() => setTitle(t.title), [t.title])
	const overdue = isOverdue(t)
	const dueToday = isDueToday(t)
	const update = (input: Parameters<typeof call.update>[1]) => run(() => call.update(t.id, input))
	const day = today()
	const notesByDay = [...new Set(t.notes.map((n) => n.day))].sort().reverse()
	// members first; an owner who left the project still shows
	const owners =
		t.ownerId && !members.some((m) => m.id === t.ownerId)
			? [...members, { id: t.ownerId, displayName: t.ownerName ?? 'Former member' } as Member]
			: members

	return (
		<li data-topic={t.id} className={expanded ? 'bg-gray-50 dark:bg-gray-800/50' : ''}>
			<button type="button" aria-expanded={expanded} onClick={onToggle} className="flex w-full items-start gap-2 px-4 py-2.5 text-left">
				<span
					className="mt-1.5 size-2.5 shrink-0 rounded-full"
					style={{ background: STATUS[t.status].color }}
					title={STATUS[t.status].label}
				/>
				<span className="min-w-0 flex-1">
					<span className={`block text-sm font-medium break-words ${t.status === 'done' ? 'text-gray-500 line-through' : ''}`}>
						{t.title}
					</span>
					<span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-gray-500">
						<span>{KIND_LABEL[t.kind]}</span>
						<span style={{ color: STATUS[t.status].color }}>{STATUS[t.status].label}</span>
						{t.ownerName && <span>{t.ownerName}</span>}
						{t.dueDate && (
							<span className={overdue ? 'font-semibold text-red-600 dark:text-red-400' : dueToday ? 'font-semibold text-amber-600' : ''}>
								{overdue ? 'Overdue · ' : dueToday ? 'Due today · ' : 'Due '}
								{dayLabel(t.dueDate)}
							</span>
						)}
						{t.priority !== 'medium' && <span style={{ color: PRIORITY[t.priority].color }}>{PRIORITY[t.priority].label}</span>}
						{t.notes.length > 0 && <span>{t.notes.length === 1 ? '1 note' : `${t.notes.length} notes`}</span>}
						{t.jira && <span className="font-medium">{t.jira.key}</span>}
					</span>
				</span>
			</button>
			{expanded && (
				<div className="space-y-3 px-4 pb-4 text-sm">
					{readOnly ? null : (
						<div className="grid grid-cols-2 gap-2 text-xs">
							<label className="col-span-2 flex flex-col gap-0.5">
								Title
								<input
									value={title}
									maxLength={500}
									onChange={(e) => setTitle(e.target.value)}
									onBlur={() => title.trim() && title.trim() !== t.title && void update({ title: title.trim() })}
									onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
									className={field}
								/>
							</label>
							<label className="flex flex-col gap-0.5">
								Status
								<select value={t.status} onChange={(e) => void update({ status: e.target.value as TopicStatus })} className={small}>
									{(Object.keys(STATUS) as TopicStatus[]).map((s) => (
										<option key={s} value={s}>
											{STATUS[s].label}
										</option>
									))}
								</select>
							</label>
							<label className="flex flex-col gap-0.5">
								Owner
								<OwnerSelect
									members={owners}
									value={t.ownerId ? String(t.ownerId) : ''}
									onChange={(v) => void update({ ownerId: v ? Number(v) : null })}
								/>
							</label>
							<label className="flex flex-col gap-0.5">
								Due
								<input
									type="date"
									value={t.dueDate ?? ''}
									onChange={(e) => void update({ dueDate: e.target.value || null })}
									className={small}
								/>
							</label>
							<label className="flex flex-col gap-0.5">
								Priority
								<select value={t.priority} onChange={(e) => void update({ priority: e.target.value as TopicPriority })} className={small}>
									{(Object.keys(PRIORITY) as TopicPriority[]).map((p) => (
										<option key={p} value={p}>
											{PRIORITY[p].label}
										</option>
									))}
								</select>
							</label>
							<label className="flex flex-col gap-0.5">
								Kind
								<select value={t.kind} onChange={(e) => void update({ kind: e.target.value as TopicKind })} className={small}>
									<option value="topic">Topic</option>
									<option value="agreement">Agreement</option>
								</select>
							</label>
							{t.kind === 'agreement' && (
								<label className="flex flex-col gap-0.5">
									On the topic
									<select
										value={t.parentId ? String(t.parentId) : ''}
										onChange={(e) => void update({ parentId: e.target.value ? Number(e.target.value) : null })}
										className={small}
									>
										<option value="">None</option>
										{topics
											.filter((x) => x.id !== t.id)
											.map((x) => (
												<option key={x.id} value={x.id}>
													{x.title}
												</option>
											))}
									</select>
								</label>
							)}
						</div>
					)}
					{readOnly && parent && <p className="text-xs text-gray-500">On the topic: {parent.title}</p>}

					<div className="flex flex-wrap gap-2 text-xs">
						{onBoard && (
							<button
								type="button"
								onClick={onShow}
								className="flex items-center gap-1 rounded-md border border-gray-300 px-2 py-1 hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
							>
								<LocateFixed size={13} /> Show on the board
							</button>
						)}
						{t.jira ? (
							<a
								href={t.jira.url}
								target="_blank"
								rel="noopener noreferrer"
								className="flex items-center gap-1 rounded-md border border-gray-300 px-2 py-1 hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
							>
								<Ticket size={13} /> {t.jira.key}
								{t.jira.status ? ` · ${t.jira.status}` : ''} <ExternalLink size={11} />
							</a>
						) : (
							jiraReady &&
							!readOnly && (
								<button
									type="button"
									disabled={creatingIssue}
									title={named("Create a Jira issue for it; it's marked done when the issue is")}
									onClick={() => {
										setCreatingIssue(true)
										void run(() => call.jira(t.id, `${window.location.origin}/boards/${boardId}?el=topic:${t.id}`)).finally(() =>
											setCreatingIssue(false),
										)
									}}
									className="flex items-center gap-1 rounded-md border border-gray-300 px-2 py-1 hover:bg-gray-100 disabled:opacity-60 dark:border-gray-600 dark:hover:bg-gray-800"
								>
									{creatingIssue ? <LoaderCircle size={13} className="animate-spin" /> : <Ticket size={13} />} {named("Create Jira issue")}
								</button>
							)
						)}
						{!readOnly && (
							<button
								type="button"
								onClick={() => {
									if (window.confirm(`Delete "${t.title}" and its notes?`)) void run(() => call.remove(t.id))
								}}
								className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-gray-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
							>
								<Trash2 size={13} /> Delete
							</button>
						)}
					</div>

					<div>
						<h4 className="mb-1 text-xs font-semibold tracking-wide text-gray-500 uppercase">Notes by daily</h4>
						{!readOnly && (
							<form
								className="mb-2 flex gap-2"
								onSubmit={(e) => {
									e.preventDefault()
									if (!note.trim()) return
									void run(() => call.addNote(t.id, note.trim(), day)).then(() => setNote(''))
								}}
							>
								<textarea
									value={note}
									onChange={(e) => setNote(e.target.value)}
									onKeyDown={(e) => {
										if (e.key === 'Enter' && !e.shiftKey) {
											e.preventDefault()
											e.currentTarget.form?.requestSubmit()
										}
									}}
									rows={2}
									maxLength={5000}
									placeholder={`What was said today (${dayLabel(day)})`}
									aria-label="Note for today"
									className={`${field} min-w-0 flex-1 resize-none`}
								/>
								<button
									type="submit"
									disabled={!note.trim()}
									className="self-end rounded-md bg-gray-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900"
								>
									Add
								</button>
							</form>
						)}
						{notesByDay.length === 0 ? (
							<p className="text-xs text-gray-500">No notes yet.</p>
						) : (
							<ol className="space-y-2">
								{notesByDay.map((d) => (
									<li key={d}>
										<p className="text-xs font-semibold text-gray-600 dark:text-gray-300">
											{dayLabel(d, { weekday: 'long', month: 'short', day: 'numeric' })}
										</p>
										<ul className="mt-0.5 space-y-1">
											{t.notes
												.filter((n) => n.day === d)
												.map((n) => (
													<li key={n.id} className="group flex gap-2 text-sm">
														<span className="min-w-0 flex-1 whitespace-pre-wrap">
															{n.text} <span className="text-xs text-gray-500">— {n.author}</span>
														</span>
														{!readOnly && (
															<button
																type="button"
																onClick={() => void run(() => call.removeNote(n.id))}
																className="shrink-0 rounded p-0.5 text-gray-400 opacity-0 group-hover:opacity-100 hover:text-red-600 focus:opacity-100"
																title="Delete the note"
															>
																<Trash2 size={12} />
																<span className="sr-only">Delete the note</span>
															</button>
														)}
													</li>
												))}
										</ul>
									</li>
								))}
							</ol>
						)}
					</div>
				</div>
			)}
		</li>
	)
}
