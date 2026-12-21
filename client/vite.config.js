import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  server: {
    port: parseInt(process.env.VITE_PORT, 10) || 5175,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:5005',
        changeOrigin: true,
      },
      '/uploads': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:5005',
        changeOrigin: true,
      },
    },
  },
  plugins: [
    tailwindcss(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      workbox: {
        importScripts: ['/sw-push.js'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: null,
        maximumFileSizeToCacheInBytes: 5000000,
        // Never precache versioned HTML/JS/CSS bundles so active tabs or reloads never hit deleted hashes
        globPatterns: [
          'favicon.{ico,svg}',
          'favicon-{16x16,32x32}.png',
          'apple-touch-icon.png',
          'icon-{192,512}.png',
          'logo-mark.png',
          'icons.svg',
          'manifest.webmanifest',
        ],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'google-fonts-cache', expiration: { maxEntries: 10, maxAgeSeconds: 31536000 } }
          }
        ]
      },
      // Use client/public/manifest.webmanifest as the single source of truth so VitePWA
      // does not overwrite it or inject a duplicate <link rel="manifest"> tag.
      manifest: false,
    })
  ],
})
