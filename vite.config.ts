import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import fs from 'node:fs'
import path from 'node:path'

/** The text-reading engine and its language data. The Android app keeps only English inside and fetches others once from the website. */
const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  ...Object.fromEntries(['eng', 'hin', 'kan', 'tam', 'tel', 'mal', 'mar', 'ben', 'guj', 'pan', 'ori', 'urd', 'san']
    .map(l => [`lang/${l}.traineddata.gz`, `node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`]))
}
function ocrFiles() {
  return {
    name: 'papertrail-ocr-files',
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        const m = /\/ocr\/(.+?)(\?|$)/.exec(req.url || '')
        const src = m && OCR_FILES[m[1]]
        if (!src) return next()
        res.setHeader('Content-Type', src.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        fs.createReadStream(src).pipe(res)
      })
    },
    writeBundle(o: any) {
      for (const [to, from] of Object.entries(OCR_FILES)) {
        const dest = path.join(o.dir, 'ocr', to)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.copyFileSync(from, dest)
      }
    }
  }
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    ocrFiles(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'papertrail',
        short_name: 'papertrail',
        description: 'Private PDF tools that run on your device.',
        theme_color: '#f6f3ee',
        background_color: '#f6f3ee',
        display: 'standalone',
        start_url: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ],
        file_handlers: [{ action: './', accept: { 'application/pdf': ['.pdf'] } }]
      } as any,
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,wasm,woff2}'],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        navigateFallback: 'index.html',
        globIgnores: ['ocr/**'],
        runtimeCaching: [{ urlPattern: /\/ocr\//, handler: 'CacheFirst', options: { cacheName: 'papertrail-ocr', expiration: { maxEntries: 40 } } }]
      }
    })
  ],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '0.1.0') },
  optimizeDeps: { exclude: ['mupdf'] },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 12000 }
})
