import { type ActionFunctionArgs, type LoaderFunctionArgs } from 'react-router'
import { requireAPI } from '~/utility/API.server'
import { APIRoute } from '~/utility/Routes'
import { Tools } from '~/utility/Tools'
import { FetchResponse, ImportConnection, ImportJob } from '~/models/types'

// how the copy from another SparkyTC server is going (null before the first)
export async function loader({ request, params }: LoaderFunctionArgs) {
	const api = await requireAPI(request)
	try {
		const response = await api.get<FetchResponse<ImportJob | null>>(
			APIRoute.projectImport(params.projectShortCode ?? ''),
		)
		return { job: response.data }
	} catch (error) {
		return { job: null, ...Tools.mapErrorToResponse(error) }
	}
}

// connect: sign in to the other server and list its projects; start: copy one of them into this project
export async function action({ request, params }: ActionFunctionArgs) {
	const api = await requireAPI(request)
	const path = APIRoute.projectImport(params.projectShortCode ?? '')
	try {
		const { intent, ...body } = await request.json()
		if (intent === 'connect') {
			const response = await api.post<FetchResponse<ImportConnection>>(
				`${path}/connect`,
				{ body },
			)
			return { intent, connection: response.data }
		}
		if (intent === 'start') {
			const response = await api.post<FetchResponse<ImportJob>>(path, {
				body,
			})
			return { intent, job: response.data }
		}
		throw 'Invalid request'
	} catch (error) {
		return Response.json(Tools.mapErrorToResponse(error), { status: 400 })
	}
}
