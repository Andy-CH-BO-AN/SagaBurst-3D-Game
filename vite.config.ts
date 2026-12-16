import { createRequire } from 'node:module'
import { defineConfig, type Plugin } from 'vite'

const { coopHubDevPlugin } = createRequire(import.meta.url)('./electron/coop-hub-dev.cjs') as { coopHubDevPlugin: () => Plugin }

export default defineConfig(({ command, mode, isPreview }) => ({
  // The desktop build is served at sagaburst://game/, never through file://.
  base: (command === 'serve' && !isPreview) || mode === 'desktop' || mode === 'test'
    ? '/' : '/SagaBurst-3D-Game/',
  build: { outDir: mode === 'desktop' ? 'dist-desktop' : 'dist' },
  // TownBattleWorker is a module worker that lazy-loads TownScene; IIFE (Vite's default) cannot code-split.
  worker: { format: 'es' },
  // `host: true` lets LAN co-op teammates open the host's dev page; the plugin opens the hub from the lobby.
  // No auto-open: agents and test runs start this server too. `npm run dev:open` opens the default browser.
  // COOP/COEP headers enable SharedArrayBuffer for zero-copy multi-worker battle simulation.
  server: {
    port: 5173,
    open: false,
    host: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  plugins: [coopHubDevPlugin()],
}))
