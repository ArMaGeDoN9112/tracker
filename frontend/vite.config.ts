import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

const sha = process.env.DIARY_FRONT_BUILD_SHA ?? ''
const buildSha = sha.length === 40 && /^[0-9a-f]{40}$/.test(sha) ? sha : ''

export default defineConfig(({ command }) => ({
  define: {
    // This literal travels with the UI bundle, not server runtime configuration.
    'import.meta.env.DIARY_FRONT_BUILD_SHA': JSON.stringify(command === 'build' ? buildSha : ''),
  },
  plugins: [react(), basicSsl()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: false } },
  },
}))
