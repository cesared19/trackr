import { Download, Headphones, Music, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { type AudioSync, type BoardAudio, BoardAudioContext, audioTime, audioTracks, formatTime, useBoardAudio } from './audio'
import type { ElementMap } from './geometry'
import { downloadUrl, MEDIA_HEADER, mediaUrl, safeUrl } from './media'
import { type MediaSync, MediaSyncContext } from './mediaSync'
import type { MediaElement } from './types'

/** Shared playback for the board's blocks: videos and PDFs (each on its own) and the board's audio. */
export function BoardMediaProvider({
	media,
	audio,
	elements,
	children,
}: {
	media: MediaSync
	audio: AudioSync
	elements: ElementMap
	children: ReactNode
}) {
	return (
		<MediaSyncContext.Provider value={media}>
			<BoardAudioProvider sync={audio} elements={elements}>
				{children}
			</BoardAudioProvider>
		</MediaSyncContext.Provider>
	)
}

/** Seconds from the end at which a track counts as finished when someone opens the board late. */
const LATE_END = 5

/**
 * Plays the board's audio for this person, following the shared state: one hidden player for the whole board, so
 * it keeps playing when the block is off screen. Editors' players move on to the next track when one ends.
 */
export function BoardAudioProvider({ sync, elements, children }: { sync: AudioSync; elements: ElementMap; children: ReactNode }) {
	const subscribe = useCallback(
		(onChange: () => void) => {
			sync.map.observe(onChange)
			return () => sync.map.unobserve(onChange)
		},
		[sync],
	)
	const state = useSyncExternalStore(subscribe, () => sync.get())
	const tracks = useMemo(() => audioTracks(elements), [elements])
	const ref = useRef<HTMLAudioElement>(null)
	const [blocked, setBlocked] = useState(false)
	const [muted, setMuted] = useState(false)
	const current = state ? tracks.find((t) => t.id === state.current) : undefined
	const src = current ? safeUrl(mediaUrl(current)) : null

	/** The current track is over: on to the next one, or stop (if it ended long ago, nobody heard the next one start). */
	const finish = useCallback(
		(late: boolean) => {
			if (!state?.playing) return
			const next = tracks[tracks.findIndex((t) => t.id === state.current) + 1]
			const ended = state.current
			sync.set(next && !late ? { current: next.id, playing: true, time: 0 } : { current: ended, playing: false, time: 0 }, (now) =>
				Boolean(now?.playing && now.current === ended && now.at === state.at),
			)
		},
		[state, tracks, sync],
	)

	const apply = useCallback(async () => {
		const audio = ref.current
		if (!audio) return
		if (!state || !src) {
			if (!audio.paused) audio.pause()
			setBlocked(false)
			return
		}
		// wait for the length, to know if the track is already over
		if (audio.readyState < 1) return
		const expected = audioTime(state)
		if (state.playing && Number.isFinite(audio.duration) && expected >= audio.duration - 0.25) {
			if (!audio.paused) audio.pause()
			finish(expected - audio.duration > LATE_END)
			return
		}
		if (Math.abs(audio.currentTime - expected) > 1) audio.currentTime = expected
		if (!state.playing) {
			if (!audio.paused) audio.pause()
			setBlocked(false)
			return
		}
		if (audio.paused)
			try {
				await audio.play()
				setBlocked(false)
			} catch (e) {
				// the browser wants a click before playing with sound
				if ((e as Error).name === 'NotAllowedError') setBlocked(true)
			}
	}, [state, src, finish])

	useEffect(() => {
		void apply()
	}, [apply])

	// drift: check now and then while playing together
	useEffect(() => {
		if (!state?.playing) return
		const id = setInterval(() => void apply(), 5000)
		return () => clearInterval(id)
	}, [state?.playing, apply])

	const value = useMemo<BoardAudio>(() => {
		const now = () => (state ? audioTime(state) : 0)
		const play = (id: string) => {
			setBlocked(false)
			if (state?.current === id && tracks.some((t) => t.id === id)) sync.set({ current: id, playing: true, time: now() })
			else sync.set({ current: id, playing: true, time: 0 })
		}
		return {
			state,
			tracks,
			canControl: sync.canControl,
			blocked,
			// where everyone is now, within the click the browser asked for
			join: () => void apply(),
			muted,
			setMuted,
			play,
			pause: () => state && sync.set({ current: state.current, playing: false, time: now() }),
			seek: (time) => state && sync.set({ current: state.current, playing: state.playing, time }),
			step: (by, from) => {
				const base = from ?? state?.current
				const index = tracks.findIndex((t) => t.id === base)
				const target = tracks[index < 0 ? 0 : index + by]
				if (target) play(target.id)
			},
			position: () => {
				const audio = ref.current
				const loaded = !!audio && audio.readyState >= 1
				const playingHere = loaded && !audio.paused
				return {
					time: state?.playing && !playingHere ? now() : loaded ? audio.currentTime : (state?.time ?? 0),
					duration: loaded && Number.isFinite(audio.duration) ? audio.duration : current?.duration,
				}
			},
		}
	}, [state, tracks, sync, blocked, muted, current, apply])

	return (
		<BoardAudioContext.Provider value={value}>
			{children}
			<audio
				ref={ref}
				src={src ?? undefined}
				preload="auto"
				muted={muted}
				onLoadedMetadata={() => void apply()}
				onEnded={() => finish(false)}
				hidden
			/>
		</BoardAudioContext.Provider>
	)
}

/** Re-renders a few times a second while `on`, for the time and the progress bar. */
function useTick(on: boolean) {
	const [, setTick] = useState(0)
	useEffect(() => {
		if (!on) return
		const id = setInterval(() => setTick((t) => t + 1), 250)
		return () => clearInterval(id)
	}, [on])
}

const roundButton =
	'flex items-center justify-center rounded-full text-gray-700 hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent dark:text-gray-200 dark:hover:bg-gray-700'

const viewerHint = 'Only editors control what the board plays'

/** An audio block: plays for everyone on the board, one track at a time. */
export function AudioView({ el, frame, active }: { el: MediaElement; frame: React.CSSProperties; active: boolean }) {
	const audio = useBoardAudio()
	const isCurrent = audio?.state?.current === el.id
	const playing = isCurrent && !!audio?.state?.playing
	useTick(playing)
	const position = isCurrent && audio ? audio.position() : { time: 0, duration: el.duration }
	const index = audio?.tracks.findIndex((t) => t.id === el.id) ?? -1
	const count = audio?.tracks.length ?? 0
	const canControl = !!audio?.canControl
	const download = downloadUrl(el) ?? safeUrl(el.src)
	const duration = position.duration
	return (
		<div data-el={el.id} style={frame} className="flex flex-col text-gray-800 dark:text-gray-100">
			<div
				style={{ height: MEDIA_HEADER, fontSize: 13 }}
				className="flex shrink-0 cursor-move items-center gap-2 border-b border-gray-200 bg-gray-50 px-2.5 dark:border-gray-700 dark:bg-gray-800"
			>
				<Music size={15} className={`shrink-0 ${playing ? 'text-brand-600 dark:text-brand-300' : 'text-gray-500 dark:text-gray-400'}`} />
				<span className="min-w-0 flex-1 truncate font-medium">{el.name}</span>
				{download && (
					<a
						href={download}
						download={el.name}
						title="Download"
						onPointerDown={(e) => e.stopPropagation()}
						className="rounded p-1 text-gray-500 hover:bg-gray-200 hover:text-gray-900 dark:hover:bg-gray-700 dark:hover:text-white"
					>
						<Download size={14} />
						<span className="sr-only">Download {el.name}</span>
					</a>
				)}
			</div>
			<div
				data-interactive={active ? '' : undefined}
				style={{ pointerEvents: active ? 'auto' : 'none' }}
				className="flex min-h-0 flex-1 flex-col justify-center gap-1.5 px-3"
			>
				<div className="flex items-center gap-1">
					<button
						type="button"
						aria-label="Previous track"
						title={canControl ? 'Previous track' : viewerHint}
						disabled={!canControl || index <= 0}
						onClick={() => audio?.step(-1, el.id)}
						className={`${roundButton} h-8 w-8`}
					>
						<SkipBack size={16} />
					</button>
					<button
						type="button"
						aria-label={playing ? 'Pause' : 'Play'}
						title={canControl ? (playing ? 'Pause for everyone' : 'Play for everyone') : viewerHint}
						disabled={!canControl}
						onClick={() => (playing ? audio?.pause() : audio?.play(el.id))}
						className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-40"
					>
						{playing ? <Pause size={18} /> : <Play size={18} className="translate-x-px" />}
					</button>
					<button
						type="button"
						aria-label="Next track"
						title={canControl ? 'Next track' : viewerHint}
						disabled={!canControl || index < 0 || index >= count - 1}
						onClick={() => audio?.step(1, el.id)}
						className={`${roundButton} h-8 w-8`}
					>
						<SkipForward size={16} />
					</button>
					<div className="ml-2 min-w-0 flex-1 text-xs leading-tight text-gray-500 dark:text-gray-400">
						<p className="truncate">
							{playing ? 'Playing for everyone' : isCurrent ? 'Paused' : 'Board audio'}
							{count > 1 && index >= 0 ? ` · ${index + 1} of ${count}` : ''}
						</p>
						{isCurrent && audio?.state?.by && <p className="truncate">by {audio.state.by}</p>}
					</div>
				</div>
				<div className="flex items-center gap-2 text-[11px] text-gray-500 tabular-nums dark:text-gray-400">
					<span>{formatTime(position.time)}</span>
					<input
						type="range"
						aria-label="Position"
						min={0}
						max={duration && Number.isFinite(duration) ? duration : 1}
						step={1}
						value={Math.min(position.time, duration ?? position.time)}
						disabled={!canControl || !isCurrent || !duration}
						onChange={(e) => audio?.seek(Number(e.target.value))}
						onPointerDown={(e) => e.stopPropagation()}
						className="h-1 min-w-0 flex-1 accent-brand-600"
					/>
					<span>{formatTime(duration)}</span>
				</div>
			</div>
		</div>
	)
}

/** While the board plays audio: what's playing, its controls, and the click browsers ask for before playing sound. */
export function NowPlaying({ onLocate }: { onLocate: (id: string) => void }) {
	const audio = useBoardAudio()
	const state = audio?.state
	const track = state ? audio.tracks.find((t) => t.id === state.current) : undefined
	if (!audio || !state || !track || (!state.playing && !audio.blocked)) return null
	const index = audio.tracks.indexOf(track)
	if (audio.blocked)
		return (
			<button
				type="button"
				onClick={audio.join}
				className="flex max-w-full items-center gap-2 rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg hover:bg-brand-700"
			>
				<Headphones size={16} className="shrink-0" />
				<span className="truncate">{state.by} is playing audio. Click to listen along.</span>
			</button>
		)
	return (
		<div
			role="status"
			aria-label="Board audio"
			className="flex max-w-full items-center gap-1 rounded-full border border-gray-200 bg-white py-1 pr-1 pl-3 text-sm shadow-lg dark:border-gray-700 dark:bg-gray-900"
		>
			<Music size={15} className="shrink-0 text-brand-600 dark:text-brand-300" />
			<button
				type="button"
				onClick={() => onLocate(track.id)}
				title="Show on the board"
				className="max-w-48 min-w-0 truncate rounded px-1 hover:underline"
			>
				{track.name}
			</button>
			{audio.canControl && (
				<>
					<button
						type="button"
						aria-label="Previous track"
						disabled={index <= 0}
						onClick={() => audio.step(-1)}
						className={`${roundButton} h-7 w-7`}
					>
						<SkipBack size={14} />
					</button>
					<button type="button" aria-label="Pause" onClick={audio.pause} className={`${roundButton} h-7 w-7`}>
						<Pause size={15} />
					</button>
					<button
						type="button"
						aria-label="Next track"
						disabled={index >= audio.tracks.length - 1}
						onClick={() => audio.step(1)}
						className={`${roundButton} h-7 w-7`}
					>
						<SkipForward size={14} />
					</button>
				</>
			)}
			<button
				type="button"
				aria-pressed={audio.muted}
				aria-label={audio.muted ? 'Unmute for me' : 'Mute for me'}
				title={audio.muted ? 'Unmute for me' : 'Mute for me (it keeps playing for everyone else)'}
				onClick={() => audio.setMuted(!audio.muted)}
				className={`${roundButton} h-7 w-7`}
			>
				{audio.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
			</button>
		</div>
	)
}
