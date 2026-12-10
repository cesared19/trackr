import type { MediaElement, MediaKind } from './types'

/** Height of the title bar of embedded blocks (not images), in board units. */
export const MEDIA_HEADER = 32

export interface NewMedia {
	kind: MediaKind
	src: string
	name: string
	start?: number
	assetId?: string
	duration?: number
	/** The page the link came from, for "Open" (TikTok). */
	href?: string
	/** A short link (vm.tiktok.com, fb.watch…) that the server follows before it can be embedded. */
	resolve?: string
	w: number
	h: number
}

const YOUTUBE_ID = /^[\w-]{11}$/

/** Seconds from YouTube's `t` / `start` values: "90", "90s", "1m30s", "1h2m3s". */
function youtubeStart(value: string | null): number | undefined {
	if (!value) return undefined
	if (/^\d+$/.test(value)) return Number(value)
	const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value)
	if (!m || !value) return undefined
	const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
	return seconds || undefined
}

const videoSize = { w: 560, h: 315 + MEDIA_HEADER }
/** An audio player block. */
export const AUDIO_SIZE = { w: 360, h: 104 + MEDIA_HEADER }
/** A Photoshop or Illustrator file until its preview says its proportions. */
export const DESIGN_SIZE = { w: 400, h: 300 + MEDIA_HEADER }

const SPOTIFY_SRC = /^(playlist|album|track|episode|show|artist)\/([A-Za-z0-9]{22})$/
const TIKTOK_ID = /^\d{8,25}$/
const INSTAGRAM_SRC = /^(p|reel|tv)\/([\w-]{5,64})$/
/** Vertical videos: TikTok and reels. */
const verticalSize = { w: 325, h: 578 + MEDIA_HEADER }

/** Facebook addresses of a post, photo or video. */
const FACEBOOK_ITEM = /^https:\/\/fb\.watch\/|\/(videos|posts|reel|photos?|share)\/|\/(watch|permalink\.php|story\.php|photo\.php)\b/

/** Facebook links that are videos (the others are posts). */
export const isFacebookVideo = (href: string) => /\/(videos|watch|reel|share\/v|share\/r)\b|^https:\/\/fb\.watch\//.test(href)

/** A Facebook address the plugins can show: facebook.com or fb.watch, https, as typed. */
function facebookHref(url: URL): string | null {
	const host = url.hostname.replace(/^(www|m|web|mbasic)\./, '')
	if (host !== 'facebook.com' && host !== 'fb.com' && host !== 'fb.watch') return null
	const clean = new URL(`https://${host === 'fb.watch' ? 'fb.watch' : 'www.facebook.com'}${url.pathname}`)
	// keep only what says which post or video it is
	for (const key of ['v', 'story_fbid', 'id', 'fbid']) {
		const value = url.searchParams.get(key)
		if (value) clean.searchParams.set(key, value)
	}
	return clean.toString()
}

/**
 * The address inside an embed code a site gives to share (TikTok's, YouTube's, Spotify's… `<iframe src="…">`,
 * or TikTok's `<blockquote cite="…">`), so pasting the code works like pasting the link. Only the address is
 * kept: it still has to be one parseMediaUrl recognizes, never an iframe to anywhere.
 */
export function embedCodeUrl(text: string): string | null {
	const code = text.trim()
	if (!/^<(iframe|blockquote)\b/i.test(code)) return null
	const m = /\b(?:src|cite)\s*=\s*["']([^"']+)["']/i.exec(code)
	return m ? m[1].replace(/&amp;/g, '&') : null
}

/** Recognizes YouTube, Google Drive, Vimeo, Spotify, TikTok, Instagram and Facebook links, and links to images, videos, audio and PDFs; any other web link becomes a link card. */
export function parseMediaUrl(raw: string): NewMedia | null {
	let url: URL
	try {
		url = new URL(raw.trim())
	} catch {
		return null
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
	const host = url.hostname.replace(/^(www|m|music)\./, '')
	const path = url.pathname

	if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
		let id: string | null = null
		if (host === 'youtu.be') id = path.split('/')[1] ?? null
		else if (path === '/watch') id = url.searchParams.get('v')
		else {
			const m = /^\/(?:shorts|embed|live|v)\/([\w-]+)/.exec(path)
			id = m?.[1] ?? null
		}
		if (id && YOUTUBE_ID.test(id)) {
			const start = youtubeStart(url.searchParams.get('t') ?? url.searchParams.get('start'))
			const shorts = path.startsWith('/shorts/')
			// a YouTube Music link keeps its address, so Open goes back to YouTube Music
			const music = url.hostname === 'music.youtube.com' ? { name: 'YouTube Music', href: url.toString() } : { name: 'YouTube video' }
			return { kind: 'youtube', src: id, start, ...music, ...(shorts ? { w: 315, h: 560 + MEDIA_HEADER } : videoSize) }
		}
	}

	if (host === 'drive.google.com') {
		const m = /^\/file\/d\/([\w-]+)/.exec(path)
		const id = m?.[1] ?? (path === '/open' ? url.searchParams.get('id') : null)
		if (id && /^[\w-]+$/.test(id)) return { kind: 'drive', src: id, name: 'Google Drive file', ...videoSize }
	}

	if (host === 'vimeo.com' || host === 'player.vimeo.com') {
		const m = /^\/(?:video\/)?(\d+)/.exec(path)
		if (m) return { kind: 'vimeo', src: m[1], name: 'Vimeo video', ...videoSize }
	}

	if (host === 'open.spotify.com') {
		// open.spotify.com/playlist/ID, also with a language (/intl-es/playlist/ID) or as an embed
		const m = /^(?:\/intl-[\w-]+)?(?:\/embed)?\/(playlist|album|track|episode|show|artist)\/([A-Za-z0-9]{22})(?:\/|$)/.exec(path)
		if (m) {
			const [, type, id] = m
			const short = type === 'track' || type === 'episode'
			return { kind: 'spotify', src: `${type}/${id}`, name: `Spotify ${type}`, w: 400, h: (short ? 152 : 380) + MEDIA_HEADER }
		}
	}

	if (host === 'tiktok.com' || host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
		// tiktok.com/@user/video/ID, /v/ID(.html), /embed/v2/ID, /player/v1/ID; short links are followed by the server
		const m = /^\/(?:@[\w.-]+\/video|v|embed(?:\/v2)?|player\/v1)\/(\d{8,25})/.exec(path)
		if (m) return { kind: 'tiktok', src: m[1], name: 'TikTok video', href: url.toString(), ...verticalSize }
		if (host !== 'tiktok.com' || path.startsWith('/t/'))
			return { kind: 'tiktok', src: '', name: 'TikTok video', resolve: url.toString(), ...verticalSize }
	}

	if (host === 'instagram.com') {
		const m = /^\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,64})/.exec(path)
		if (m) {
			const type = m[1] === 'reels' ? 'reel' : m[1]
			return type === 'p'
				? { kind: 'instagram', src: `p/${m[2]}`, name: 'Instagram post', w: 400, h: 620 + MEDIA_HEADER }
				: { kind: 'instagram', src: `${type}/${m[2]}`, name: 'Instagram reel', w: 400, h: 720 + MEDIA_HEADER }
		}
	}

	const fb = facebookHref(url)
	// a post, photo or video (a page or profile stays a link card)
	if (fb && FACEBOOK_ITEM.test(fb)) {
		// share links and fb.watch are followed by the server, to the post or video they stand for
		const short = /^https:\/\/fb\.watch\//.test(fb) || /\/share\//.test(fb)
		const video = isFacebookVideo(fb)
		const size = /\/reel\b|\/share\/r\b/.test(fb) ? verticalSize : video ? videoSize : { w: 500, h: 600 + MEDIA_HEADER }
		return { kind: 'facebook', src: fb, name: video ? 'Facebook video' : 'Facebook post', ...(short ? { resolve: fb } : {}), ...size }
	}

	const file = decodeURIComponent(path.split('/').pop() ?? '')
	const ext = file.split('.').pop()?.toLowerCase() ?? ''
	const href = url.toString()
	if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'].includes(ext)) return { kind: 'image', src: href, name: file, w: 400, h: 300 }
	if (['mp4', 'webm', 'ogv', 'mov', 'm4v'].includes(ext)) return { kind: 'video', src: href, name: file, ...videoSize }
	if (['mp3', 'wav', 'm4a', 'aac', 'oga', 'ogg', 'flac', 'opus'].includes(ext))
		return { kind: 'audio', src: href, name: file, ...AUDIO_SIZE }
	if (ext === 'pdf') return { kind: 'pdf', src: href, name: file, w: 420, h: 560 + MEDIA_HEADER }
	return { kind: 'link', src: href, name: url.hostname + (path === '/' ? '' : path), w: 360, h: 96 }
}

/** The address of the content itself: the uploaded file or the external URL. */
/** On a board opened with a share link, files are read with the link. */
let guestToken: string | null = null
export const setGuestToken = (token: string | null) => {
	guestToken = token
}
export const currentGuestToken = () => guestToken

/** The uploaded file as a download, with its name. */
export const downloadUrl = (el: MediaElement) =>
	el.assetId ? `/api/assets/${el.assetId}?download=1${guestToken ? `&guest=${encodeURIComponent(guestToken)}` : ''}` : null

export function mediaUrl(el: MediaElement): string {
	if (!el.assetId) return el.src
	return `/api/assets/${el.assetId}${guestToken ? `?guest=${encodeURIComponent(guestToken)}` : ''}`
}

/** Player address for YouTube, Drive, Vimeo, Spotify, TikTok and Instagram, built from the id only; Facebook's plugins from its address. */
export function embedUrl(el: MediaElement): string | null {
	const id = encodeURIComponent(el.src)
	switch (el.kind) {
		case 'youtube':
			return `https://www.youtube-nocookie.com/embed/${id}?rel=0${el.start ? `&start=${el.start}` : ''}`
		case 'drive':
			return `https://drive.google.com/file/d/${id}/preview`
		case 'vimeo':
			return `https://player.vimeo.com/video/${id}`
		case 'spotify': {
			const m = SPOTIFY_SRC.exec(el.src)
			return m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null
		}
		case 'tiktok':
			// the embed player, which the board controls with messages to play together; the same options as the
			// embed code TikTok gives when sharing (without them TikTok may show "Watch this video on TikTok" instead)
			return TIKTOK_ID.test(el.src) ? `https://www.tiktok.com/player/v1/${el.src}?embed_from=webapp_share&music_info=1&description=1` : null
		case 'instagram': {
			const m = INSTAGRAM_SRC.exec(el.src)
			return m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed/captioned/` : null
		}
		case 'facebook': {
			// Facebook's own plugins, given the post or video address: always on facebook.com
			const href = facebookSrc(el.src)
			if (!href) return null
			return isFacebookVideo(href)
				? `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(href)}&show_text=false`
				: `https://www.facebook.com/plugins/post.php?href=${encodeURIComponent(href)}&show_text=true`
		}
		default:
			return null
	}
}

/** A stored Facebook address, checked again: only facebook.com and fb.watch. */
function facebookSrc(src: string): string | null {
	try {
		return facebookHref(new URL(src))
	} catch {
		return null
	}
}

/** Where "Open" goes: the original page or file. */
export function openUrl(el: MediaElement): string | null {
	const id = encodeURIComponent(el.src)
	switch (el.kind) {
		case 'youtube':
			if (el.href && /^https:\/\/music\.youtube\.com\//.test(el.href)) return el.href
			return `https://www.youtube.com/watch?v=${id}${el.start ? `&t=${el.start}s` : ''}`
		case 'drive':
			return `https://drive.google.com/file/d/${id}/view`
		case 'vimeo':
			return `https://vimeo.com/${id}`
		case 'spotify': {
			const m = SPOTIFY_SRC.exec(el.src)
			return m ? `https://open.spotify.com/${m[1]}/${m[2]}` : null
		}
		case 'tiktok':
			return el.href && /^https:\/\/(www\.|m\.)?tiktok\.com\//.test(el.href)
				? el.href
				: TIKTOK_ID.test(el.src)
					? `https://www.tiktok.com/@/video/${el.src}`
					: null
		case 'instagram': {
			const m = INSTAGRAM_SRC.exec(el.src)
			return m ? `https://www.instagram.com/${m[1]}/${m[2]}/` : null
		}
		case 'facebook':
			return facebookSrc(el.src)
		case 'confluence':
		case 'kanban':
			return null
		default:
			return safeUrl(mediaUrl(el))
	}
}

/** Only web addresses and our own files are used as links or sources. */
export function safeUrl(url: string): string | null {
	if (url.startsWith('/api/assets/')) return url
	try {
		const u = new URL(url)
		return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
	} catch {
		return null
	}
}

/** Fits a natural size inside a box of `max` units, keeping the proportions. */
export function fitSize(w: number, h: number, max: number): { w: number; h: number } {
	if (!w || !h) return { w: max, h: Math.round(max * 0.75) }
	const scale = Math.min(1, max / Math.max(w, h))
	return { w: Math.max(40, Math.round(w * scale)), h: Math.max(40, Math.round(h * scale)) }
}

const FREE_SIZE: MediaKind[] = ['link', 'confluence', 'kanban', 'audio', 'spotify', 'instagram', 'facebook']
export const keepsRatio = (el: { type: string; kind?: MediaKind }) =>
	el.type === 'sticky' || (el.type === 'media' && !FREE_SIZE.includes(el.kind!))

/** Follows a short link (vm.tiktok.com, fb.watch, facebook.com/share/…) on the server, to what it can embed. */
export async function resolveMediaLink(boardId: string, media: NewMedia): Promise<NewMedia | null> {
	if (!media.resolve) return media
	try {
		const res = await fetch(`/api/boards/${boardId}/media/resolve`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ url: media.resolve }),
		})
		if (res.ok) {
			const { url } = (await res.json()) as { url: string }
			const resolved = parseMediaUrl(url)
			if (resolved && !resolved.resolve) return resolved
		}
	} catch {
		/* below */
	}
	// Facebook's plugins also take short links; a TikTok one can't be played without its id
	if (media.kind === 'facebook') return { ...media, resolve: undefined }
	return null
}
