import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // PGlite ships its own WASM and data files; Vite must not pre-bundle it.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
})
