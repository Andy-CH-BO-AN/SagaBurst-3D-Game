import { describe, expect, it } from 'vitest'
import { COOP_HUB_VERSION, CoopRoomList, CoopSession, DEFAULT_COOP_PORT, parseCoopAddress, type CoopBridge, type CoopLinkState } from '../../src/coop/CoopLink'

describe('Co-op host address input', () => {
  it('accepts a bare IP or a pasted hub/page address without doubling the port, and rejects junk', () => {
    expect(parseCoopAddress(' 172.20.10.4 ')).toEqual({ host: '172.20.10.4', port: DEFAULT_COOP_PORT })
    expect(parseCoopAddress('172.20.10.4:47820')).toEqual({ host: '172.20.10.4', port: 47820 })
    expect(parseCoopAddress('ws://172.20.10.4:47821/')).toEqual({ host: '172.20.10.4', port: 47821 })
    expect(parseCoopAddress('wss://172.20.10.4:47821/')).toEqual({ host: '172.20.10.4', port: 47821, secure: true })
    // The guest's own page URL: the hub keeps its port.
    expect(parseCoopAddress('http://192.168.1.20:5173/?nolock')).toEqual({ host: '192.168.1.20', port: DEFAULT_COOP_PORT })
    expect(parseCoopAddress('[fe80::1]:47820')).toEqual({ host: 'fe80::1', port: 47820 })
    expect(parseCoopAddress('')).toBeNull()
    expect(parseCoopAddress('host name')).toBeNull()
    expect(parseCoopAddress('1.2.3.4:99999')).toBeNull()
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

describe('Co-op room list', () => {
  const beacon = (address: string, payload: Record<string, unknown>) => ({
    address, payload: { t: 'sagaburst-room', v: COOP_HUB_VERSION, port: DEFAULT_COOP_PORT, name: 'Hall', players: 1, max: 4, ...payload },
  })

  it('lists joinable rooms first, marks full and other-version rooms, and drops rooms that went quiet', () => {
    const list = new CoopRoomList(4000)
    expect(list.hear(beacon('::ffff:192.168.1.20', { name: 'Bjorn', players: 4 }), 0)).toBe(true)
    expect(list.hear(beacon('192.168.1.31', { name: 'Ana', v: COOP_HUB_VERSION + 1 }), 0)).toBe(true)
    expect(list.hear(beacon('192.168.1.44', { name: 'Cato', faction: 'roman' }), 0)).toBe(true)
    // Foreign traffic and a room with nobody hosting are not joinable rooms.
    expect(list.hear({ address: '192.168.1.9', payload: { t: 'other' } }, 0)).toBe(false)
    expect(list.hear(beacon('192.168.1.8', { players: 0 }), 0)).toBe(false)

    expect(list.list().map(room => [room.address, room.full, room.compatible])).toEqual([
      ['192.168.1.44', false, true], ['192.168.1.31', false, false], ['192.168.1.20', true, true],
    ])
    // A repeated, unchanged announcement keeps the room alive without re-rendering.
    expect(list.hear(beacon('192.168.1.44', { name: 'Cato', faction: 'roman' }), 3000)).toBe(false)
    expect(list.prune(4500)).toBe(true)
    expect(list.list().map(room => room.name)).toEqual(['Cato'])
  })
})
