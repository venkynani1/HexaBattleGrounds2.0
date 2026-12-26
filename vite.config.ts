import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = process.env.API_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
    target: ['es2022', 'safari16', 'chrome107'],
    rollupOptions: { input: { player: 'index.html', host: 'host.html' } },
  },
  worker: { format: 'es' },
  server: {
    port: 5173,
    proxy: { '/api': { target: server }, '/socket.io': { target: server, ws: true, changeOrigin: false } },
  },
});
