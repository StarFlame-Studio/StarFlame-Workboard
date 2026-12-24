import { fileURLToPath, URL } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vuetify from 'vite-plugin-vuetify'
import { VitePWA } from 'vite-plugin-pwa'
import legacy from '@vitejs/plugin-legacy'

const root = fileURLToPath(new URL('.', import.meta.url))
// DESKTOP_BUILD=1：产物给 Electron 桌面端（app:// 自定义协议加载，无需 Service Worker）
const forDesktop = process.env.DESKTOP_BUILD === '1'

export default defineConfig({
  base: './',
  plugins: [
    vue(),
    vuetify({ autoImport: true }),
    // 老内核兼容：额外产出 ES5 + core-js 的 legacy 包，旧浏览器/旧 WebView 走 nomodule 分支
    ...(forDesktop
      ? []
      : [
          legacy({
            // legacy 包：低到 IE11 / 老 WebView 也能解析（ES5 + core-js）
            targets: ['defaults', 'ie >= 11'],
            // 现代包：Chrome 64 / Safari 12 一档起，避免旧内核拿到 es2020 语法
            modernTargets: ['chrome >= 64', 'edge >= 79', 'firefox >= 60', 'safari >= 12', 'ios_saf >= 12'],
            modernPolyfills: true,
            renderLegacyChunks: true,
          }),
        ]),
    ...(forDesktop
      ? []
      : [
          VitePWA({
            registerType: 'autoUpdate',
            includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'pwa-192.png', 'pwa-512.png', 'pwa-maskable-512.png'],
            manifest: {
              name: '星焰作业板',
              short_name: '星焰作业板',
              description: '把今天交给大屏',
              lang: 'zh-CN',
              theme_color: '#16130F',
              // 启动屏底色跟看板一致：安卓 PWA 启动时会先铺这个颜色，
              // 用浅色的话每次冷启动都是「白一下再进深色看板」
              background_color: '#16130F',
              display: 'fullscreen',
              start_url: './',
              // 部分平台（Chrome 商店列表、桌面安装器信息）会读取开发者/发布者信息
              ...({ developer: { name: '焰火工作室' }, publisher: '焰火工作室' } as Record<string, unknown>),
              icons: [
                { src: 'pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
              ],
            },
            workbox: {
              // 字体等资源带 ?v=xxx 版本查询串，必须忽略查询参数才能命中预缓存
              globPatterns: ['**/*.{js,css,html,svg,woff2,png,ico,webmanifest}'],
              ignoreURLParametersMatching: [/.*/],
              navigateFallback: 'index.html',
              // /download/ 是独立的静态下载页，不能被 SPA 的 navigateFallback 抢走（否则老用户带 SW 打开会白屏）；
              // 同时保留旧地址 /desktop/，让尚未切到新链接的浏览器也能打开下载页。
              navigateFallbackDenylist: [/^\/download\//, /^\/download$/, /^\/desktop\//, /^\/desktop$/],
              cleanupOutdatedCaches: true,
              // 老内核兼容包不进预缓存：能在低版本内核上跑的服务 Worker 本来就极少，预缓存它会多下载 ~1.4MB
              globIgnores: ['**/*-legacy-*.js', '**/polyfills-legacy-*.js'],
              // 新版本立即接管，避免旧 Service Worker 继续提供老页面（旧构建里仍显示 1.2.0）
              skipWaiting: true,
              clientsClaim: true,
            },
          }),
        ]),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    // 桌面端构建输出到 apps/desktop/renderer，随安装包内置（断网也能开）
    outDir: forDesktop ? resolve(root, '../desktop/renderer') : 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        home: resolve(root, 'home.html'),
        welcome: resolve(root, 'welcome.html'),
        bind: resolve(root, 'bind.html'),
        settings: resolve(root, 'settings.html'),
        list: resolve(root, 'list.html'),
        exams: resolve(root, 'exams.html'),
        templates: resolve(root, 'templates.html'),
      },
    },
  },
  server: {
    port: 3031,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3002', changeOrigin: true },
      '/socket.io': { target: 'http://127.0.0.1:3002', ws: true },
    },
  },
})
