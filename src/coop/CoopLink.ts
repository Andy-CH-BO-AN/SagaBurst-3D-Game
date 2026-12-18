/**
 * Co-op link supporting both LAN WebSocket hubs (`ws://IP:port`) and online
 * Cloudflare Workers / Durable Objects relays (`wss://.../ws?room=CODE`).
 *
 * Electron keeps LAN sockets in the main process (surviving Town <-> mission
 * reloads); plain browsers — and online rooms on both Web and Electron — use
 * BrowserCoopBridge and reconnect seamlessly after reloads from sessionStorage.
 */
export type CoopRole = 'host' | 'guest'
export type CoopLinkStatus = 'idle' | 'connecting' | 'connected' | 'closed'
export type CoopMode = 'lan' | 'online'
export const DEFAULT_COOP_PORT = 47820

export interface CoopLinkState {
  role: CoopRole | null
  status: CoopLinkStatus
  address: string | null
  port: number
  error: string | null
  addresses?: string[]
  mode?: CoopMode
  roomCode?: string | null
  relayUrl?: string | null
}

export type CoopFrame = string | Uint8Array

/** Shape of `window.sagaburstCoop` exposed by electron/preload.cjs (plus optional online relay methods). */
export interface CoopBridge {
  status(): Promise<CoopLinkState>
  host(port?: number): Promise<CoopLinkState>
  join(address: string, port?: number): Promise<CoopLinkState>
  hostOnline?(relayUrl: string, roomCode?: string): Promise<CoopLinkState>
  joinOnline?(relayUrl: string, roomCode: string): Promise<CoopLinkState>
  leave(): Promise<void>
  send(data: CoopFrame): void
  onMessage(listener: (data: CoopFrame) => void): () => void
  onState(listener: (state: CoopLinkState) => void): () => void
}

const BROWSER_LINK_KEY = 'sagaburst_coop_link'
const HEARTBEAT_MS = 20_000
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/**
 * Normalizes a Cloudflare Workers / online relay URL into a base `wss://` (or local `ws://`)
 * origin+path without trailing slash or `/ws` suffix. Returns null when invalid.
 */
export function normalizeRelayUrl(input: string): string | null {
  const raw = input.trim()
  if (!raw) return null
  let withScheme = raw
  if (!/^[a-z]+:\/\//i.test(withScheme)) {
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(withScheme)
    withScheme = `${isLocal ? 'ws' : 'wss'}://${withScheme}`
  }
  let url: URL
  try { url = new URL(withScheme) } catch { return null }
  if (url.protocol === 'https:') url.protocol = 'wss:'
  else if (url.protocol === 'http:') url.protocol = 'ws:'
  if (url.protocol !== 'wss:' && url.protocol !== 'ws:') return null
  if (!url.hostname) return null
  const path = url.pathname.replace(/\/+$/, '').replace(/\/ws$/i, '')
  return `${url.protocol}//${url.host}${path}`
}

export const DEFAULT_ONLINE_RELAY_URL: string = normalizeRelayUrl(import.meta.env.VITE_COOP_RELAY_URL ?? '') ?? ''

/**
 * Accepts a bare room code (`AB12CD`, `ab-12cd`) or a full invite URL containing `?coopRoom=...`.
 * Returns normalized 4–12 char uppercase alphanumeric code, or null.
 */
export function normalizeRoomCode(input: string): string | null {
  let text = input.trim()
  if (!text) return null
  if (/[?&]coopRoom=/i.test(text) || /^https?:\/\//i.test(text)) {
    try {
      const fromUrl = new URL(text).searchParams.get('coopRoom')
      if (fromUrl) text = fromUrl
    } catch { /* fall through to plain code validation */ }
  }
  const code = text.toUpperCase().replace(/[\s-]+/g, '')
  return /^[A-Z0-9]{4,12}$/.test(code) ? code : null
}

/** Generates a human-friendly room code (excludes ambiguous 0/O/1/I). */
export function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length)
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  let code = ''
  for (let i = 0; i < length; i++) code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length]
  return code
}

export type CoopWsTarget =
  | { mode: 'lan'; role: CoopRole; address: string; port: number; clientId?: string }
  | { mode: 'online'; role: CoopRole; relayUrl: string; roomCode: string; clientId?: string }

export function buildCoopWebSocketUrl(target: CoopWsTarget): string {
  const params = new URLSearchParams()
  if (target.mode === 'online') params.set('room', target.roomCode)
  params.set('role', target.role)
  if (target.clientId) params.set('client', target.clientId)
  if (target.mode === 'online') return `${target.relayUrl}/ws?${params.toString()}`
  return `ws://${target.address}:${target.port}/?${params.toString()}`
}

export interface CoopInviteParams {
  roomCode: string
  relayUrl: string | null
}

/** Parses `?coopRoom=XXXXXX&coopRelay=...` from a page query string. */
export function parseCoopInviteParams(search: string | URLSearchParams): CoopInviteParams | null {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search
  const roomCode = normalizeRoomCode(params.get('coopRoom') ?? '')
  if (!roomCode) return null
  const relayUrl = normalizeRelayUrl(params.get('coopRelay') ?? '')
  return { roomCode, relayUrl }
}

/** Builds a direct invite URL that opens the game right into the online room lobby. */
export function buildCoopInviteUrl(pageHref: string, roomCode: string, relayUrl?: string | null): string {
  const url = new URL(pageHref)
  url.hash = ''
  url.search = ''
  url.searchParams.set('coopRoom', roomCode)
  const normalizedRelay = relayUrl ? normalizeRelayUrl(relayUrl) : null
  if (normalizedRelay && normalizedRelay !== DEFAULT_ONLINE_RELAY_URL) {
    url.searchParams.set('coopRelay', normalizedRelay)
  }
  return url.toString()
}

interface SavedBrowserLink {
  mode?: CoopMode
  role?: CoopRole
  address?: string
  port?: number
  relayUrl?: string
  roomCode?: string
  clientId?: string
}

/** Browser & online-relay bridge: direct WebSocket with sessionStorage reload survival and heartbeat. */
export class BrowserCoopBridge implements CoopBridge {
  private socket: WebSocket | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  /** Settles the open() whose socket was replaced or left, so its caller never waits forever. */
  private settleOpen: (() => void) | null = null
  private state: CoopLinkState = {
    role: null,
    status: 'idle',
    address: null,
    port: DEFAULT_COOP_PORT,
    error: null,
    mode: 'lan',
    roomCode: null,
    relayUrl: null,
  }
  private readonly messageListeners = new Set<(data: CoopFrame) => void>()
  private readonly stateListeners = new Set<(state: CoopLinkState) => void>()
  private clientId: string

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined) {
    this.clientId = `c${generateRoomCode(10)}`
  }

  async status(): Promise<CoopLinkState> {
    if (this.state.role || !this.storage) return this.state
    try {
      const saved = JSON.parse(this.storage.getItem(BROWSER_LINK_KEY) ?? 'null') as SavedBrowserLink | null
      if (saved && (saved.role === 'host' || saved.role === 'guest')) {
        if (typeof saved.clientId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(saved.clientId)) {
          this.clientId = saved.clientId
        }
        if (saved.mode === 'online' && typeof saved.relayUrl === 'string' && typeof saved.roomCode === 'string') {
          const relay = normalizeRelayUrl(saved.relayUrl)
          const room = normalizeRoomCode(saved.roomCode)
          if (relay && room) return this.openOnline(saved.role, relay, room)
        } else if (typeof saved.address === 'string') {
          return this.openLan(saved.role, saved.address, saved.port ?? DEFAULT_COOP_PORT)
        }
      }
    } catch { /* stale link data is ignored */ }
    return this.state
  }

  host(port = DEFAULT_COOP_PORT): Promise<CoopLinkState> {
    const hostname = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'localhost'
    return this.openLan('host', hostname, port)
  }

  join(address: string, port = DEFAULT_COOP_PORT): Promise<CoopLinkState> {
    return this.openLan('guest', address.trim(), port)
  }

  hostOnline(relayUrl: string, roomCode?: string): Promise<CoopLinkState> {
    const relay = normalizeRelayUrl(relayUrl)
    if (!relay) {
      this.setState({ role: null, status: 'closed', mode: 'online', relayUrl: null, roomCode: null, error: '中繼伺服器網址格式不正確，請填入 Cloudflare Workers 的 https:// 或 wss:// 網址。' })
      return Promise.resolve(this.state)
    }
    const room = roomCode ? normalizeRoomCode(roomCode) : generateRoomCode()
    if (!room) {
      this.setState({ role: null, status: 'closed', mode: 'online', relayUrl: relay, roomCode: null, error: '房間碼需為 4～12 碼英數字。' })
      return Promise.resolve(this.state)
    }
    return this.openOnline('host', relay, room)
  }

  joinOnline(relayUrl: string, roomCode: string): Promise<CoopLinkState> {
    const relay = normalizeRelayUrl(relayUrl)
    if (!relay) {
      this.setState({ role: null, status: 'closed', mode: 'online', relayUrl: null, roomCode: null, error: '中繼伺服器網址格式不正確，請填入 Cloudflare Workers 的 https:// 或 wss:// 網址。' })
      return Promise.resolve(this.state)
    }
    const room = normalizeRoomCode(roomCode)
    if (!room) {
      this.setState({ role: null, status: 'closed', mode: 'online', relayUrl: relay, roomCode: null, error: '房間碼格式不正確，請輸入 4～12 碼英數字（或貼上邀請連結）。' })
      return Promise.resolve(this.state)
    }
    return this.openOnline('guest', relay, room)
  }

  async leave(): Promise<void> {
    this.storage?.removeItem(BROWSER_LINK_KEY)
    this.closeSocket()
    this.setState({
      role: null,
      status: 'idle',
      address: null,
      roomCode: null,
      relayUrl: null,
      error: null,
    })
    this.settlePendingOpen()
  }

  send(data: CoopFrame): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data)
  }

  onMessage(listener: (data: CoopFrame) => void): () => void {
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  onState(listener: (state: CoopLinkState) => void): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  private setState(patch: Partial<CoopLinkState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.stateListeners) listener(this.state)
  }

  private settlePendingOpen(): void {
    const settle = this.settleOpen
    this.settleOpen = null
    settle?.()
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private startHeartbeat(socket: WebSocket): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) {
        this.stopHeartbeat()
        return
      }
      try { socket.send('ping') } catch { /* ignore */ }
    }, HEARTBEAT_MS)
  }

  private closeSocket(): void {
    this.stopHeartbeat()
    const old = this.socket
    this.socket = null
    if (old) { old.onopen = old.onclose = old.onerror = old.onmessage = null; old.close() }
  }

  private openLan(role: CoopRole, address: string, port: number): Promise<CoopLinkState> {
    const wsUrl = buildCoopWebSocketUrl({ mode: 'lan', role, address, port, clientId: this.clientId })
    return this.openSocket(
      wsUrl,
      { mode: 'lan', role, address, port },
      { mode: 'lan', role, status: 'connecting', address, port, roomCode: null, relayUrl: null, error: null },
      `無法連線到 ${address}:${port}（主機需先執行 npm run coop:hub）`,
    )
  }

  private openOnline(role: CoopRole, relayUrl: string, roomCode: string): Promise<CoopLinkState> {
    const wsUrl = buildCoopWebSocketUrl({ mode: 'online', role, relayUrl, roomCode, clientId: this.clientId })
    return this.openSocket(
      wsUrl,
      { mode: 'online', role, relayUrl, roomCode },
      { mode: 'online', role, status: 'connecting', address: roomCode, port: 443, roomCode, relayUrl, error: null },
      `無法連上線上中繼伺服器 ${relayUrl}，請確認 Worker 已部署且網址正確。`,
    )
  }

  private openSocket(
    wsUrl: string,
    saved: SavedBrowserLink,
    initialState: Partial<CoopLinkState>,
    connectErrorText: string,
  ): Promise<CoopLinkState> {
    this.closeSocket()
    this.storage?.setItem(BROWSER_LINK_KEY, JSON.stringify({ ...saved, clientId: this.clientId }))
    this.setState(initialState)
    this.settlePendingOpen()
    return new Promise(resolve => {
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        if (this.settleOpen === finish) this.settleOpen = null
        resolve(this.state)
      }
      this.settleOpen = finish
      let socket: WebSocket
      try { socket = new WebSocket(wsUrl) }
      catch (error) {
        this.setState({ status: 'closed', error: String(error) })
        finish()
        return
      }
      socket.binaryType = 'arraybuffer'
      this.socket = socket
      socket.onopen = () => {
        if (this.socket !== socket) return
        this.startHeartbeat(socket)
        this.setState({ status: 'connected', error: null })
        finish()
      }
      socket.onerror = () => {
        if (this.socket !== socket) return
        this.setState({ error: connectErrorText })
      }
      socket.onclose = event => {
        if (this.socket !== socket) return
        this.stopHeartbeat()
        this.socket = null
        const extraError = event.code === 4001
          ? '此房間對應的角色已被佔用，請稍後重試或改開新房間。'
          : this.state.error
        this.setState({ status: 'closed', error: extraError })
        finish()
      }
      socket.onmessage = event => {
        if (event.data === 'pong') return
        const data: CoopFrame = typeof event.data === 'string' ? event.data : new Uint8Array(event.data as ArrayBuffer)
        for (const listener of this.messageListeners) listener(data)
      }
    })
  }
}

/**
 * Combines Electron's main-process LAN IPC bridge with BrowserCoopBridge for
 * online Cloudflare Workers rooms so desktop builds can use both seamlessly.
 */
class HybridCoopBridge implements CoopBridge {
  private active: CoopMode = 'lan'
  private readonly messageListeners = new Set<(data: CoopFrame) => void>()
  private readonly stateListeners = new Set<(state: CoopLinkState) => void>()

  constructor(
    private readonly lan: CoopBridge,
    private readonly online: BrowserCoopBridge,
  ) {
    lan.onMessage(data => { if (this.active === 'lan') for (const l of this.messageListeners) l(data) })
    online.onMessage(data => { if (this.active === 'online') for (const l of this.messageListeners) l(data) })
    lan.onState(state => { if (this.active === 'lan') for (const l of this.stateListeners) l({ mode: 'lan', ...state }) })
    online.onState(state => { if (this.active === 'online') for (const l of this.stateListeners) l(state) })
  }

  async status(): Promise<CoopLinkState> {
    const lanState = await this.lan.status()
    if (lanState.role) {
      this.active = 'lan'
      return { mode: 'lan', ...lanState }
    }
    const onlineState = await this.online.status()
    if (onlineState.role) {
      this.active = 'online'
      return onlineState
    }
    return { mode: 'lan', ...lanState }
  }

  async host(port?: number): Promise<CoopLinkState> {
    if (this.active === 'online') await this.online.leave()
    this.active = 'lan'
    return { mode: 'lan', ...(await this.lan.host(port)) }
  }

  async join(address: string, port?: number): Promise<CoopLinkState> {
    if (this.active === 'online') await this.online.leave()
    this.active = 'lan'
    return { mode: 'lan', ...(await this.lan.join(address, port)) }
  }

  async hostOnline(relayUrl: string, roomCode?: string): Promise<CoopLinkState> {
    if (this.active === 'lan') await this.lan.leave()
    this.active = 'online'
    return this.online.hostOnline(relayUrl, roomCode)
  }

  async joinOnline(relayUrl: string, roomCode: string): Promise<CoopLinkState> {
    if (this.active === 'lan') await this.lan.leave()
    this.active = 'online'
    return this.online.joinOnline(relayUrl, roomCode)
  }

  async leave(): Promise<void> {
    await Promise.all([this.lan.leave(), this.online.leave()])
  }

  send(data: CoopFrame): void {
    if (this.active === 'online') this.online.send(data)
    else this.lan.send(data)
  }

  onMessage(listener: (data: CoopFrame) => void): () => void {
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  onState(listener: (state: CoopLinkState) => void): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }
}

/**
 * The host address as people type or paste it: `192.168.1.20`, `192.168.1.20:47820`,
 * `ws://192.168.1.20:47820/`, `http://host:5173` or `[fe80::1]:47820`. A port that is
 * not the hub's own (e.g. the web page's 5173) is ignored. Null when nothing usable remains.
 */
export function parseCoopAddress(input: string, defaultPort = DEFAULT_COOP_PORT): { host: string; port: number } | null {
  let text = input.trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '')
  let port = defaultPort
  const bracketed = /^\[([0-9a-f:.]+)\](?::(\d+))?$/i.exec(text)
  if (bracketed) {
    text = bracketed[1]
    if (bracketed[2]) port = Number(bracketed[2])
  } else {
    const withPort = /^([^:]+):(\d+)$/.exec(text)
    if (withPort) { text = withPort[1]; port = Number(withPort[2]) }
  }
  // The web page's own port is a common paste; the hub always listens on its own port.
  if (port === 5173 || port === 4173) port = defaultPort
  if (!text || !/^[A-Za-z0-9.:-]+$/.test(text) || !Number.isInteger(port) || port < 1 || port > 65535) return null
  return { host: text, port }
}

export interface CoopMessage { t: string; [key: string]: unknown }

/** One renderer-wide session: link state, peer presence and typed message fan-out. */
export class CoopSession {
  private linkState: CoopLinkState = { role: null, status: 'idle', address: null, port: DEFAULT_COOP_PORT, error: null }
  private peer = false
  private readonly jsonListeners = new Map<string, Set<(message: CoopMessage) => void>>()
  private readonly binaryListeners = new Set<(data: Uint8Array) => void>()
  private readonly changeListeners = new Set<() => void>()
  private ready: Promise<void> | null = null

  constructor(private readonly bridge: CoopBridge) {
    bridge.onState(state => {
      this.linkState = state
      if (state.status !== 'connected') this.peer = false
      this.changed()
    })
    bridge.onMessage(data => this.receive(data))
  }

  /** Re-attaches to an existing Electron/browser link. Safe to call more than once. */
  init(): Promise<void> {
    this.ready ??= this.bridge.status().then(state => {
      this.linkState = state
      // Ask the peer to announce itself again after a page reload.
      if (state.status === 'connected') this.send({ t: 'hello' })
      this.changed()
    }).catch(() => {})
    return this.ready
  }

  get state(): Readonly<CoopLinkState> { return this.linkState }
  get role(): CoopRole | null { return this.linkState.status === 'connected' || this.linkState.status === 'connecting' ? this.linkState.role : null }
  get connected(): boolean { return this.linkState.status === 'connected' }
  get peerConnected(): boolean { return this.connected && this.peer }
  get isHost(): boolean { return this.role === 'host' }
  get isGuest(): boolean { return this.role === 'guest' }

  /** Counts host/join/leave calls: a superseded attempt's late result never overwrites a newer one. */
  private attempt = 0

  async host(port?: number): Promise<CoopLinkState> { const n = ++this.attempt; return this.settle(n, await this.bridge.host(port)) }
  async join(address: string, port?: number): Promise<CoopLinkState> { const n = ++this.attempt; return this.settle(n, await this.bridge.join(address, port)) }
  async hostOnline(relayUrl: string, roomCode?: string): Promise<CoopLinkState> {
    const n = ++this.attempt
    if (!this.bridge.hostOnline) {
      return this.settle(n, { ...this.linkState, role: null, status: 'closed', mode: 'online', error: '目前環境不支援線上中繼房間。' })
    }
    return this.settle(n, await this.bridge.hostOnline(relayUrl, roomCode))
  }
  async joinOnline(relayUrl: string, roomCode: string): Promise<CoopLinkState> {
    const n = ++this.attempt
    if (!this.bridge.joinOnline) {
      return this.settle(n, { ...this.linkState, role: null, status: 'closed', mode: 'online', error: '目前環境不支援線上中繼房間。' })
    }
    return this.settle(n, await this.bridge.joinOnline(relayUrl, roomCode))
  }
  async leave(): Promise<void> { this.attempt++; await this.bridge.leave(); this.peer = false; this.changed() }

  private settle(attempt: number, state: CoopLinkState): CoopLinkState {
    if (attempt === this.attempt) { this.linkState = state; this.changed() }
    return this.linkState
  }

  send(message: CoopMessage): void { if (this.connected) this.bridge.send(JSON.stringify(message)) }
  sendBinary(data: Uint8Array): void { if (this.connected) this.bridge.send(data) }

  on(type: string, listener: (message: CoopMessage) => void): () => void {
    let set = this.jsonListeners.get(type)
    if (!set) this.jsonListeners.set(type, set = new Set())
    set.add(listener)
    return () => { set!.delete(listener) }
  }

  onBinary(listener: (data: Uint8Array) => void): () => void {
    this.binaryListeners.add(listener)
    return () => this.binaryListeners.delete(listener)
  }

  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  private changed(): void { for (const listener of this.changeListeners) listener() }

  private receive(data: CoopFrame): void {
    if (typeof data !== 'string') {
      for (const listener of this.binaryListeners) listener(data)
      return
    }
    let message: CoopMessage
    try { message = JSON.parse(data) as CoopMessage } catch { return }
    if (!message || typeof message.t !== 'string') return
    if (message.t === 'hub') {
      const event = message.event
      if (event === 'welcome') {
        this.peer = message.peer === true
        // Joining a room the other side is already in: introduce ourselves so it re-sends its scene.
        if (this.peer) this.send({ t: 'hello' })
      } else if (event === 'peer-joined') { this.peer = true; this.send({ t: 'hello' }) }
      else if (event === 'peer-left') this.peer = false
      this.changed()
    } else if (message.t === 'hello') {
      if (!this.peer) { this.peer = true; this.changed() }
    }
    for (const listener of this.jsonListeners.get(message.t) ?? []) listener(message)
  }
}

function createBridge(): CoopBridge {
  const storage = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined
  const online = new BrowserCoopBridge(storage)
  const electron = typeof window !== 'undefined' ? (window as unknown as { sagaburstCoop?: CoopBridge }).sagaburstCoop : undefined
  return electron ? new HybridCoopBridge(electron, online) : online
}

let session: CoopSession | null = null
export function coopSession(): CoopSession {
  return session ??= new CoopSession(createBridge())
}
