import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const server = process.env.SERVER_URL ?? 'http://localhost:8080'

export default defineConfig({
	// COBORD_BASE=/cobord/ builds co-bord to run inside Trackr
	base: process.env.COBORD_BASE ?? '/',
	plugins: [react(), tailwindcss()],
	server: {
		proxy: {
			'/api': server,
			'/collab': { target: server.replace(/^http/, 'ws'), ws: true },
		},
	},
})
