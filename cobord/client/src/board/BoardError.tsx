import { TriangleAlert } from 'lucide-react'
import { Component, type ReactNode } from 'react'

/**
 * Keeps a failure while drawing the board from leaving a blank page: it says so, and offers to reload.
 * Changes already sent to the server are kept.
 */
export class BoardErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
	state = { error: null as Error | null }

	static getDerivedStateFromError(error: Error) {
		return { error }
	}

	componentDidCatch(error: Error) {
		console.error('The board failed to draw', error)
	}

	render() {
		if (!this.state.error) return this.props.children
		return (
			<div role="alert" className="flex h-full items-center justify-center p-6" style={{ background: 'var(--board-bg)' }}>
				<div className="max-w-sm rounded-xl border border-gray-200 bg-white p-5 text-center shadow-lg dark:border-gray-700 dark:bg-gray-900">
					<TriangleAlert size={28} className="mx-auto text-amber-500" />
					<p className="mt-2 font-semibold">This board couldn't be shown</p>
					<p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
						Something on it can't be drawn by this version of co-bord. Reload to try again; what was saved is safe.
					</p>
					<p className="mt-2 truncate text-xs text-gray-400" title={this.state.error.message}>
						{this.state.error.message}
					</p>
					<button
						type="button"
						onClick={() => window.location.reload()}
						className="mt-4 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
					>
						Reload
					</button>
				</div>
			</div>
		)
	}
}
