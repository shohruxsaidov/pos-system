import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  base: '/delivery/', // served by pos-cloud, see pos-cloud/src/server.js
  server: { port: 5175, proxy: { '/api': 'http://localhost:3001' } }
})
