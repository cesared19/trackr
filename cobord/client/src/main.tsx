import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './index.css'
import './trackr-theme.css'
import { embedded, inTrackr } from './lib/trackr'

// inside Trackr, co-bord wears Trackr's colors (trackr-theme.css applies under html.trackr)
if (inTrackr) document.documentElement.classList.add('trackr')
if (embedded) document.documentElement.classList.add('embedded')

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<App />
	</StrictMode>,
)
