import { DurableObject } from 'cloudflare:workers'

export interface Env {
  COOP_ROOMS: DurableObjectNamespace<CoopRoom>
}

type Role = 'host' | 'guest'

interface PeerAttachment {
  role: Role
  clientId: string | null
}

const ROOM_CODE_PATTERN = /^[A-Z0-9]{4,12}$/
const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const url = new URL(request.url)

    if (url.pathname === '/' || url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'sagaburst-coop-relay', protocol: 'v1' })
    }

    if (url.pathname !== '/ws') {
      return jsonResponse({ ok: false, error: 'not_found' }, 404)
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ ok: false, error: 'upgrade_required' }, 426)
    }

    const roomRaw = (url.searchParams.get('room') ?? '').trim().toUpperCase()
    const role = url.searchParams.get('role')
    if (!ROOM_CODE_PATTERN.test(roomRaw)) {
      return jsonResponse({ ok: false, error: 'invalid_room' }, 400)
    }
    if (role !== 'host' && role !== 'guest') {
      return jsonResponse({ ok: false, error: 'invalid_role' }, 400)
    }

    const stub = env.COOP_ROOMS.get(env.COOP_ROOMS.idFromName(roomRaw))
    return stub.fetch(request)
  },
}

/**
 * One Durable Object instance per room code (1 host + 1 guest).
 * Implements the exact same hub contract as electron/coop-hub.cjs using
 * Cloudflare's WebSocket Hibernation API so idle rooms cost nothing and
 * work on the Workers Free tier.
 */
export class CoopRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Respond to lightweight client "ping" heartbeats without waking the DO.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return jsonResponse({ ok: false, error: 'upgrade_required' }, 426)
    }

    const url = new URL(request.url)
    const role = url.searchParams.get('role')
    if (role !== 'host' && role !== 'guest') {
      return jsonResponse({ ok: false, error: 'invalid_role' }, 400)
    }
    const clientId = (url.searchParams.get('client') ?? '').trim().slice(0, 64) || null

    const pair = new WebSocketPair()
    const [clientSocket, serverSocket] = Object.values(pair)

    const existing = this.findSocketByRole(role)
    if (existing) {
      const prevMeta = this.readAttachment(existing)
      // Allow seamless takeover when the same browser reloads between Town <-> Mission,
      // or when the previous socket is already closing/closed.
      const sameClient = Boolean(clientId && prevMeta?.clientId && prevMeta.clientId === clientId)
      const isOpen = existing.readyState === WebSocket.READY_STATE_OPEN
      if (isOpen && !sameClient) {
        this.ctx.acceptWebSocket(serverSocket)
        serverSocket.close(4001, 'occupied')
        return new Response(null, { status: 101, webSocket: clientSocket })
      }
      try {
        existing.close(4002, 'replaced')
      } catch {
        // Ignore already-closed socket errors.
      }
    }

    this.ctx.acceptWebSocket(serverSocket, [role])
    serverSocket.serializeAttachment({ role, clientId } satisfies PeerAttachment)

    const peerSocket = this.findSocketByRole(this.otherRole(role))
    this.notify(serverSocket, { event: 'welcome', role, peer: Boolean(peerSocket) })
    if (peerSocket) {
      this.notify(peerSocket, { event: 'peer-joined', role })
    }

    return new Response(null, { status: 101, webSocket: clientSocket })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message === 'string') {
      if (message === 'ping') {
        try { ws.send('pong') } catch { /* ignore */ }
        return
      }
      if (message.length > MAX_PAYLOAD_BYTES) return
    } else if (message.byteLength > MAX_PAYLOAD_BYTES) {
      return
    }

    const meta = this.readAttachment(ws)
    if (!meta) return
    const target = this.findSocketByRole(this.otherRole(meta.role))
    if (!target || target.readyState !== WebSocket.READY_STATE_OPEN) return
    try {
      target.send(message)
    } catch {
      // Peer closed concurrently; webSocketClose will clean up.
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    this.handleDisconnect(ws, code)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.handleDisconnect(ws, 1006)
  }

  private handleDisconnect(ws: WebSocket, code: number): void {
    const meta = this.readAttachment(ws)
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code) } catch { /* ignore */ }
    if (!meta) return
    // If another socket already replaced this role (e.g. reload takeover), do not notify peer-left.
    const active = this.findSocketByRole(meta.role)
    if (active && active !== ws) return
    const peer = this.findSocketByRole(this.otherRole(meta.role))
    if (peer) {
      this.notify(peer, { event: 'peer-left', role: meta.role })
    }
  }

  private otherRole(role: Role): Role {
    return role === 'host' ? 'guest' : 'host'
  }

  private findSocketByRole(role: Role): WebSocket | null {
    const sockets = this.ctx.getWebSockets(role)
    for (let i = sockets.length - 1; i >= 0; i--) {
      if (sockets[i].readyState === WebSocket.READY_STATE_OPEN) {
        return sockets[i]
      }
    }
    return null
  }

  private readAttachment(ws: WebSocket): PeerAttachment | null {
    try {
      const value = ws.deserializeAttachment() as PeerAttachment | null
      if (value && (value.role === 'host' || value.role === 'guest')) return value
    } catch {
      // Ignore malformed attachment.
    }
    return null
  }

  private notify(socket: WebSocket, payload: { event: 'welcome' | 'peer-joined' | 'peer-left'; role: Role; peer?: boolean }): void {
    if (socket.readyState !== WebSocket.READY_STATE_OPEN) return
    try {
      socket.send(JSON.stringify({ t: 'hub', ...payload }))
    } catch {
      // Ignore send error on closing socket.
    }
  }
}
