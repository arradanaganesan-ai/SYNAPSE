import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Function form, not the object form. The object form mis-assigns
        // shared modules: it left `react-vendor` empty and, once a three-vendor
        // entry existed, pulled React into it — making the landing page import
        // the whole 3D vendor chunk statically on first paint. Matching on the
        // resolved path keeps each vendor chunk reachable only from the code
        // that actually needs it.
        manualChunks(id: string) {
          const path = id.replace(/\\/g, '/');
          // 3D stack — reachable only via LazyThree's dynamic import.
          if (
            path.includes('node_modules/three/') ||
            path.includes('node_modules/@react-three/') ||
            path.includes('node_modules/react-reconciler/')
          ) {
            return 'three-vendor';
          }
          if (path.includes('node_modules/recharts/')) return 'charts-vendor';
          if (path.includes('node_modules/lucide-react/')) return 'icons-vendor';
          if (
            path.includes('node_modules/react/') ||
            path.includes('node_modules/react-dom/') ||
            path.includes('node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
  },
});
