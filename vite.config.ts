import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Normal build (dist/): hashed assets for GitHub Pages / Netlify, base './' for sub-paths.
// Standalone build (`vite build --mode standalone` → dist-standalone/): ONE html file with JS, CSS
// and the WASM kernel inlined, so it can be opened directly from disk (file://) by double-click.
export default defineConfig(({ mode }) => {
  const standalone = mode === 'standalone';
  return {
    base: './',
    optimizeDeps: { exclude: ['manifold-3d'] },
    plugins: standalone
      ? [
          viteSingleFile({ removeViteModuleLoader: true }),
          {
            name: 'standalone-csp',
            transformIndexHtml: (html: string) => html.replace("script-src 'self' 'wasm-unsafe-eval'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'"),
          },
        ]
      : [],
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 3000,
      outDir: standalone ? 'dist-standalone' : 'dist',
      assetsInlineLimit: standalone ? 100_000_000 : 4096,
    },
    test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 30000 },
  };
});
