import { inTrackr } from '~/utility/BasePath'

export type Lang = 'en' | 'es'

export const LANGS: { value: Lang; label: string }[] = [
	{ value: 'es', label: 'Español' },
	{ value: 'en', label: 'English' },
]

export const LANG_COOKIE = 'sparkstock_lang'

export function parseLang(value: string | null | undefined): Lang | undefined {
	if (!value) return undefined
	const first = value.trim().toLowerCase()
	if (first.startsWith('es')) return 'es'
	if (first.startsWith('en')) return 'en'
	return undefined
}

/** Inside Trackr, the person's language is Trackr's (Profile → Language), which Trackr keeps in this cookie. */
export const TRACKR_LANG_COOKIE = 'trackr_lang'

const cookieValue = (request: Request, name: string) =>
	(request.headers.get('Cookie') ?? '')
		.split(';')
		.map((part) => part.trim().split('='))
		.find(([key]) => key === name)?.[1]

/**
 * The language of a request. Inside Trackr: the person's Trackr language, English until they pick one there (Stock
 * has no switch of its own then). On its own: the person's choice (a cookie in their browser), or else their
 * browser's language, like ProDash. Spanish or English; anything else is English.
 */
export function requestLang(request: Request): Lang {
	if (inTrackr) return parseLang(cookieValue(request, TRACKR_LANG_COOKIE)) ?? 'en'
	const fromCookie = parseLang(cookieValue(request, LANG_COOKIE))
	if (fromCookie) return fromCookie
	const browser = (request.headers.get('Accept-Language') ?? '')
		.split(',')
		.map((part) => parseLang(part.split(';')[0]))
		.find(Boolean)
	return browser ?? 'en'
}
