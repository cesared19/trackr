import {
	BookOpen,
	Camera,
	Clapperboard,
	ThumbsUp,
	Columns3,
	ChevronLeft,
	ChevronRight,
	Download,
	ExternalLink,
	FileText,
	Film,
	Globe,
	Image as ImageIcon,
	ListMusic,
	Music,
	Palette,
	PlaySquare,
	Radio,
} from 'lucide-react'
import { api } from '../lib/api'
import { type ConfluencePageCard, useBoardEnv } from './confluence'
import { memo, useEffect, useRef, useState } from 'react'
import { currentGuestToken, downloadUrl, embedUrl, MEDIA_HEADER, mediaUrl, openUrl, safeUrl } from './media'
import { AudioView } from './AudioPlayer'
import { designPreview } from './design'
import { loadPdf, renderPage } from './pdf'
import type { MediaElement, MediaKind } from './types'
import { type MediaState, useMediaState } from './mediaSync'
import { serverNow } from './session'
import { KanbanView } from './KanbanView'
import { type PlaybackHandle, SyncedEmbed, SyncedVideo } from './SyncedPlayers'
import { named } from '../lib/trackr'

const icons: Record<MediaKind, typeof Film> = {
	image: ImageIcon,
	video: Film,
	pdf: FileText,
	audio: Music,
	design: Palette,
	youtube: PlaySquare,
	drive: Film,
	vimeo: PlaySquare,
	spotify: ListMusic,
	tiktok: Clapperboard,
	instagram: Camera,
	facebook: ThumbsUp,
	link: Globe,
	confluence: BookOpen,
	kanban: Columns3,
}

interface Props {
	el: MediaElement
	/** Selected and not being dragged: the player or PDF takes clicks. */
	active: boolean
	dark: boolean
}

/** An embedded block. Until it is selected, clicks go to the board so it can be selected and moved. */
export const MediaView = memo(function MediaView({ el, active, dark }: Props) {
	const media = useMediaState(el.id)
	const playback = useRef<PlaybackHandle>(null)
	const pdfPage = useRef(1)
	const syncable = el.kind === 'video' || el.kind === 'youtube' || el.kind === 'vimeo' || el.kind === 'tiktok' || el.kind === 'pdf'
	const synced = !!media.state?.sync
	const toggleSync = () => {
		if (synced) return media.update({ sync: false })
		// everyone starts from where this person is
		const now = playback.current?.current() ?? { playing: false, time: 0 }
		media.update({ sync: true, page: pdfPage.current, playing: now.playing, time: now.time, at: serverNow() })
	}
	const frame: React.CSSProperties = {
		position: 'absolute',
		left: el.x,
		top: el.y,
		width: el.w,
		height: el.h,
		borderRadius: 8,
		overflow: 'hidden',
		background: dark ? '#1f2937' : '#ffffff',
		boxShadow: '0 1px 2px rgb(0 0 0 / .12), 0 4px 12px -4px rgb(0 0 0 / .2)',
		...(el.rotation ? { transform: `rotate(${el.rotation}deg)` } : {}),
	}

	if (el.kind === 'image') {
		const src = safeUrl(mediaUrl(el))
		return (
			<div data-el={el.id} style={{ ...frame, background: 'transparent', boxShadow: 'none', borderRadius: 0 }}>
				{src ? (
					<img
						src={src}
						alt={el.name}
						draggable={false}
						style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
					/>
				) : (
					<Unavailable text="This image can't be shown" />
				)}
			</div>
		)
	}

	if (el.kind === 'confluence') return <ConfluenceView el={el} frame={frame} />
	if (el.kind === 'kanban') return <KanbanView el={el} frame={frame} active={active} dark={dark} />
	if (el.kind === 'audio') return <AudioView el={el} frame={frame} active={active} />
	if (el.kind === 'design') return <DesignView el={el} frame={frame} canSave={media.canControl} />

	const Icon = icons[el.kind]
	const open = openUrl(el)
	return (
		<div data-el={el.id} style={frame} className="text-gray-800 dark:text-gray-100">
			<div
				style={{ height: MEDIA_HEADER, fontSize: 13 }}
				className="flex cursor-move items-center gap-2 border-b border-gray-200 bg-gray-50 px-2.5 dark:border-gray-700 dark:bg-gray-800"
			>
				<Icon size={15} className="shrink-0 text-gray-500 dark:text-gray-400" />
				<span className="min-w-0 flex-1 truncate font-medium">{el.name}</span>
				{syncable && (media.canControl || synced) && (
					<button
						type="button"
						aria-pressed={synced}
						disabled={!media.canControl}
						title={
							synced
								? `Synced: playing, pausing and pages are the same for everyone${media.canControl ? '. Click to stop.' : '.'}`
								: 'Sync: play, pause and turn pages together with everyone looking at it'
						}
						onPointerDown={(e) => e.stopPropagation()}
						onClick={toggleSync}
						className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${synced ? 'bg-brand-600 text-white' : 'text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-700'}`}
					>
						<Radio size={13} />
						{synced ? 'Synced' : 'Sync'}
					</button>
				)}
				{open && (
					<a
						href={open}
						target="_blank"
						rel="noopener noreferrer"
						title="Open in a new tab"
						onPointerDown={(e) => e.stopPropagation()}
						className="rounded p-1 text-gray-500 hover:bg-gray-200 hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-white"
					>
						<ExternalLink size={14} />
						<span className="sr-only">Open in a new tab</span>
					</a>
				)}
			</div>
			<div
				data-interactive={active ? '' : undefined}
				style={{ position: 'absolute', top: MEDIA_HEADER, left: 0, right: 0, bottom: 0, pointerEvents: active ? 'auto' : 'none' }}
			>
				<Content el={el} media={media} playback={playback} pdfPage={pdfPage} />
			</div>
		</div>
	)
})

interface ContentProps {
	el: MediaElement
	media: { state: MediaState | null; update: (patch: Partial<MediaState>) => void }
	playback: React.RefObject<PlaybackHandle | null>
	pdfPage: React.RefObject<number>
}

function Content({ el, media, playback, pdfPage }: ContentProps) {
	const embed = embedUrl(el)
	if (embed && el.kind === 'spotify')
		return (
			// each person plays it in their own Spotify: its player can't be controlled from here
			<iframe
				src={embed}
				title={el.name}
				loading="lazy"
				allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
				// light like Spotify's page: with the board's dark color scheme the browser paints the frame white behind
				// Spotify's rounded card (the white corners); its card has 12 px corners, so the frame clips to them too
				style={{ width: '100%', height: '100%', border: 0, background: 'transparent', colorScheme: 'light', borderRadius: 12 }}
			/>
		)
	if (embed && (el.kind === 'instagram' || el.kind === 'facebook'))
		return (
			// each person plays these on their own: Instagram's and Facebook's players can't be controlled from here
			<iframe
				src={embed}
				title={el.name}
				loading="lazy"
				allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture; web-share"
				allowFullScreen
				referrerPolicy="strict-origin-when-cross-origin"
				style={{ width: '100%', height: '100%', border: 0, background: '#ffffff' }}
			/>
		)
	if (embed && (el.kind === 'youtube' || el.kind === 'vimeo' || el.kind === 'tiktok'))
		return (
			<SyncedEmbed
				kind={el.kind}
				src={embed}
				title={el.name}
				open={openUrl(el)}
				state={media.state}
				update={media.update}
				handle={playback}
			/>
		)
	if (embed)
		return (
			<iframe
				src={embed}
				title={el.name}
				loading="lazy"
				allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
				allowFullScreen
				referrerPolicy="strict-origin-when-cross-origin"
				style={{ width: '100%', height: '100%', border: 0, background: '#000' }}
			/>
		)
	const src = safeUrl(mediaUrl(el))
	if (!src) return <Unavailable text="This address can't be shown" />
	if (el.kind === 'video') return <SyncedVideo src={src} state={media.state} update={media.update} handle={playback} />
	if (el.kind === 'pdf') return <PdfView url={src} width={el.w} media={media} pageRef={pdfPage} />
	return (
		<div className="flex h-full flex-col justify-center gap-1 px-3 text-sm">
			<a href={src} target="_blank" rel="noopener noreferrer" className="truncate text-brand-600 hover:underline dark:text-brand-300">
				{src}
			</a>
		</div>
	)
}

function Unavailable({ text }: { text: string }) {
	return <div className="flex h-full items-center justify-center p-3 text-center text-xs text-gray-500">{text}</div>
}

/** One page at a time, with page buttons. The page is per person, or the same for everyone while synced. */
function PdfView({
	url,
	width,
	media,
	pageRef,
}: {
	url: string
	width: number
	media: ContentProps['media']
	pageRef: React.RefObject<number>
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null)
	const [pages, setPages] = useState(0)
	const [ownPage, setOwnPage] = useState(1)
	const synced = !!media.state?.sync
	const page = Math.min(Math.max(1, synced ? (media.state?.page ?? 1) : ownPage), Math.max(1, pages))
	pageRef.current = page
	const setPage = (next: number) => {
		setOwnPage(next)
		if (synced) media.update({ page: next })
	}
	const [error, setError] = useState(false)

	useEffect(() => {
		let cancelled = false
		loadPdf(url)
			.then((doc) => !cancelled && setPages(doc.numPages))
			.catch(() => !cancelled && setError(true))
		return () => {
			cancelled = true
		}
	}, [url])

	// render sharp enough for zooming in; wait for resizing to settle
	const renderWidth = Math.min(2400, Math.round(width * 2))
	useEffect(() => {
		if (!pages) return
		let cancelled = false
		const id = setTimeout(() => {
			loadPdf(url)
				.then(async (doc) => {
					if (!cancelled && canvasRef.current) await renderPage(doc, page, canvasRef.current, renderWidth)
				})
				.catch(() => !cancelled && setError(true))
		}, 150)
		return () => {
			cancelled = true
			clearTimeout(id)
		}
	}, [url, page, pages, renderWidth])

	if (error) return <Unavailable text="This PDF can't be shown here. Open it in a new tab." />
	return (
		<div className="flex h-full flex-col bg-gray-100 dark:bg-gray-900">
			<div className="relative min-h-0 flex-1 overflow-hidden">
				<canvas
					ref={canvasRef}
					aria-label={`Page ${page} of ${pages}`}
					style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
				/>
			</div>
			{pages > 1 && (
				<div className="flex h-8 shrink-0 items-center justify-center gap-2 border-t border-gray-200 bg-white text-xs tabular-nums dark:border-gray-700 dark:bg-gray-800">
					<button
						type="button"
						disabled={page <= 1}
						onClick={() => setPage(page - 1)}
						className="rounded p-1 hover:bg-gray-100 disabled:opacity-30 dark:hover:bg-gray-700"
						aria-label="Previous page"
					>
						<ChevronLeft size={16} />
					</button>
					<span>
						{page} / {pages}
					</span>
					<button
						type="button"
						disabled={page >= pages}
						onClick={() => setPage(page + 1)}
						className="rounded p-1 hover:bg-gray-100 disabled:opacity-30 dark:hover:bg-gray-700"
						aria-label="Next page"
					>
						<ChevronRight size={16} />
					</button>
				</div>
			)}
		</div>
	)
}

/** A Confluence page as a card: read through the project's connection, refreshed when the board opens. */
function ConfluenceView({ el, frame }: { el: MediaElement; frame: React.CSSProperties }) {
	const { projectId, confluence } = useBoardEnv()
	const [card, setCard] = useState<ConfluencePageCard | null>(null)
	const [error, setError] = useState('')
	const connected = !!confluence?.connected

	useEffect(() => {
		if (!connected || !projectId) return
		let cancelled = false
		api<ConfluencePageCard>(`/api/projects/${projectId}/confluence/pages/${encodeURIComponent(el.src)}`)
			.then((c) => !cancelled && setCard(c))
			.catch((e) => !cancelled && setError(e.message))
		return () => {
			cancelled = true
		}
	}, [connected, projectId, el.src])

	const title = card?.title ?? el.name
	return (
		<div data-el={el.id} style={frame} className="flex flex-col text-gray-800 dark:text-gray-100">
			<div
				style={{ height: MEDIA_HEADER, fontSize: 13 }}
				className="flex shrink-0 cursor-move items-center gap-2 border-b border-gray-200 bg-[#e9f2ff] px-2.5 dark:border-gray-700 dark:bg-[#1c2b41]"
			>
				<BookOpen size={15} className="shrink-0 text-[#0c66e4] dark:text-[#579dff]" />
				<span className="min-w-0 flex-1 truncate font-medium">{named("Confluence")}{card?.spaceName ? ` · ${card.spaceName}` : ''}</span>
				{card?.url && (
					<a
						href={card.url}
						target="_blank"
						rel="noopener noreferrer"
						title={named("Open in Confluence")}
						onPointerDown={(e) => e.stopPropagation()}
						className="rounded p-1 text-gray-500 hover:bg-white/60 hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-white"
					>
						<ExternalLink size={14} />
						<span className="sr-only">{named("Open in Confluence")}</span>
					</a>
				)}
			</div>
			<div className="min-h-0 flex-1 overflow-hidden px-3 py-2.5" style={{ pointerEvents: 'none' }}>
				<p className="text-base leading-snug font-semibold">{title}</p>
				{card?.updatedAt && <p className="mt-0.5 text-xs text-gray-500">Updated {new Date(card.updatedAt).toLocaleDateString()}</p>}
				{!connected ? (
					<p className="mt-2 text-xs text-gray-500">{named("Connect Confluence in the project settings to show this page.")}</p>
				) : error ? (
					<p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>
				) : card ? (
					<p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-300">{card.excerpt || 'This page is empty.'}</p>
				) : (
					<p className="mt-2 text-xs text-gray-500">Loading…</p>
				)}
			</div>
		</div>
	)
}

/**
 * A Photoshop or Illustrator file: its preview (made in the browser the first time, see design.ts) and a download
 * of the original. Without a preview, a card with the name.
 */
function DesignView({ el, frame, canSave }: { el: MediaElement; frame: React.CSSProperties; canSave: boolean }) {
	const [preview, setPreview] = useState<string | null | undefined>(undefined)
	const [failed, setFailed] = useState(false)
	useEffect(() => {
		if (!el.assetId) return setPreview(null)
		let cancelled = false
		designPreview(el.assetId, currentGuestToken(), canSave)
			.then((url) => !cancelled && setPreview(url))
			.catch(() => !cancelled && setFailed(true))
		return () => {
			cancelled = true
		}
	}, [el.assetId, canSave])
	const download = downloadUrl(el)
	const type = /\.ai$/i.test(el.name) ? 'Illustrator' : 'Photoshop'
	return (
		<div data-el={el.id} style={frame} className="flex flex-col text-gray-800 dark:text-gray-100">
			<div
				style={{ height: MEDIA_HEADER, fontSize: 13 }}
				className="flex shrink-0 cursor-move items-center gap-2 border-b border-gray-200 bg-gray-50 px-2.5 dark:border-gray-700 dark:bg-gray-800"
			>
				<Palette size={15} className="shrink-0 text-gray-500 dark:text-gray-400" />
				<span className="min-w-0 flex-1 truncate font-medium">{el.name}</span>
				{download && (
					<a
						href={download}
						download={el.name}
						title={`Download the ${type} file`}
						onPointerDown={(e) => e.stopPropagation()}
						className="rounded p-1 text-gray-500 hover:bg-gray-200 hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-white"
					>
						<Download size={14} />
						<span className="sr-only">Download {el.name}</span>
					</a>
				)}
			</div>
			<div className="relative min-h-0 flex-1 bg-[repeating-conic-gradient(#f3f4f6_0_25%,#fff_0_50%)] bg-[length:16px_16px] dark:bg-[repeating-conic-gradient(#1f2937_0_25%,#111827_0_50%)]">
				{preview ? (
					<img
						src={preview}
						alt={`Preview of ${el.name}`}
						draggable={false}
						style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
					/>
				) : (
					<div className="flex h-full flex-col items-center justify-center gap-2 bg-white p-3 text-center dark:bg-gray-800">
						<Palette size={28} className="text-gray-400" />
						<p className="text-sm font-medium">{type} file</p>
						<p className="text-xs text-gray-500">
							{preview === undefined && !failed
								? 'Making a preview…'
								: failed
									? "The preview couldn't be loaded."
									: 'This file has no preview. Download it to open it.'}
						</p>
						{download && preview === null && (
							<a
								href={download}
								download={el.name}
								onPointerDown={(e) => e.stopPropagation()}
								className="pointer-events-auto flex items-center gap-1.5 rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
							>
								<Download size={14} />
								Download
							</a>
						)}
					</div>
				)}
			</div>
		</div>
	)
}
