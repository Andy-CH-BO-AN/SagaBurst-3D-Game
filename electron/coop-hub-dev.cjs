// Vite dev-server plugin: the browser lobby's 「建立房間」 asks the dev server to open the LAN co-op hub,
// so hosting from `npm run dev` needs no second terminal (`npm run coop:hub` still works on its own).
const { DEFAULT_COOP_PORT, lanAddresses, startHub } = require('./coop-hub.cjs')

const COOP_HUB_ENDPOINT = '/__sagaburst/coop-hub'

function readJson(request, limit = 4096) {
  return new Promise(resolve => {
    let body = ''
    request.on('data', chunk => { body += chunk; if (body.length > limit) request.destroy() })
    request.on('end', () => { try { resolve(JSON.parse(body || '{}')) } catch { resolve({}) } })
    request.on('error', () => resolve({}))
  })
}

function coopHubDevPlugin({ port = DEFAULT_COOP_PORT, start = startHub } = {}) {
  let room = {}
  let hub = null
  let starting = null
  const open = () => {
    starting ??= start(port, message => console.log(message), { beaconMs: 1000, room: () => room })
      .then(started => { hub = started; return { ok: true } })
      // Another hub (npm run coop:hub, or a second dev server) already owns the port: join that one.
      .catch(error => (error?.code === 'EADDRINUSE' ? { ok: true, external: true } : { ok: false, error: String(error?.message ?? error) }))
      .then(result => { if (!hub) starting = null; return result })
    return starting
  }
  return {
    name: 'sagaburst-coop-hub',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(COOP_HUB_ENDPOINT, async (request, response) => {
        if (request.method !== 'POST') { response.statusCode = 405; response.end(); return }
        const info = await readJson(request)
        if (info && typeof info === 'object') room = { name: info.name, detail: info.detail, faction: info.faction }
        const result = await open()
        const devPort = server.config.server.port ?? 5173
        response.setHeader('Content-Type', 'application/json')
        response.statusCode = result.ok ? 200 : 500
        response.end(JSON.stringify({ ...result, port, addresses: lanAddresses(), pagePort: devPort }))
      })
      server.httpServer?.once('close', () => { void hub?.close() })
    },
  }
}

module.exports = { COOP_HUB_ENDPOINT, coopHubDevPlugin }
