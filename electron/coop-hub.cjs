// LAN co-op relay: one host and up to three guests exchange frames through this hub.
// The host game stays authoritative; the hub reads only each frame's one-byte route prefix.
//
// Frame prefix (first byte of every peer frame):
//   text frames:   '0'..'3' (a seat) or '*' (every guest); hub notices start with 'h'
//   binary frames: 0..3 (a seat) or 0xff (every guest)
// Sent by the host it names the target guest(s); sent by a guest it is ignored (guests reach only the
// host). The hub rewrites it to the sender's seat before forwarding, so receivers know who spoke.
const os = require('node:os')
const dgram = require('node:dgram')
const { WebSocketServer } = require('ws')

const DEFAULT_COOP_PORT = 47820
/** Bumped whenever the frame format changes; a mismatched peer is refused with COOP_CLOSE_VERSION. */
const COOP_HUB_VERSION = 2
const COOP_MAX_GUESTS = 3
const COOP_HOST_SEAT = 0
const COOP_CLOSE_ROLE = 4000
const COOP_CLOSE_FULL = 4001
const COOP_CLOSE_VERSION = 4002

const TEXT_ALL = 0x2a // '*'
const TEXT_SEAT_0 = 0x30 // '0'
const BINARY_ALL = 0xff
/** UDP port where open rooms announce themselves on the LAN, so guests can pick one without typing an IP. */
const COOP_DISCOVERY_PORT = 47821
/** Marks a room announcement (UDP beacon or the `?role=info` reply) as ours. */
const COOP_ROOM_TAG = 'sagaburst-room'

function lanAddresses() {
  const out = []
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address)
    }
  }
  return out
}

/** Where a beacon must go to reach every LAN this machine is on: each interface's directed broadcast, plus the limited one. */
function broadcastAddresses() {
  const out = new Set(['255.255.255.255'])
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal || !entry.netmask) continue
      const ip = entry.address.split('.').map(Number), mask = entry.netmask.split('.').map(Number)
      if (ip.length === 4 && mask.length === 4) out.add(ip.map((part, i) => (part | (~mask[i] & 255)) & 255).join('.'))
    }
  }
  return [...out]
}

/** This machine's name as people know it, without the mDNS suffix. */
function defaultRoomName() {
  return os.hostname().replace(/\.local$/i, '').slice(0, 40) || 'SagaBurst'
}

/** Repeats a room announcement on the LAN until closed. Failures (no network, blocked broadcast) only mean nobody sees the room. */
function startBeacon(payload, intervalMs, port = COOP_DISCOVERY_PORT) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  let ready = false
  socket.on('error', () => {})
  const tick = () => {
    const data = payload()
    if (!ready || !data) return
    const bytes = Buffer.from(JSON.stringify(data))
    for (const address of broadcastAddresses()) socket.send(bytes, port, address, () => {})
  }
  socket.bind(0, () => { try { socket.setBroadcast(true); ready = true; tick() } catch { /* broadcast not allowed here */ } })
  const timer = setInterval(tick, intervalMs)
  timer.unref?.()
  return { close: () => { clearInterval(timer); try { socket.close() } catch { /* already closed */ } } }
}

function asBuffer(data) {
  if (Buffer.isBuffer(data)) return data
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data)
}

/** The guest seat a joining page takes: its previous seat when still free (a page reload), else the lowest free one. */
function pickGuestSeat(taken, preferred) {
  if (Number.isInteger(preferred) && preferred >= 1 && preferred <= COOP_MAX_GUESTS && !taken.has(preferred)) return preferred
  for (let seat = 1; seat <= COOP_MAX_GUESTS; seat++) if (!taken.has(seat)) return seat
  return null
}

/**
 * `room` names the room in announcements ({ name, detail, faction }, read on every announcement so the host can
 * update it). `beaconMs` > 0 announces an open room on the LAN that often; pages can also ask with `?role=info`.
 */
function startHub(port = DEFAULT_COOP_PORT, log = () => {}, { heartbeatMs = 10000, beaconMs = 0, room = () => ({}), beaconPort = COOP_DISCOVERY_PORT } = {}) {
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({ port, host: '0.0.0.0', maxPayload: 16 * 1024 * 1024 })
    let host = null
    let hostKey = null
    const guests = new Map()
    /** A guest page's reconnect key -> the seat it last held, so a reloading page keeps its seat. */
    const seatByKey = new Map()
    const open = socket => socket && socket.readyState === socket.OPEN
    const notify = (socket, event) => { if (open(socket)) socket.send(`h${JSON.stringify({ t: 'hub', ...event })}`) }
    const guestSeats = () => [...guests.keys()].sort((a, b) => a - b)
    const heartbeat = heartbeatMs > 0 ? setInterval(() => {
      for (const client of server.clients) {
        if (client.isAlive === false) { client.terminate(); continue }
        client.isAlive = false
        if (open(client)) client.ping()
      }
    }, heartbeatMs) : null
    heartbeat?.unref?.()
    const roomInfo = () => {
      const info = room() ?? {}
      const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
      return {
        t: COOP_ROOM_TAG, v: COOP_HUB_VERSION, port: server.address().port,
        name: text(info.name, 40) || defaultRoomName(), detail: text(info.detail, 60),
        faction: info.faction === 'roman' || info.faction === 'viking' ? info.faction : null,
        players: (host ? 1 : 0) + guests.size, max: COOP_MAX_GUESTS + 1,
      }
    }
    // Only a room with its host in it is worth joining.
    const beacon = beaconMs > 0 ? startBeacon(() => (host ? roomInfo() : null), beaconMs, beaconPort) : null

    server.on('connection', (socket, request) => {
      socket.isAlive = true
      socket.on('pong', () => { socket.isAlive = true })
      const params = new URL(request.url ?? '/', 'ws://hub').searchParams
      const role = params.get('role')
      // A lobby asking what this room is (the browser cannot hear UDP beacons): answer and hang up.
      if (role === 'info') { socket.send(JSON.stringify(roomInfo()), () => socket.close(1000, 'info')); return }
      if (role !== 'host' && role !== 'guest') { socket.close(COOP_CLOSE_ROLE, 'role'); return }
      if (Number(params.get('v')) !== COOP_HUB_VERSION) { socket.close(COOP_CLOSE_VERSION, 'version'); return }
      let seat
      const key = (params.get('key') ?? '').slice(0, 64)
      if (role === 'host') {
        if (host) {
          if (key && key === hostKey) {
            const stale = host
            host = null
            hostKey = null
            stale.terminate()
          } else {
            socket.close(COOP_CLOSE_FULL, 'occupied'); return
          }
        }
        seat = COOP_HOST_SEAT
        host = socket
        hostKey = key || null
      } else {
        seat = pickGuestSeat(new Set(guests.keys()), key ? seatByKey.get(key) : undefined)
        if (seat === null) { socket.close(COOP_CLOSE_FULL, 'full'); return }
        if (key) seatByKey.set(key, seat)
        guests.set(seat, socket)
      }
      log(`[coop-hub] ${role} ${seat} connected`)
      if (role === 'host') {
        notify(socket, { event: 'welcome', role, seat, peers: guestSeats() })
        for (const guest of guests.values()) notify(guest, { event: 'peer-joined', seat })
      } else {
        notify(socket, { event: 'welcome', role, seat, peers: host ? [COOP_HOST_SEAT] : [] })
        notify(host, { event: 'peer-joined', seat })
      }
      socket.on('message', (data, isBinary) => {
        const frame = asBuffer(data)
        if (frame.length < 1) return
        if (role === 'guest') {
          if (!open(host)) return
          const out = Buffer.from(frame)
          out[0] = isBinary ? seat : TEXT_SEAT_0 + seat
          host.send(out, { binary: isBinary })
          return
        }
        const route = frame[0]
        const all = isBinary ? route === BINARY_ALL : route === TEXT_ALL
        const target = isBinary ? route : route - TEXT_SEAT_0
        const out = Buffer.from(frame)
        out[0] = isBinary ? COOP_HOST_SEAT : TEXT_SEAT_0
        for (const [guestSeat, guest] of guests) {
          if ((all || guestSeat === target) && open(guest)) guest.send(out, { binary: isBinary })
        }
      })
      socket.on('close', () => {
        if (role === 'host') {
          if (host !== socket) return
          host = null
          hostKey = null
          for (const guest of guests.values()) notify(guest, { event: 'peer-left', seat })
        } else {
          if (guests.get(seat) !== socket) return
          guests.delete(seat)
          notify(host, { event: 'peer-left', seat })
        }
        log(`[coop-hub] ${role} ${seat} left`)
      })
    })
    server.once('listening', () => resolve({
      port: server.address().port,
      close: () => new Promise(done => {
        if (heartbeat) clearInterval(heartbeat)
        beacon?.close()
        for (const client of server.clients) client.terminate()
        server.close(() => done())
      }),
    }))
    server.once('error', reject)
  })
}

module.exports = {
  COOP_CLOSE_FULL, COOP_CLOSE_VERSION, COOP_DISCOVERY_PORT, COOP_HUB_VERSION, COOP_MAX_GUESTS, COOP_ROOM_TAG, DEFAULT_COOP_PORT,
  lanAddresses, pickGuestSeat, startHub,
}

if (require.main === module) {
  const port = Number(process.argv[2]) || DEFAULT_COOP_PORT
  startHub(port, message => console.log(message), { beaconMs: 1000 }).then(() => {
    console.log(`[coop-hub] listening on port ${port}（最多 ${COOP_MAX_GUESTS + 1} 人）`)
    console.log('[coop-hub] 主機進房後，隊友在「區網合作」的房間列表就會看到這個房間')
    for (const address of lanAddresses()) console.log(`[coop-hub] 列表沒出現時，隊友可手動輸入主機 IP：${address}`)
  }).catch(error => { console.error(error); process.exit(1) })
}
