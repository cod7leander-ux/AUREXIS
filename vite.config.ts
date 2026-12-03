import { defineConfig } from 'vite';

/**
 * Vite build config. The game is a single-page app; the simulation core is
 * framework-free TypeScript and can also be executed head-less (tests, tools).
 */
const previewHost = process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS?.split(',')[0];

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    // In Cloud preview the page is served through a proxy hostname. Vite must
    // accept it without ever using a blanket allow-list.
    ...(previewHost ? { allowedHosts: [previewHost] } : {}),
  },
  build: {
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
});
