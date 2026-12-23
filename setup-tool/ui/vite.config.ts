import { join } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 0 },
  // The examples of proxies and brokers come from ../../examples, so there is one copy of each.
  server: { fs: { allow: [join(import.meta.dirname, '../..')] } },
})
