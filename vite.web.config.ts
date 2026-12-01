import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { privateOverlay } from './scripts/privateOverlay';
import { rendererCspPlugin } from './scripts/rendererCsp';

// Runs the renderer in a plain browser against the Convex URL in .env.local.
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  envDir: resolve(__dirname),
  plugins: [privateOverlay(__dirname), rendererCspPlugin(), react()],
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true,
  },
  server: { port: 3000, host: '0.0.0.0', hmr: false },
});
