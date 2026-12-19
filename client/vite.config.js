import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev-only: when GAME_SERVER is set, proxy API/socket/uploads to the node server
// so the browser talks to a single origin (needed when :3000 is occupied or for
// sandboxed browsers that only allow localhost).
const target = process.env.GAME_SERVER

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: target ? {
    proxy: {
      '/socket.io': { target, ws: true, changeOrigin: true },
      '/api': { target, changeOrigin: true },
      '/uploads': { target, changeOrigin: true },
      '/user-sounds': { target, changeOrigin: true },
    }
  } : undefined,
})
