import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const ROOT = join(import.meta.dirname, '../..');
const certs = join(ROOT, '.local/certs');

export default defineConfig({
  // assetsInlineLimit 0 : polices et images servies comme fichiers (la CSP refuse les URL data: pour les polices).
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0 },
  server: {
    port: 5180,
    strictPort: true,
    host: '127.0.0.1',
    https: {
      key: readFileSync(join(certs, 'server.key')),
      cert: readFileSync(join(certs, 'server.crt')),
    },
    proxy: {
      '/api': {
        target: 'https://127.0.0.1:3180',
        secure: false,
        // D40 : l'API reconnaît l'adresse du téléphone (relais local de confiance).
        xfwd: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: [
        'favicon.svg',
        'apple-touch-icon.png',
        'auth-indigo-1400.webp',
        'auth-indigo-800.webp',
      ],
      manifest: {
        name: 'NOCTIS',
        short_name: 'NOCTIS',
        description: 'Gestion de boîtes de nuit',
        lang: 'fr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#080610',
        theme_color: '#080610',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,jpg,webp,woff2,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/ca$/],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
