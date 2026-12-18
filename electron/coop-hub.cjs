// LAN co-op relay: one host and one guest exchange frames through this hub.
// The host game stays authoritative; the hub never inspects game payloads.
const os = require('node:os')
const { WebSocketServer } = require('ws')

const DEFAULT_COOP_PORT = 47820

function lanAddresses() {
  const out = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address)
    }
  }
  return out
}

function startHub(port = DEFAULT_COOP_PORT, log = () => {}) {
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({ port, host: '0.0.0.0', maxPayload: 16 * 1024 * 1024 })
    const peers = { host: null, guest: null }
    const other = role => (role === 'host' ? peers.guest : peers.host)
    const notify = (entry, event) => {
      const socket = entry?.socket
      if (socket && socket.readyState === socket.OPEN) socket.send(JSON.stringify({ t: 'hub', ...event }))
    }
    const heartbeat = setInterval(() => {
      for (const client of server.clients) {
        if (client.readyState !== client.OPEN) continue
        if (client._coopAlive === false) { client.terminate(); continue }
        client._coopAlive = false
        try { client.ping() } catch { /* ignore */ }
      }
    }, 15_000)
    heartbeat.unref?.()
    server.on('close', () => clearInterval(heartbeat))

    server.on('connection', (socket, request) => {
      const params = new URL(request.url ?? '/', 'ws://hub').searchParams
      const role = params.get('role')
      const clientId = (params.get('client') ?? '').trim().slice(0, 64)
      if (role !== 'host' && role !== 'guest') { socket.close(4000, 'role'); return }
      const existing = peers[role]
      const replacedSameClient = Boolean(existing && clientId && existing.clientId === clientId)
      if (existing) {
        if (!replacedSameClient) { socket.close(4001, 'occupied'); return }
        try { existing.socket.close(4002, 'replaced') } catch { /* ignore */ }
      }
      socket._coopAlive = true
      socket.on('pong', () => { socket._coopAlive = true })
      const entry = { socket, clientId }
      peers[role] = entry
      log(`[coop-hub] ${role} connected`)
      notify(entry, { event: 'welcome', role, peer: Boolean(other(role)) })
      if (!replacedSameClient) notify(other(role), { event: 'peer-joined', role })
      socket.on('message', (data, isBinary) => {
        if (!isBinary && data.toString() === 'ping') {
          if (socket.readyState === socket.OPEN) socket.send('pong')
          return
        }
        const target = other(role)?.socket
        if (target && target.readyState === target.OPEN) target.send(data, { binary: isBinary })
      })
      socket.on('close', () => {
        if (peers[role]?.socket !== socket) return
        peers[role] = null
        log(`[coop-hub] ${role} left`)
        notify(other(role), { event: 'peer-left', role })
      })
    })
    server.once('listening', () => resolve({
      port,
      close: () => new Promise(done => {
        clearInterval(heartbeat)
        for (const client of server.clients) client.terminate()
        server.close(() => done())
      }),
    }))
    server.once('error', error => { clearInterval(heartbeat); reject(error) })
  })
}

module.exports = { DEFAULT_COOP_PORT, lanAddresses, startHub }

if (require.main === module) {
  const port = Number(process.argv[2]) || DEFAULT_COOP_PORT
  startHub(port, message => console.log(message)).then(() => {
    console.log(`[coop-hub] listening on port ${port}`)
    for (const address of lanAddresses()) console.log(`[coop-hub] 隊友在「區網合作」輸入主機 IP：${address}`)
  }).catch(error => { console.error(error); process.exit(1) })
}
