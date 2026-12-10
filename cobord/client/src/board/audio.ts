import { createContext, useContext } from 'react'
import * as Y from 'yjs'
import { serverNow } from './session'
import type { ElementMap } from './geometry'
import type { MediaElement } from './types'

/**
 * What the board is playing: one audio block at a time, the same for everyone. `time` is the position at `at`
 * (server time, ms). Kept in the board document, outside undo; only editors change it.
 */
export interface AudioState {
	current: string
	playing: boolean
	time: number
	at: number
	by: string
}

const KEY = 'player'

export class AudioSync {
	readonly map: Y.Map<AudioState>

	constructor(
		doc: Y.Doc,
		readonly canControl: boolean,
		readonly name: string,
	) {
		this.map = doc.getMap<AudioState>('audio')
	}

	get(): AudioState | null {
		return this.map.get(KEY) ?? null
	}

	set(next: Omit<AudioState, 'by' | 'at'>, onlyIf?: (now: AudioState | null) => boolean) {
		if (!this.canControl) return
		// not LOCAL: playback isn't something to undo
		this.map.doc?.transact(() => {
			if (onlyIf && !onlyIf(this.get())) return
			this.map.set(KEY, { ...next, at: serverNow(), by: this.name })
		})
	}
}

/** Where the board's audio should be now. */
export const audioTime = (s: AudioState) => s.time + (s.playing ? Math.max(0, serverNow() - s.at) / 1000 : 0)

/** The board's audio blocks in reading order (top to bottom, then left to right): the order "next" follows. */
export const audioTracks = (elements: ElementMap) =>
	[...elements.values()]
		.filter((el): el is MediaElement => el.type === 'media' && el.kind === 'audio')
		.sort((a, b) => (Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x))

/** "3:07", or "1:02:03". */
export function formatTime(seconds: number | undefined): string {
	if (seconds === undefined || !Number.isFinite(seconds)) return '–:––'
	const s = Math.max(0, Math.floor(seconds))
	const h = Math.floor(s / 3600)
	const m = Math.floor((s % 3600) / 60)
	const sec = String(s % 60).padStart(2, '0')
	return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** What audio blocks and the now-playing bar use. */
export interface BoardAudio {
	state: AudioState | null
	tracks: MediaElement[]
	canControl: boolean
	/** The browser blocked playing with sound until this person clicks. */
	blocked: boolean
	join: () => void
	muted: boolean
	setMuted: (muted: boolean) => void
	play: (id: string) => void
	pause: () => void
	seek: (time: number) => void
	/** The track after (1) or before (-1) the given one, or the current one. */
	step: (by: 1 | -1, from?: string) => void
	/** Position and length of the current track, read from the player. */
	position: () => { time: number; duration: number | undefined }
}

export const BoardAudioContext = createContext<BoardAudio | null>(null)
export const useBoardAudio = () => useContext(BoardAudioContext)
