import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

/**
 * Plugin nhúng trực tiếp Express backend (server.js) vào Vite dev server:
 * - Chạy 1 lệnh duy nhất `npm run dev` cho cả Frontend + Backend
 * - Mọi request /api/* và /uploads/* đi thẳng qua server.js thật (100% đồng nhất với VPS production)
 * - Tự động nạp lại Embedded Express khi file backend trong server/ hoặc services/ thay đổi
 */
function autoBackendPlugin(): Plugin {
  let embeddedExpressPromise: Promise<any> | null = null

  const getEmbeddedExpressApp = async () => {
    if (!embeddedExpressPromise) {
      process.env.SEAJONG_EMBEDDED = '1'
      const serverUrl = `${pathToFileURL(path.join(__dirname, 'server.js')).href}?t=${Date.now()}`
      embeddedExpressPromise = import(serverUrl)
        .then((mod) => mod.app || mod.default)
        .catch((err) => {
          console.error('❌ [Vite Plugin] Không thể nạp Express backend từ server.js:', err)
          embeddedExpressPromise = null
          return null
        })
    }
    return embeddedExpressPromise
  }

  const cleanup = () => {
    embeddedExpressPromise = null
  }

  return {
    name: 'auto-start-backend',
    configureServer(server) {
      getEmbeddedExpressApp()

      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        if (url.startsWith('/api') || url.startsWith('/uploads')) {
          try {
            const expressApp = await getEmbeddedExpressApp()
            if (expressApp) {
              expressApp(req, res, next)
              return
            }
          } catch (err: any) {
            console.error('Lỗi Embedded Express middleware:', err)
          }
        }
        next()
      })

      server.httpServer?.on('close', cleanup)
      process.on('exit', cleanup)
      process.on('SIGINT', cleanup)
      process.on('SIGTERM', cleanup)

      const watchPaths = [
        path.join(__dirname, 'server.js'),
        path.join(__dirname, 'server'),
        path.join(__dirname, 'services'),
      ]
      watchPaths.forEach((p) => server.watcher.add(p))

      server.watcher.on('change', (file) => {
        if (
          file.endsWith('server.js') ||
          file.includes(`${path.sep}server${path.sep}`) ||
          file.includes(`${path.sep}services${path.sep}`)
        ) {
          console.log('\x1b[33m%s\x1b[0m', `⚡ [Vite Plugin] ${path.basename(file)} thay đổi -> Nạp lại Embedded Backend...`)
          embeddedExpressPromise = null
          getEmbeddedExpressApp()
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [tailwindcss(), react(), autoBackendPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      'next-auth/react': path.resolve(__dirname, './src/lib/next-auth-shim.ts'),
    },
    dedupe: ['react', 'react-dom', 'react-router-dom'],
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-router-dom'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('react-bootstrap-icons') || id.includes('lucide-react')) return 'vendor-icons'
          if (id.includes('apexcharts') || id.includes('react-apexcharts')) return 'vendor-charts'
          if (id.includes('/xlsx/')) return 'vendor-xlsx'
          if (id.includes('framer-motion') || id.includes('motion-dom')) return 'vendor-motion'
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('react-router')) return 'vendor-react'
        },
      },
    },
  },
  server: {
    port: 5175,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3005',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:3005',
        changeOrigin: true,
      },
    },
  },
})
