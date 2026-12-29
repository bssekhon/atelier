import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Builds into the server's wwwroot. In development (npm run dev) API and WebSocket calls go to the server on :5090.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../src/Atelier.Server/wwwroot', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5090',
      '/ws': { target: 'ws://localhost:5090', ws: true },
    },
  },
  test: { globals: true, environment: 'node' },
} as never);
