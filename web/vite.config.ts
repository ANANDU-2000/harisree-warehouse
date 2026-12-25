import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { execSync } from 'node:child_process'
import { fileURLToPath, URL } from 'node:url'

const target = process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:8010'
const api = { target, changeOrigin: false } // the server sees the address people use, as behind Caddy

const version = (() => { try { return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return 'dev' } })()

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  // A second dev server (live preview beside tests) needs its own cache folder.
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: { globPatterns: ['**/*.{js,css,html,webp,svg,png,ico,woff2}'] },
      devOptions: { enabled: true, type: 'module' },
      includeAssets: ['logo.webp'],
      manifest: {
        name: 'Harisree Warehouse',
        short_name: 'Harisree',
        description: 'Stock, purchase and delivery management',
        theme_color: '#0E4F46',
        background_color: '#F7F9F6',
        display: 'standalone',
        start_url: '/',
        // A sign-in that ChatGPT or Claude opened must stay in the browser, not jump into the installed app.
        handle_links: 'not-preferred',
        // Share → Harisree in WhatsApp, Gallery, ChatGPT, Gemini or Claude (Android, app installed): opens as filled forms.
        share_target: { action: '/share', method: 'POST', enctype: 'multipart/form-data', params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'files', accept: ['image/*', 'application/pdf'] }] } },
        icons: [{ src: 'logo.webp', sizes: '512x512', type: 'image/webp', purpose: 'any' }],
      },
    }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    proxy: { '/v1': api, '/health': api, '/public': api, '/mcp': api, '/oauth': api, '/.well-known': api },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
})
