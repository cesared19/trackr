import { reactRouter } from '@react-router/dev/vite'
import { defineConfig } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'

export default defineConfig({
	// inside Trackr it's served at /sparkytc/ (SPARKYTC_BASE=/sparkytc/ when building)
	base: process.env.SPARKYTC_BASE || '/',
	plugins: [reactRouter(), tsconfigPaths()],
})
