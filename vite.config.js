import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Production-only Content-Security-Policy. The built app is loaded from disk
 * and talks to Electron over IPC, so it needs no network at all. (Development
 * keeps the Vite dev server unrestricted for HMR.)
 */
function cspForBuild() {
  return {
    name: 'csp-for-build',
    apply: 'build',
    transformIndexHtml() {
      return [{
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'",
        },
        injectTo: 'head',
      }];
    },
  };
}

// Renderer config. Electron loads the built output from dist/ in production and
// this dev server (via ELECTRON_START_URL) during development.
export default defineConfig({
  plugins: [react(), cspForBuild()],
  base: './',
  server: {
    host: true,
    // Allow being served through any host (e.g. when the dev server is proxied).
    allowedHosts: true,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    target: 'chrome130',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
});
