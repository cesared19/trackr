import { lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { Layout } from './components/Layout'
import { Spinner } from './components/ui'
import { AuthProvider, useAuth } from './lib/auth'
import { Account } from './pages/Account'
import { Login, Setup } from './pages/Login'
import { Project } from './pages/Project'
import { Projects } from './pages/Projects'
import { Users } from './pages/Users'
import { basename, inTrackr, signInThroughTrackr, useTrackrTheme } from './lib/trackr'

const BoardPage = lazy(() => import('./board/BoardPage'))
const GuestBoard = lazy(() => import('./board/GuestBoard'))

function RequireUser({ admin = false }: { admin?: boolean }) {
	const { user, loading, needsSetup } = useAuth()
	const location = useLocation()
	if (loading)
		return (
			<div className="flex h-full">
				<Spinner />
			</div>
		)
	if (inTrackr && !user) return <TrackrSignIn />
	if (needsSetup) return <Navigate to="/setup" replace />
	if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
	if (admin && !user.isAdmin) return <Navigate to="/" replace />
	return <Outlet />
}

/** Inside Trackr there's no co-bord sign-in page: Trackr's session signs in. */
function TrackrSignIn() {
	const location = useLocation()
	useEffect(() => {
		void signInThroughTrackr(`${basename}${location.pathname === '/login' ? '/' : location.pathname}${location.search}`)
	}, [location.pathname, location.search])
	return (
		<div className="flex h-full">
			<Spinner />
		</div>
	)
}

function NotFound() {
	return <p className="text-sm text-gray-600 dark:text-gray-400">This page does not exist.</p>
}

export function App() {
	useTrackrTheme()
	return (
		<AuthProvider>
			<BrowserRouter basename={basename || undefined}>
				<Routes>
					<Route path="/login" element={inTrackr ? <TrackrSignIn /> : <Login />} />
					<Route path="/setup" element={inTrackr ? <TrackrSignIn /> : <Setup />} />
					<Route
						path="/g/:token"
						element={
							<Suspense fallback={null}>
								<GuestBoard />
							</Suspense>
						}
					/>
					<Route element={<RequireUser />}>
						<Route
							path="/boards/:boardId"
							element={
								<Suspense
									fallback={
										<div className="flex h-full">
											<Spinner />
										</div>
									}
								>
									<BoardPage />
								</Suspense>
							}
						/>
						<Route element={<Layout />}>
							<Route index element={<Projects />} />
							<Route path="/projects/:projectId" element={<Project />} />
							<Route path="/account" element={<Account />} />
							<Route element={<RequireUser admin />}>
								<Route path="/users" element={<Users />} />
							</Route>
							<Route path="*" element={<NotFound />} />
						</Route>
					</Route>
				</Routes>
			</BrowserRouter>
		</AuthProvider>
	)
}
