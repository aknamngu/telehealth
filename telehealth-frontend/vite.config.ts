import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const target = env.TELEHEALTH_BACKEND_TARGET || 'http://127.0.0.1:3000'
  const allowedHosts = [
    '.trycloudflare.com', '.ngrok-free.app', '.ngrok-free.dev', '.ngrok.app', '.ngrok.dev', '.ngrok.io',
    ...(env.TELEHEALTH_ALLOWED_HOSTS || '').split(',').map(host => host.trim()).filter(Boolean),
  ]
  const proxy = {
    '/api': { target, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/api(?=\/|$)/, '') },
    '/socket.io': { target, changeOrigin: true, ws: true },
  }
  return {
    plugins: [react()],
    server: { host: '0.0.0.0', port: 5173, strictPort: true, allowedHosts, proxy },
    preview: { host: '0.0.0.0', port: 4173, strictPort: true, allowedHosts, proxy },
  }
})
