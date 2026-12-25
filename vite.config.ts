import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import { spawn, type ChildProcess } from 'child_process'
import net from 'net'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket()
    socket.setTimeout(300)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('timeout', () => {
      socket.destroy()
      resolve(false)
    })
    socket.once('error', () => {
      socket.destroy()
      resolve(false)
    })
    socket.connect(port, '127.0.0.1')
  })
}

/**
 * Plugin tự động khởi chạy Express backend (server.js) trong tiến trình Node độc lập (port 3005):
 * - Chạy 1 lệnh duy nhất `npm run dev` cho cả Frontend (5175) + Backend (3005)
 * - Tách riêng process giúp tránh tuyệt đối xung đột native addon (sqlite3/Prisma vs @tailwindcss/vite/esbuild) gây `zsh: bus error` trên macOS arm64 Node 24
 * - Tự động restart backend khi file trong server.js, server/ hoặc services/ thay đổi
 */
function autoBackendPlugin(): Plugin {
  let backendChild: ChildProcess | null = null
  let restartTimer: NodeJS.Timeout | null = null
  let isShuttingDown = false
  let crashRetryCount = 0

  const refreshPrismaDylibInodeOnMac = () => {
    if (process.platform !== 'darwin') return
    try {
      const dylibPath = path.join(__dirname, 'node_modules', '.prisma', 'client', 'libquery_engine-darwin-arm64.dylib.node')
      if (fs.existsSync(dylibPath)) {
        const tmpPath = `${dylibPath}.inode_refresh_${Date.now()}`
        fs.copyFileSync(dylibPath, tmpPath)
        fs.renameSync(tmpPath, dylibPath)
      }
    } catch {}
  }

  const startBackend = async () => {
    if (isShuttingDown) return
    if (backendChild && !backendChild.killed) return

    const alreadyRunning = await isPortOpen(3005)
    if (alreadyRunning) {
      crashRetryCount = 0
      console.log('\x1b[32m%s\x1b[0m', '✓ [Vite Plugin] Backend Express đã sẵn sàng tại http://localhost:3005')
      return
    }

    backendChild = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      cwd: __dirname,
      stdio: 'inherit',
      env: { ...process.env, PORT: '3005' },
    })

    backendChild.on('exit', (code, signal) => {
      backendChild = null
      if (!isShuttingDown && signal !== 'SIGTERM' && signal !== 'SIGINT') {
        console.warn(`\x1b[33m⚠ [Vite Plugin] Backend dừng (code=${code}, signal=${signal})\x1b[0m`)
        if (signal === 'SIGBUS' || code === 138) {
          refreshPrismaDylibInodeOnMac()
        }
        if (crashRetryCount < 5) {
          crashRetryCount += 1
          const delay = Math.min(3000, crashRetryCount * 600)
          console.log('\x1b[36m%s\x1b[0m', `↻ [Vite Plugin] Tự khởi động lại Backend Express sau ${delay}ms (lần ${crashRetryCount}/5)...`)
          setTimeout(() => startBackend(), delay)
        }
      }
    })
  }

  const stopBackend = () => {
    if (backendChild && !backendChild.killed) {
      try {
        backendChild.kill('SIGTERM')
      } catch {}
      backendChild = null
    }
  }

  const restartBackend = (changedFile: string) => {
    if (restartTimer) clearTimeout(restartTimer)
    restartTimer = setTimeout(() => {
      console.log('\x1b[33m%s\x1b[0m', `⚡ [Vite Plugin] ${path.basename(changedFile)} thay đổi -> Khởi động lại Backend Express...`)
      if (backendChild && !backendChild.killed) {
        const oldChild = backendChild
        backendChild = null
        oldChild.once('exit', () => {
          setTimeout(() => startBackend(), 150)
        })
        try {
          oldChild.kill('SIGTERM')
        } catch {
          startBackend()
        }
      } else {
        startBackend()
      }
    }, 250)
  }

  const cleanup = () => {
    isShuttingDown = true
    if (restartTimer) clearTimeout(restartTimer)
    stopBackend()
  }

  return {
    name: 'auto-start-backend',
    configureServer(server) {
      startBackend()

      server.httpServer?.on('close', cleanup)
      process.on('exit', cleanup)
      process.on('SIGINT', () => {
        cleanup()
        process.exit(0)
      })
      process.on('SIGTERM', () => {
        cleanup()
        process.exit(0)
      })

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
          restartBackend(file)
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
        target: 'http://127.0.0.1:3005',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (_err, _req, res) => {
            if (res && !res.headersSent && typeof (res as any).writeHead === 'function') {
              (res as any).writeHead(503, { 'Content-Type': 'application/json' });
              (res as any).end(JSON.stringify({ error: 'Backend đang khởi động lại, vui lòng thử lại sau 1 giây.' }));
            }
          });
        },
      },
      '/uploads': {
        target: 'http://127.0.0.1:3005',
        changeOrigin: true,
      },
    },
  },
})
