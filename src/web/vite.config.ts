import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Vite config for the Campus Event SPA (design §1, §10).
// Dev: Vite serves the SPA on :5173 and proxies /api to the Express API on :3001.
// Prod: `vite build` emits src/web/dist, which the API serves on the same origin.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../../src/shared', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Production CSP is default-src 'self'; no inline scripts/styles are emitted by this build.
    sourcemap: false,
    target: 'es2022',
  },
});
