import { useEffect, useState } from 'react'
import { Link, useFetcher, useRevalidator } from 'react-router'
import { ErrorMessage } from '~/components/ErrorMessage'
import { ErrorResponse, ImportConnection, ImportJob } from '~/models/types'
import { Project } from '~/models/project'
import { Route } from '~/utility/Routes'

type ImportResponse =
	| ErrorResponse
	| { intent: 'connect'; connection: ImportConnection }
	| { intent: 'start'; job: ImportJob }

// what was copied, singular and plural
const COUNTS: [string, string, string][] = [
	['testCases', 'test case', 'test cases'],
	['sections', 'suite or section', 'suites and sections'],
	['sharedSteps', 'shared step', 'shared steps'],
	['properties', 'property', 'properties'],
	['testPlans', 'test plan', 'test plans'],
	['builds', 'build', 'builds'],
	['testRuns', 'test run', 'test runs'],
	['results', 'result', 'results'],
	['files', 'file', 'files'],
	['people', 'person added', 'people added'],
]

const input =
	'mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500'

function summary(counts: Record<string, number>) {
	const parts = COUNTS.filter(([key]) => counts[key]).map(
		([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : many}`,
	)
	return parts.length ? parts.join(', ') : 'nothing new'
}

/**
 * Copies a project from the SparkyTC someone tested in before into this one, signing in there with their own
 * account: suites, test cases, plans, builds and test runs with their results. Copying again only adds what's new.
 */
export function ServerImport({ project }: { project: Project }) {
	const connect = useFetcher<ImportResponse>()
	const start = useFetcher<ImportResponse>()
	const status = useFetcher<{ job: ImportJob | null }>()
	const revalidator = useRevalidator()
	const action = Route.projectImport(project.projectShortCode)
	const [remoteCode, setRemoteCode] = useState('')

	const connection =
		connect.data && 'connection' in connect.data
			? connect.data.connection
			: undefined
	const job =
		status.data?.job ??
		(start.data && 'job' in start.data ? start.data.job : undefined)
	const error =
		(connect.data && 'message' in connect.data && connect.data.message) ||
		(start.data && 'message' in start.data && start.data.message) ||
		undefined

	// the copy that ran or runs, when the page opens
	useEffect(() => {
		status.load(action)
		// once per project
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [action])

	// while it runs, how far it got every second and a half; when it ends, the test cases again
	const running = job?.state === 'running'
	useEffect(() => {
		if (!running) return
		const timer = setInterval(() => status.load(action), 1500)
		return () => clearInterval(timer)
		// polls while running
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [running, action])
	useEffect(() => {
		if (job?.state === 'done') revalidator.revalidate()
		// once when it's done
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [job?.state])

	// the project with the same short code there, if any, is the one to copy
	useEffect(() => {
		if (!connection) return
		setRemoteCode(
			connection.projects.find(
				(p) => p.projectShortCode === project.projectShortCode,
			)?.projectShortCode ??
				connection.projects[0]?.projectShortCode ??
				'',
		)
	}, [connection, project.projectShortCode])

	return (
		<section
			aria-labelledby="server-import"
			className="space-y-4 rounded-lg border border-gray-200 bg-white p-4"
		>
			<div>
				<h3 id="server-import" className="text-lg font-semibold text-gray-900">
					From another SparkyTC
				</h3>
				<p className="mt-1 text-sm text-gray-600">
					Copy a project from the SparkyTC you tested in before: its suites and
					sections, test cases with their steps and files, test plans, builds
					and test runs with every result. Sign in there with your own account;
					nothing changes on that server. Copying again only adds what&apos;s
					new.
				</p>
			</div>

			{error && <ErrorMessage message={error} />}

			{!connection && (
				<connect.Form
					method="post"
					action={action}
					onSubmit={(event) => {
						event.preventDefault()
						const form = new FormData(event.currentTarget)
						connect.submit(
							{
								intent: 'connect',
								url: String(form.get('url') ?? ''),
								username: String(form.get('username') ?? ''),
								password: String(form.get('password') ?? ''),
							},
							{ method: 'post', action, encType: 'application/json' },
						)
					}}
					className="grid gap-3 sm:grid-cols-3"
				>
					<label className="text-sm font-medium text-gray-700 sm:col-span-3">
						Address of that SparkyTC
						<input
							name="url"
							required
							placeholder="http://sparkytc.example.com:3000"
							className={input}
						/>
						<span className="mt-1 block text-xs font-normal text-gray-500">
							The address you opened it at. Its API is also tried on port 8080
							of the same server.
						</span>
					</label>
					<label className="text-sm font-medium text-gray-700">
						Your username there
						<input
							name="username"
							required
							autoComplete="off"
							className={input}
						/>
					</label>
					<label className="text-sm font-medium text-gray-700">
						Password
						<input
							name="password"
							type="password"
							required
							autoComplete="off"
							className={input}
						/>
					</label>
					<div className="flex items-end">
						<button
							type="submit"
							disabled={connect.state !== 'idle' || running}
							className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
						>
							{connect.state !== 'idle' ? 'Signing in…' : 'Sign in there'}
						</button>
					</div>
				</connect.Form>
			)}

			{connection && !running && (
				<div className="space-y-3">
					<p className="text-sm text-gray-600">
						Signed in to <b>{connection.server}</b>.
					</p>
					{connection.projects.length === 0 ? (
						<p className="text-sm text-gray-600">
							That account can&apos;t open any project there.
						</p>
					) : (
						<div className="flex flex-wrap items-end gap-3">
							<label className="text-sm font-medium text-gray-700">
								Project to copy
								<select
									value={remoteCode}
									onChange={(event) => setRemoteCode(event.target.value)}
									className={input}
								>
									{connection.projects.map((p) => (
										<option key={p.projectID} value={p.projectShortCode}>
											{p.title} ({p.projectShortCode})
										</option>
									))}
								</select>
							</label>
							<button
								type="button"
								disabled={!remoteCode || start.state !== 'idle'}
								onClick={() =>
									start.submit(
										{
											intent: 'start',
											connection: connection.connection,
											remoteProjectShortCode: remoteCode,
										},
										{ method: 'post', action, encType: 'application/json' },
									)
								}
								className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
							>
								Copy into {project.title}
							</button>
						</div>
					)}
				</div>
			)}

			{job && (
				<div
					role="status"
					aria-label="Copy from another SparkyTC"
					className={`rounded-md px-3 py-2 text-sm ${
						job.state === 'failed'
							? 'bg-red-50 text-red-800'
							: job.state === 'done'
								? 'bg-green-50 text-green-800'
								: 'bg-gray-50 text-gray-800'
					}`}
				>
					{job.state === 'running' && (
						<p>
							Copying {job.source}… <b>{job.step}</b>
							{Object.keys(job.counts).length > 0 &&
								` · so far ${summary(job.counts)}`}
						</p>
					)}
					{job.state === 'done' && (
						<p>
							Copied {job.source}: {summary(job.counts)}.{' '}
							<Link
								to={Route.viewProjectTestCases(project.projectShortCode)}
								className="font-medium underline"
							>
								See the test cases
							</Link>
						</p>
					)}
					{job.state === 'failed' && (
						<p>
							Copying {job.source} stopped. What was copied stays; copying again
							goes on from there.
						</p>
					)}
					{job.problems.length > 0 && (
						<ul className="mt-2 list-disc pl-5 text-xs">
							{job.problems.map((problem) => (
								<li key={problem}>{problem}</li>
							))}
						</ul>
					)}
				</div>
			)}
		</section>
	)
}
