/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { getViteCacheDir, getViteServerConfig } from './src/config/viteServerConfig';

export default defineConfig(({ command }) => {
  const server = getViteServerConfig(command, process.env, process.argv);
  const cacheDir = getViteCacheDir(server);
  return {
    plugins: [react()],
    ...(cacheDir ? { cacheDir } : {}),
    resolve: {
      // Prevent linked packages or future dependency graph changes from loading a second React renderer/runtime pair.
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    // Keep generated Storybook output in this package from being scanned as a second app entry.
    optimizeDeps: { entries: ['index.html'] },
    build: {
      // CI budgets gzip across all output files; Terser reduces the full route set without dropping functionality.
      minify: 'terser',
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalizedId = id.replaceAll('\\', '/');
            if (/\/node_modules\/(react|react-dom|scheduler|zod)(\/|$)/.test(normalizedId)) return 'core-vendor';
            if (/\/node_modules\/(react-router-dom|react-router|@tanstack\/react-query|@tanstack\/query-core)(\/|$)/.test(normalizedId)) {
              return 'router-query-vendor';
            }
            if (/\/node_modules\/framer-motion(\/|$)/.test(normalizedId)) return 'motion-vendor';
            if (/\/node_modules\/(@radix-ui|lucide-react)(\/|$)/.test(normalizedId)) return 'ui-vendor';
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      globals: true,
      testTimeout: 60000,
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
    },
    ...(server ? { server } : {}),
  };
});
