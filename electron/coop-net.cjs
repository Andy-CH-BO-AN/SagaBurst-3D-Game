// Main-process co-op connection. It outlives renderer reloads (Town <-> mission),
// and lets a secure sagaburst:// page reach plain ws:// LAN peers through IPC.
const { ipcMain } = require('electron')
const WebSocket = require('ws')
const dgram = require('node:dgram')
const { randomUUID } = require('node:crypto')
const {
  COOP_CLOSE_FULL, COOP_CLOSE_VERSION, COOP_DISCOVERY_PORT, COOP_HUB_VERSION, COOP_MAX_GUESTS, COOP_ROOM_TAG, DEFAULT_COOP_PORT,
  lanAddresses, startHub,
} = require('./coop-hub.cjs')

/** Why the hub refused this page, in the words the lobby shows. */
function closeReason(code) {
  if (code === COOP_CLOSE_FULL) return `房間已滿（最多 ${COOP_MAX_GUESTS + 1} 人）`
  if (code === COOP_CLOSE_VERSION) return '主機與這台電腦的遊戲版本不同，請更新到同一版本'
  return null
}

function installCoopNet(getWindow) {
  let hub = null
  let socket = null
  // seat/peers follow the hub's notices, so a renderer reloaded mid-session still knows its seat and room.
  let state = { role: null, status: 'idle', address: null, port: DEFAULT_COOP_PORT, error: null, seat: null, peers: [] }
  // What the hub announces about this machine's room; the lobby fills it in from the host's Career.
  let room = {}
  // This app's guest reconnect key: the hub gives a rejoining page its previous seat.
  const seatKey = randomUUID()

  const emit = (channel, ...args) => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send(channel, ...args)
  }
  const setState = patch => { state = { ...state, ...patch }; emit('coop:state', snapshot()) }
  const snapshot = () => ({ ...state, addresses: lanAddresses() })

  const closeSocket = () => {
    const old = socket
    socket = null
    if (old) { old.removeAllListeners(); old.on('error', () => {}); old.terminate() }
  }
  // The attempt (host/join/leave) that owns the link; an older attempt that wakes up later must stop.
  let epoch = 0
  // Settles a connect() whose socket was replaced or closed, so its IPC handler never hangs.
  let settleConnect = null
  const settlePending = () => { const settle = settleConnect; settleConnect = null; settle?.() }
  const teardown = async () => {
    closeSocket()
    const oldHub = hub
    hub = null
    if (oldHub) await oldHub.close()
    setState({ role: null, status: 'idle', address: null, error: null, seat: null, peers: [] })
    settlePending()
  }
  // The newest in-flight hub start; a superseded owner closes its hub before it settles, so the next host can reuse the port.
  let hubStarting = null
  const startOwnedHub = (mine, hubPort) => {
    const run = (async () => {
      let started
      try { started = await startHub(hubPort, () => {}, { beaconMs: 1000, room: () => room }) }
      catch (error) { if (mine !== epoch) return null; throw error }
      if (mine !== epoch) { await started.close(); return null }
      return started
    })()
    hubStarting = run.catch(() => null)
    return run
  }
  const leave = () => { epoch++; return teardown() }
  const connect = (url, role, address, port) => new Promise(resolve => {
    closeSocket()
    const next = new WebSocket(`${url}/?role=${role}&v=${COOP_HUB_VERSION}&key=${seatKey}`)
    socket = next
    setState({ role, status: 'connecting', address, port, error: null, seat: null, peers: [] })
    settlePending()
    settleConnect = () => resolve(snapshot())
    next.on('open', () => { if (socket === next) { setState({ status: 'connected' }); resolve(snapshot()) } })
    next.on('message', (data, isBinary) => {
      if (socket !== next) return
      if (isBinary) { emit('coop:message', new Uint8Array(data)); return }
      const text = data.toString()
      if (text.startsWith('h')) trackHub(text)
      emit('coop:message', text)
    })
    next.on('error', error => { if (socket === next) setState({ error: String(error?.message ?? error) }) })
    next.on('close', code => {
      if (socket !== next) return
      socket = null
      const reason = closeReason(code)
      setState({ status: 'closed', seat: null, peers: [], ...(reason ? { error: reason } : {}) })
      resolve(snapshot())
    })
  })

  const trackHub = text => {
    let notice
    try { notice = JSON.parse(text.slice(1)) } catch { return }
    const seat = Number(notice?.seat)
    if (!Number.isInteger(seat)) return
    if (notice.event === 'welcome') state = { ...state, seat, peers: Array.isArray(notice.peers) ? notice.peers.filter(Number.isInteger) : [] }
    else if (notice.event === 'peer-joined' && !state.peers.includes(seat)) state = { ...state, peers: [...state.peers, seat] }
    else if (notice.event === 'peer-left') state = { ...state, peers: state.peers.filter(peer => peer !== seat) }
  }

  ipcMain.handle('coop:status', () => snapshot())
  ipcMain.handle('coop:host', async (_event, port, info) => {
    const mine = ++epoch
    if (info && typeof info === 'object') room = { name: info.name, detail: info.detail, faction: info.faction }
    if (hubStarting) await hubStarting
    await teardown()
    if (mine !== epoch) return snapshot()
    const hubPort = Number.isInteger(port) && port > 1024 && port < 65536 ? port : DEFAULT_COOP_PORT
    let started
    try { started = await startOwnedHub(mine, hubPort) }
    catch (error) { setState({ status: 'closed', error: `無法開啟連接埠 ${hubPort}：${error?.message ?? error}` }); return snapshot() }
    if (!started || mine !== epoch) { if (started) await started.close(); return snapshot() }
    hub = started
    return connect(`ws://127.0.0.1:${hubPort}`, 'host', '127.0.0.1', hubPort)
  })
  ipcMain.handle('coop:join', async (_event, address, port) => {
    const mine = ++epoch
    await teardown()
    if (mine !== epoch) return snapshot()
    const host = String(address ?? '').trim()
    if (!/^[A-Za-z0-9.:-]+$/.test(host)) { setState({ status: 'closed', error: '主機位址格式不正確' }); return snapshot() }
    const hubPort = Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_COOP_PORT
    return connect(`ws://${host}:${hubPort}`, 'guest', host, hubPort)
  })
  ipcMain.handle('coop:leave', () => leave())

  // Room discovery: while a lobby is open, forward every room announcement heard on the LAN to the page,
  // which keeps the list. A failure to listen (port taken, firewall) leaves only the manual IP entry.
  let scanner = null
  const stopScan = () => { const old = scanner; scanner = null; if (old) try { old.close() } catch { /* already closed */ } }
  ipcMain.on('coop:scan', (_event, on) => {
    if (!on) { stopScan(); return }
    if (scanner) return
    const listener = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    scanner = listener
    listener.on('error', error => {
      if (scanner !== listener) return
      stopScan()
      emit('coop:scan-error', `無法搜尋區網房間（${error?.message ?? error}），請改用手動輸入 IP。`)
    })
    listener.on('message', (data, remote) => {
      if (scanner !== listener || data.length > 2048) return
      let payload
      try { payload = JSON.parse(data.toString('utf8')) } catch { return }
      if (payload?.t === COOP_ROOM_TAG) emit('coop:room', { address: remote.address, payload })
    })
    listener.bind(COOP_DISCOVERY_PORT)
  })
  ipcMain.on('coop:send', (_event, data) => {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(data)
  })
  return { dispose: () => { stopScan(); return leave() } }
}

module.exports = { installCoopNet }
