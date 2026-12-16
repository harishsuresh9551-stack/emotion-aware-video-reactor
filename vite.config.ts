import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const headersFile = readFileSync(new URL('./public/_headers', import.meta.url), 'utf8')
const previewHeaders = Object.fromEntries(
  headersFile.split(/\r?\n/).filter((line) => line.startsWith('  ') && !line.includes('Cache-Control')).map((line) => {
    const separator = line.indexOf(':')
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()]
  }),
)

export default defineConfig({
  base: '/emotion-aware-video-reactor/',
  plugins: [react(), tailwindcss()],
  // The bootstrap imports this ES bundle into a classic worker for MediaPipe.
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web/wasm'] },
  preview: { headers: previewHeaders },
})
