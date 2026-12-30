import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { seoPitchPlugin } from './vite.seoPitch.ts';

// Dev/prod symmetry (SPEC §10.4): in production FastAPI serves dist/ same-origin;
// in dev Vite proxies /api (and /healthz) to the backend so the app code always
// talks to relative paths. Override the target for compose dev via env.
const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:8000';

export default defineConfig({
  plugins: [react(), tailwindcss(), seoPitchPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/healthz': { target: apiTarget, changeOrigin: false },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
