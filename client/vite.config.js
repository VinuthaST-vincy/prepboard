import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// The browser only ever calls relative /api/... paths. In development Vite forwards them to the API
// below; in production the host (Vercel) forwards them to the API server (Step 14). Either way the
// app and the API look like ONE site to the browser, so the login cookies are first-party cookies.
const API_TARGET = process.env.VITE_DEV_API_TARGET ?? 'http://localhost:5000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    css: false,
    // Fewer test processes at once: on a machine with little free memory, starting one per CPU core
    // made some of them run out of memory before running a single test. Two is plenty for this suite.
    maxWorkers: 2,
  },
});
