import type { Config } from '@react-router/dev/config'

export default {
	// the app renders on the server, like it did with Remix; the files stay in app/ and build to build/
	ssr: true,
	// inside Trackr it's served at /sparkstock/ (SPARKSTOCK_BASE=/sparkstock/ when building)
	basename: process.env.SPARKSTOCK_BASE || '/',
} satisfies Config
