// ProDash's dashboard, built into Trackr as Insights. Sign-in is Trackr's; the project can be preset from the URL.
import { useEffect } from 'react'
import { setApiLang, UnauthorizedError } from './api'
import { Dashboard } from './components/Dashboard'
import { LangContext, MESSAGES } from './i18n'
import { useSettings } from './settings'
import './insights.css'
import './insights-theme.css'

export default function InsightsApp({ projectKey }: { projectKey?: string }) {
	const [settings, update] = useSettings()
	const t = MESSAGES[settings.lang] ?? MESSAGES.en
	setApiLang(settings.lang)

	useEffect(() => {
		if (projectKey && projectKey !== settings.projectKey) update({ projectKey })
	}, [projectKey]) // eslint-disable-line react-hooks/exhaustive-deps

	// Big text scales the rem units, so it lives on <html> while Insights is open
	useEffect(() => {
		document.documentElement.classList.toggle('big-text', settings.bigText)
		return () => document.documentElement.classList.remove('big-text')
	}, [settings.bigText])

	return (
		<LangContext.Provider value={t}>
			<div className="insights" lang={settings.lang}>
				<Dashboard
					settings={settings}
					update={update}
					mock={false}
					onUnauthorized={(e: unknown) => {
						if (e instanceof UnauthorizedError) window.dispatchEvent(new Event('trackr:logout'))
					}}
				/>
			</div>
		</LangContext.Provider>
	)
}
