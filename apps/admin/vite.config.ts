import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vuetify from 'vite-plugin-vuetify'
import legacy from '@vitejs/plugin-legacy'

const html = (name: string) => fileURLToPath(new URL('./' + name + '.html', import.meta.url))

export default defineConfig({
  base: '/',
  plugins: [
    vue(),
    vuetify({ autoImport: true }),
    // 老内核（IE11 / 老 WebView / 旧版 QQ、微信内置浏览器）也能打开后台登录
    legacy({
      targets: ['defaults', 'ie >= 11'],
      modernTargets: ['chrome >= 64', 'edge >= 79', 'firefox >= 60', 'safari >= 12', 'ios_saf >= 12'],
      modernPolyfills: true,
      renderLegacyChunks: true,
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    rollupOptions: {
      input: {
        overview: html('index'),
        classes: html('classes'),
        class: html('class'),
        notices: html('notices'),
        users: html('users'),
        devices: html('devices'),
        schedule: html('schedule'),
        audit: html('audit'),
        feedback: html('feedback'),
        votes: html('votes'),
        releasenotes: html('releasenotes'),
        wallpapersources: html('wallpaper-sources'),
        login: html('login'),
        bind: html('bind'),
      },
    },
  },
  server: {
    port: 3032,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3002', changeOrigin: true },
    },
  },
})
