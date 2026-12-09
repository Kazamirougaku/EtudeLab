/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const env = (
  globalThis as { process?: { env?: Record<string, string | undefined> } }
).process?.env;
const repoName = env?.GITHUB_REPOSITORY?.split('/')[1];
const isUserSite = repoName?.toLowerCase().endsWith('.github.io');
const base = env?.GITHUB_ACTIONS && repoName && !isUserSite ? `/${repoName}/` : './';

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/favicon.svg'],
      manifest: {
        name: '音樂與樂器全能練習工作站 | Music Practice Workstation',
        short_name: '練習工作站',
        description: '跨平台離線優先音樂練習工作站：慢速變調播放器、多音律調音器與長音器、積木式節拍器、動態純律 MIDI 播放器。',
        theme_color: '#09090b',
        background_color: '#09090b',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: './',
        scope: './',
        icons: [
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,wasm,mp3,wav,ogg,flac}'],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'zustand', 'lucide-react'],
          'vendor-stretch': ['signalsmith-stretch'],
          'vendor-midi': ['@tonejs/midi'],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
