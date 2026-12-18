import { inTrackr, withBase, withoutBase } from '~/utility/BasePath'
import {
	type LoaderFunctionArgs,
	isRouteErrorResponse,
	Links,
	Meta,
	Outlet,
	Scripts,
	ScrollRestoration,
	useLoaderData,
	useRouteError,
	useRouteLoaderData,
} from 'react-router'
import { useEffect } from 'react'
import { User, UserTheme } from '~/models/types'
import TopNavigation from '~/components/TopNavigation'
import { requireUser } from '~/utility/Authorization.server'
import { PROJECT_LIST_SCRIPT } from '~/utility/ProjectListVisibility'

import './tailwind.css'
import './trackr-theme.css'

// applied before the first paint so dark mode doesn't flash white while the page loads
const THEME_SCRIPT = `(function(){var t=document.documentElement.dataset.theme;if(t==='DARK'||(t!=='LIGHT'&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark')}})()`

// inside Trackr: Trackr's light/dark choice (localStorage "theme" on the same address) and its palette; opened on its
// own (a link from a Jira issue, say), the page goes to Trackr's Tests page, which shows it inside Trackr. Opened in a
// Trackr project, Trackr says which (?inProject=<code>; empty on its Tests page) and the frame keeps it: its own top
// bar, project list and title then hide (trackr-theme.css)
const TRACKR_SCRIPT = `(function(){var d=document.documentElement;d.classList.add('trackr');try{if(window.top===window.self&&!/^\\/sparkytc\\/sso/.test(location.pathname)){location.replace('/tests'+location.pathname.replace(/^\\/sparkytc/,'')+location.search+location.hash);return}}catch(e){}try{var q=new URLSearchParams(location.search);if(q.has('inProject')){var c=q.get('inProject');if(c)sessionStorage.setItem('sparky.inProject',c);else sessionStorage.removeItem('sparky.inProject')}if(sessionStorage.getItem('sparky.inProject'))d.dataset.inProject=sessionStorage.getItem('sparky.inProject')}catch(e){}var t=null;try{t=localStorage.getItem('theme')}catch(e){}d.classList.toggle('dark',t==='dark'||(t!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches))})()`

function useTheme(theme: UserTheme) {
	useEffect(() => {
		if (inTrackr) {
			const query = window.matchMedia('(prefers-color-scheme: dark)')
			const apply = () => {
				let t: string | null = null
				try {
					t = localStorage.getItem('theme')
				} catch {
					// no storage: follow the system
				}
				document.documentElement.classList.toggle('dark', t === 'dark' || (t !== 'light' && query.matches))
			}
			apply()
			const onStorage = (e: StorageEvent) => e.key === 'theme' && apply()
			window.addEventListener('storage', onStorage)
			query.addEventListener('change', apply)
			return () => {
				window.removeEventListener('storage', onStorage)
				query.removeEventListener('change', apply)
			}
		}
		const query = window.matchMedia('(prefers-color-scheme: dark)')
		const apply = () =>
			document.documentElement.classList.toggle(
				'dark',
				theme === UserTheme.dark ||
					(theme === UserTheme.system && query.matches),
			)
		apply()
		query.addEventListener('change', apply)
		return () => query.removeEventListener('change', apply)
	}, [theme])
}

export function Layout({ children }: { children: React.ReactNode }) {
	const data = useRouteLoaderData('root') as { user?: User } | undefined
	const theme = data?.user?.theme ?? UserTheme.system
	useTheme(theme)

	return (
		<html lang="en" data-theme={theme} suppressHydrationWarning>
			<head>
				<script dangerouslySetInnerHTML={{ __html: inTrackr ? TRACKR_SCRIPT : THEME_SCRIPT }} />
				<script dangerouslySetInnerHTML={{ __html: PROJECT_LIST_SCRIPT }} />
				<meta charSet="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>SparkyTC</title>
				<Meta />
				<Links />
			</head>
			<body>
				{children}
				<ScrollRestoration />
				<Scripts />
			</body>
		</html>
	)
}

export function links() {
	return [
		{ rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
		{
			rel: 'icon',
			type: 'image/png',
			sizes: '16x16',
			href: '/favicon-16x16.png',
		},
		{
			rel: 'icon',
			type: 'image/png',
			sizes: '32x32',
			href: '/favicon-32x32.png',
		},
		{ rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
	]
}

export async function loader({ request }: LoaderFunctionArgs) {
	// the login page is the only page available without a session
	const path = withoutBase(new URL(request.url).pathname)
	if (path === '/login' || path === '/sso') {
		return { user: undefined }
	}
	const { user } = await requireUser(request)
	return { user }
}

export default function App() {
	const { user } = useLoaderData<typeof loader>()
	return (
		<div className="flex h-app flex-col">
			{user && <TopNavigation user={user} />}
			<Outlet />
		</div>
	)
}

export function ErrorBoundary() {
	const error = useRouteError()
	const message = isRouteErrorResponse(error)
		? error.status === 403
			? 'You do not have permission to view this page.'
			: `${error.status} ${error.statusText || error.data}`
		: error instanceof Error
			? error.message
			: 'An unexpected error occurred'

	return (
		<div className="flex h-app items-center justify-center p-6">
			<div className="max-w-md space-y-4 text-center">
				<h1 className="text-xl font-semibold text-gray-900">
					Something went wrong
				</h1>
				<p className="text-sm text-gray-600">{message}</p>
				<a href={withBase('/')} className="text-sm text-brand-600 hover:underline">
					Go to projects
				</a>
			</div>
		</div>
	)
}
