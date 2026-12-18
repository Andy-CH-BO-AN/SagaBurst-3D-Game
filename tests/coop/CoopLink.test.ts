import { describe, expect, it } from 'vitest'
import {
  BrowserCoopBridge,
  buildCoopInviteUrl,
  buildCoopWebSocketUrl,
  CoopSession,
  DEFAULT_COOP_PORT,
  normalizeRelayUrl,
  normalizeRoomCode,
  parseCoopAddress,
  parseCoopInviteParams,
  type CoopBridge,
  type CoopLinkState,
} from '../../src/coop/CoopLink'
import { MemoryStorage } from '../helpers/memoryStorage'

describe('Co-op host address input', () => {
  it('accepts a bare IP or a pasted hub/page address without doubling the port, and rejects junk', () => {
    expect(parseCoopAddress(' 172.20.10.4 ')).toEqual({ host: '172.20.10.4', port: DEFAULT_COOP_PORT })
    expect(parseCoopAddress('172.20.10.4:47820')).toEqual({ host: '172.20.10.4', port: 47820 })
    expect(parseCoopAddress('ws://172.20.10.4:47821/')).toEqual({ host: '172.20.10.4', port: 47821 })
    // The guest's own page URL: the hub keeps its port.
    expect(parseCoopAddress('http://192.168.1.20:5173/?nolock')).toEqual({ host: '192.168.1.20', port: DEFAULT_COOP_PORT })
    expect(parseCoopAddress('[fe80::1]:47820')).toEqual({ host: 'fe80::1', port: 47820 })
    expect(parseCoopAddress('')).toBeNull()
    expect(parseCoopAddress('host name')).toBeNull()
    expect(parseCoopAddress('1.2.3.4:99999')).toBeNull()
  })
})

describe('Co-op session handshake', () => {
  it('says hello when joining a room the host is already in, so the host re-sends its scene', async () => {
    const sent: unknown[] = []
    let deliver: (data: string) => void = () => {}
    let publish: (state: CoopLinkState) => void = () => {}
    const connected: CoopLinkState = { role: 'guest', status: 'connected', address: '172.20.10.4', port: DEFAULT_COOP_PORT, error: null }
    const bridge: CoopBridge = {
      status: async () => ({ ...connected, status: 'idle', role: null }),
      host: async () => connected,
      join: async () => { publish(connected); return connected },
      leave: async () => {},
      send: data => { sent.push(JSON.parse(String(data))) },
      onMessage: listener => { deliver = data => listener(data); return () => {} },
      onState: listener => { publish = listener; return () => {} },
    }
    const session = new CoopSession(bridge)
    await session.join('172.20.10.4')
    deliver(JSON.stringify({ t: 'hub', event: 'welcome', role: 'guest', peer: true }))
    expect(session.peerConnected).toBe(true)
    expect(sent).toEqual([{ t: 'hello' }])
    // An empty room has nobody to greet yet; the host's later peer-joined greeting covers it.
    sent.length = 0
    deliver(JSON.stringify({ t: 'hub', event: 'welcome', role: 'guest', peer: false }))
    expect(sent).toEqual([])
  })
})

describe('Co-op session attempts', () => {
  it('ignores the late result of a superseded join', async () => {
    const state = (address: string): CoopLinkState => ({ role: 'guest', status: 'connected', address, port: DEFAULT_COOP_PORT, error: null })
    const resolvers: Array<(s: CoopLinkState) => void> = []
    const bridge: CoopBridge = {
      status: async () => state('x'), host: async () => state('x'),
      join: () => new Promise(resolve => { resolvers.push(resolve) }),
      leave: async () => {}, send: () => {}, onMessage: () => () => {}, onState: () => () => {},
    }
    const session = new CoopSession(bridge)
    const first = session.join('1.1.1.1'), second = session.join('2.2.2.2')
    resolvers[1](state('2.2.2.2'))
    await second
    resolvers[0]({ ...state('1.1.1.1'), status: 'closed' })
    await first
    expect(session.state.address).toBe('2.2.2.2')
    expect(session.connected).toBe(true)
  })
})

describe('Online Cloudflare relay helpers', () => {
  it('normalizes relay URLs, room codes, invite links, and WebSocket targets', () => {
    expect(normalizeRelayUrl('https://sagaburst-coop-relay.demo.workers.dev/')).toBe('wss://sagaburst-coop-relay.demo.workers.dev')
    expect(normalizeRelayUrl('sagaburst-coop-relay.demo.workers.dev/ws')).toBe('wss://sagaburst-coop-relay.demo.workers.dev')
    expect(normalizeRelayUrl('localhost:8787')).toBe('ws://localhost:8787')
    expect(normalizeRelayUrl('')).toBeNull()
    expect(normalizeRelayUrl('ftp://example.com')).toBeNull()

    expect(normalizeRoomCode(' ab-12cd ')).toBe('AB12CD')
    expect(normalizeRoomCode('https://kenlele.github.io/SagaBurst-3D-Game/?coopRoom=k7m2qp')).toBe('K7M2QP')
    expect(normalizeRoomCode('a')).toBeNull()

    expect(buildCoopWebSocketUrl({
      mode: 'online',
      role: 'host',
      relayUrl: 'wss://relay.example.workers.dev',
      roomCode: 'K7M2QP',
      clientId: 'c123456',
    })).toBe('wss://relay.example.workers.dev/ws?room=K7M2QP&role=host&client=c123456')

    const invite = buildCoopInviteUrl(
      'https://kenlele.github.io/SagaBurst-3D-Game/?old=1#top',
      'K7M2QP',
      'https://relay.example.workers.dev',
    )
    expect(parseCoopInviteParams(new URL(invite).search)).toEqual({
      roomCode: 'K7M2QP',
      relayUrl: 'wss://relay.example.workers.dev',
    })
  })

  it('restores an online room across page reload via sessionStorage and filters pong heartbeats', async () => {
    const sockets: FakeSocket[] = []
    class FakeSocket {
      static readonly OPEN = 1
      readonly OPEN = 1
      readyState = 1
      binaryType = 'blob'
      onopen: (() => void) | null = null
      onclose: ((event: { code: number }) => void) | null = null
      onerror: (() => void) | null = null
      onmessage: ((event: { data: unknown }) => void) | null = null
      readonly sent: unknown[] = []
      constructor(readonly url: string) {
        sockets.push(this)
        queueMicrotask(() => this.onopen?.())
      }
      send(data: unknown): void { this.sent.push(data) }
      close(): void { this.readyState = 3 }
    }

    const originalWebSocket = globalThis.WebSocket
    Object.defineProperty(globalThis, 'WebSocket', { value: FakeSocket, configurable: true, writable: true })
    const storage = new MemoryStorage()
    const first = new BrowserCoopBridge(storage)
    const second = new BrowserCoopBridge(storage)
    try {
      const received: unknown[] = []
      first.onMessage(data => received.push(data))
      const hosted = await first.hostOnline('https://relay.example.workers.dev', 'k7m2qp')
      expect(hosted.status).toBe('connected')
      expect(hosted.mode).toBe('online')
      expect(hosted.roomCode).toBe('K7M2QP')
      expect(sockets[0]?.url).toContain('wss://relay.example.workers.dev/ws?room=K7M2QP&role=host&client=')

      sockets[0]?.onmessage?.({ data: 'pong' })
      sockets[0]?.onmessage?.({ data: '{"t":"hub","event":"welcome","peer":false}' })
      expect(received).toEqual(['{"t":"hub","event":"welcome","peer":false}'])

      // Simulates page reload (Town <-> Mission): second bridge restores the same room and clientId.
      const restored = await second.status()
      expect(restored.status).toBe('connected')
      expect(restored.mode).toBe('online')
      expect(restored.roomCode).toBe('K7M2QP')
      expect(sockets[1]?.url).toBe(sockets[0]?.url)
    } finally {
      await first.leave()
      await second.leave()
      Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
    }
  })
})
