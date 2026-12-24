import { reactRouter } from '@react-router/dev/vite'
import { defineConfig } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'

export default defineConfig({
	// inside Trackr it's served at /sparkstock/ (SPARKSTOCK_BASE=/sparkstock/ when building)
	base: process.env.SPARKSTOCK_BASE || '/',
	plugins: [reactRouter(), tsconfigPaths()],
})
