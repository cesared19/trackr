import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/rest': { target: 'http://localhost:8080', ws: true }, '/health': 'http://localhost:8080', '/auth/callback': 'http://localhost:8080' } },
});
