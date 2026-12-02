import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  server: { port: 5173, proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false } } },
  plugins: [
    react(),
    VitePWA({
      // Ask before updating, so a reload never throws away a half-written recipe.
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'icon-180.png'],
      manifest: {
        name: 'MyRecipes', short_name: 'MyRecipes', start_url: '/', display: 'standalone',
        // The install and splash screens can't read CSS variables. Keep these in step with theme.css.
        background_color: '#ffffff', theme_color: '#e58325',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Start saving data for offline use on the first visit, instead of after a reload.
        clientsClaim: true,
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [{
          // Saved data can be read offline. The app deletes this cache when someone signs out.
          urlPattern: ({ url, sameOrigin }) =>
            sameOrigin && /^\/api\/(me|recipes|foods|shopping|household|plan)$/.test(url.pathname),
          handler: 'NetworkFirst',
          options: {
            cacheName: 'user-data',
            expiration: { maxEntries: 40 },
            cacheableResponse: { statuses: [200] },
          },
        }, {
          // Each photo has its own address, so a saved copy never goes out of date. Also deleted on sign-out.
          urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/api\/recipes\/[^/]+\/image$/.test(url.pathname),
          handler: 'CacheFirst',
          options: {
            cacheName: 'user-images',
            expiration: { maxEntries: 300, purgeOnQuotaError: true },
            cacheableResponse: { statuses: [200] },
          },
        }],
      },
    }),
  ],
})
