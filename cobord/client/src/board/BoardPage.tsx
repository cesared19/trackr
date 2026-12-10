import { ArrowLeft, Check, Eye, Link2, Share2, WifiOff } from 'lucide-react'
import { ShareDialog } from './ShareDialog'
import { BoardErrorBoundary } from './BoardError'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Logo } from '../components/Logo'
import { NotificationsBell } from '../components/NotificationsBell'
import { Avatar, Spinner } from '../components/ui'
import { api, type BoardInfo, canEdit } from '../lib/api'
import { useUser } from '../lib/auth'
import { useIsDark } from '../lib/theme'
import { Canvas } from './Canvas'
import { ExportMenu } from './ExportMenu'
import { download } from './exportPng'
import { exportCoBordFile } from './importExport'
import { PresenceAvatars } from './Presence'
import { BoardEnvContext, useConfluenceInfo, useJiraInfo } from './confluence'
import { FollowBoardButton, useFollows } from './follows'
import type { Member } from '../lib/api'
import { useSparkyInfo } from './sparky'
import { type BoardConnection, useBoardConnection, useBoardDoc } from './useBoardDoc'

export default function BoardPage() {
	const { boardId = '' } = useParams()
	const [board, setBoard] = useState<BoardInfo | null>(null)
	const [error, setError] = useState('')
	/** Bumped to open the board's connection again, after the user's access changed. */
	const [generation, setGeneration] = useState(0)
	const accessChanged = useCallback(() => {
		api<{ board: BoardInfo }>(`/api/boards/${boardId}`)
			.then((r) => {
				setBoard(r.board)
				setGeneration((g) => g + 1)
			})
			.catch(() => setError('You no longer have access to this board.'))
	}, [boardId])

	useEffect(() => {
		setBoard(null)
		api<{ board: BoardInfo }>(`/api/boards/${boardId}`)
			.then((r) => setBoard(r.board))
			.catch((e) => setError(e.message))
	}, [boardId])

	if (error)
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
				<p className="text-sm text-gray-600 dark:text-gray-400">{error}</p>
				<Link to="/" className="text-sm font-medium text-brand-600 hover:underline">
					Back to projects
				</Link>
			</div>
		)
	if (!board)
		return (
			<div className="flex h-full">
				<Spinner />
			</div>
		)
	return (
		<Board
			key={`${board.id}:${generation}`}
			board={board}
			onRename={(name) => setBoard({ ...board, name })}
			onAccessChanged={accessChanged}
		/>
	)
}

function Board({ board, onRename, onAccessChanged }: { board: BoardInfo; onRename: (name: string) => void; onAccessChanged: () => void }) {
	const connection = useBoardConnection(board.id)
	if (!connection)
		return (
			<div className="flex h-full">
				<Spinner />
			</div>
		)
	return <BoardSession key={board.id} board={board} connection={connection} onRename={onRename} onAccessChanged={onAccessChanged} />
}

function BoardSession({
	board,
	connection,
	onRename,
	onAccessChanged,
}: {
	board: BoardInfo
	connection: BoardConnection
	onRename: (name: string) => void
	/** The server closed the board because the user's role changed: read it again. */
	onAccessChanged: () => void
}) {
	const user = useUser()
	const dark = useIsDark()
	const readOnly = !canEdit(board.role)
	const { store, provider } = connection
	const { elements, peers, status, synced, unsynced } = useBoardDoc(connection, user, readOnly)
	useEffect(() => {
		const onClose = ({ event }: { event: { reason?: string } }) => {
			if (event.reason === 'Access changed') onAccessChanged()
		}
		provider.on('close', onClose)
		return () => {
			provider.off('close', onClose)
		}
	}, [provider, onAccessChanged])
	const sparky = useSparkyInfo(board.projectId)
	const confluence = useConfluenceInfo(board.projectId)
	const jira = useJiraInfo(board.projectId)
	const follows = useFollows(board.id)
	const [members, setMembers] = useState<Member[]>([])
	useEffect(() => {
		api<{ members: Member[] }>(`/api/projects/${board.projectId}/members`)
			.then((r) => setMembers(r.members))
			.catch(() => {})
	}, [board.projectId])
	const env = useMemo(() => ({ projectId: board.projectId, confluence, jira, members }), [board.projectId, confluence, jira, members])
	// a notification can point at one element: show it once the board is there
	const [params] = useSearchParams()
	const focusId = params.get('el')
	const [copied, setCopied] = useState(false)
	/** The teammate whose view this person follows. */
	const [following, setFollowing] = useState<number | null>(null)
	const [sharing, setSharing] = useState(false)

	useEffect(() => {
		document.title = `${board.name} · co-bord`
		return () => {
			document.title = 'co-bord'
		}
	}, [board.name])

	async function copyLink() {
		const url = window.location.href
		try {
			await navigator.clipboard.writeText(url)
		} catch {
			// no clipboard API without HTTPS: fall back to a hidden textarea
			const t = document.createElement('textarea')
			t.value = url
			document.body.append(t)
			t.select()
			document.execCommand('copy')
			t.remove()
		}
		setCopied(true)
		setTimeout(() => setCopied(false), 1500)
	}

	return (
		<div className="flex h-full flex-col">
			<header className="relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-gray-200 bg-white px-2 sm:px-3 dark:border-gray-800 dark:bg-gray-950">
				<Link
					to={`/projects/${board.projectId}`}
					title="Back to project"
					className="rounded p-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
				>
					<ArrowLeft size={18} />
					<span className="sr-only">Back to project</span>
				</Link>
				<Link to="/" className="hidden sm:block" title="Projects">
					<Logo className="text-sm" />
				</Link>
				<span className="hidden text-gray-300 sm:inline dark:text-gray-700">/</span>
				<span className="hidden max-w-40 truncate text-sm text-gray-500 md:inline">{board.projectName}</span>
				<span className="hidden text-gray-300 md:inline dark:text-gray-700">/</span>
				<BoardName board={board} readOnly={readOnly} onRename={onRename} />
				{readOnly && (
					<span className="flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300">
						<Eye size={13} /> View only
					</span>
				)}
				<div className="ml-auto flex items-center gap-2">
					{status !== 'connected' && status !== 'denied' && synced && (
						<span
							role="status"
							className="flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
							title={
								unsynced ? "Connection lost. Keep this tab open: your changes are sent when it's back." : 'Connection lost. Reconnecting…'
							}
						>
							<WifiOff size={14} />
							<span className="hidden sm:inline">Reconnecting…</span>
							{unsynced > 0 && (
								<span>
									<span className="sm:hidden">!</span>
									<span className="hidden sm:inline">· changes not saved yet</span>
								</span>
							)}
						</span>
					)}
					<NotificationsBell />
					<FollowBoardButton follows={follows} />
					<PresenceAvatars
						peers={peers}
						following={following}
						onPick={(peer) => setFollowing(following === peer.clientId ? null : peer.clientId)}
					/>
					<Avatar name={user.displayName} color={user.color} size={30} title={`${user.displayName} (you)`} />
					<button
						type="button"
						onClick={copyLink}
						title="Copy link"
						className="rounded p-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
					>
						{copied ? <Check size={18} /> : <Link2 size={18} />}
						<span className="sr-only">Copy link</span>
					</button>
					{board.role === 'owner' && (
						<button
							type="button"
							onClick={() => setSharing(true)}
							title="Share, also with guests"
							className="rounded p-1.5 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
						>
							<Share2 size={18} />
							<span className="sr-only">Share</span>
						</button>
					)}
					<ExportMenu
						elements={elements}
						name={board.name}
						dark={dark}
						onCoBordFile={async () =>
							download(await exportCoBordFile(elements, board.name), `${board.name.replace(/[\\/:*?"<>|]+/g, '_')}.co-bord.zip`)
						}
					/>
					{sharing && <ShareDialog boardId={board.id} onClose={() => setSharing(false)} />}
				</div>
			</header>
			<div className="relative min-h-0 flex-1">
				{status === 'denied' ? (
					<div className="flex h-full items-center justify-center p-6 text-center text-sm text-gray-600 dark:text-gray-400">
						You no longer have access to this board.
					</div>
				) : !synced ? (
					<div className="flex h-full" style={{ background: 'var(--board-bg)' }}>
						<Spinner />
					</div>
				) : (
					<BoardEnvContext.Provider value={env}>
						<BoardErrorBoundary>
							<Canvas
								store={store}
								elements={elements}
								peers={peers}
								provider={provider}
								readOnly={readOnly}
								boardId={board.id}
								dark={dark}
								following={following}
								onFollow={setFollowing}
								user={user}
								boardName={board.name}
								projectId={board.projectId}
								sparky={sparky}
								confluence={confluence}
								follows={follows}
								focusId={focusId}
								owner={board.role === 'owner'}
							/>
						</BoardErrorBoundary>
					</BoardEnvContext.Provider>
				)}
			</div>
		</div>
	)
}

function BoardName({ board, readOnly, onRename }: { board: BoardInfo; readOnly: boolean; onRename: (name: string) => void }) {
	const [editing, setEditing] = useState(false)
	const [value, setValue] = useState(board.name)
	const [error, setError] = useState('')

	async function save() {
		setEditing(false)
		const name = value.trim()
		if (!name || name === board.name) return setValue(board.name)
		try {
			await api(`/api/boards/${board.id}`, { method: 'PUT', body: { name } })
			onRename(name)
			setError('')
		} catch (e) {
			setValue(board.name)
			setError((e as Error).message)
		}
	}

	if (editing)
		return (
			<input
				autoFocus
				value={value}
				maxLength={120}
				aria-label="Board name"
				onChange={(e) => setValue(e.target.value)}
				onBlur={save}
				onKeyDown={(e) => {
					if (e.key === 'Enter') save()
					if (e.key === 'Escape') {
						setValue(board.name)
						setEditing(false)
					}
				}}
				className="min-w-0 rounded border border-brand-500 bg-transparent px-1.5 py-0.5 text-sm font-medium outline-none"
			/>
		)
	return (
		<button
			type="button"
			disabled={readOnly}
			title={error || (readOnly ? board.name : 'Rename')}
			onClick={() => setEditing(true)}
			className="min-w-0 truncate rounded px-1.5 py-0.5 text-sm font-medium hover:bg-gray-100 disabled:hover:bg-transparent dark:hover:bg-gray-800"
		>
			{board.name}
		</button>
	)
}
