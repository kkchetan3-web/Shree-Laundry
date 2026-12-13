import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Shree Laundry PWA config.
// The app is 100% client-side: data lives in IndexedDB on the device,
// so it works offline and costs nothing to host (deploys as a static site).
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'cashmemo.pdf'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webp,webmanifest,pdf,mjs}'],
        maximumFileSizeToCacheInBytes: 2 * 1024 * 1024
      },
      manifest: {
        name: 'Shree Laundry',
        short_name: 'Shree Laundry',
        description: 'Laundry billing & invoicing for Shree Laundry',
        theme_color: '#0f766e',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable'
          }
        ]
      }
    })
  ],
  server: {
    host: true,
    port: 5173,
    // Limit the exposed sandbox preview host to E2B's domain instead of
    // accepting arbitrary Host headers (Vite's host-check protection matters).
    allowedHosts: ['.e2b.app']
  },
  preview: {
    host: true,
    port: 4173,
    allowedHosts: ['.e2b.app']
  }
});
