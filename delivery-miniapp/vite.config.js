import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  base: '/delivery/', // served by the backend, see backend/src/server.js
  server: { port: 5175, proxy: { '/api': 'http://localhost:3000' } }
})
