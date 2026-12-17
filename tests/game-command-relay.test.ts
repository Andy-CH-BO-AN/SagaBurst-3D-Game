import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { GameRelayGuest, GameRelayHost, type GameRelayHud, type GameRelayResult } from '../src/battle/GameCommandRelay'
import type { CoopMessage, CoopSession } from '../src/coop/CoopLink'

function createLinkedSessions(): { host: CoopSession; guest: CoopSession } {
  const hostListeners = new Map<string, Set<(msg: CoopMessage, from: number) => void>>()
  const guestListeners = new Map<string, Set<(msg: CoopMessage, from: number) => void>>()
  const make = (
    own: Map<string, Set<(msg: CoopMessage, from: number) => void>>,
    peer: Map<string, Set<(msg: CoopMessage, from: number) => void>>,
    fromSeat: number,
  ): CoopSession => ({
    on(type: string, fn: (msg: CoopMessage, from: number) => void) {
      let set = own.get(type)
      if (!set) { set = new Set(); own.set(type, set) }
      set.add(fn)
      return () => { set!.delete(fn) }
    },
    send(message: CoopMessage) {
      for (const fn of peer.get(message.t) ?? []) fn(message, fromSeat)
    },
  } as unknown as CoopSession)
  return {
    host: make(hostListeners, guestListeners, 0),
    guest: make(guestListeners, hostListeners, 1),
  }
}

describe('GameCommandRelay', () => {
  it('relays army orders, formations, KeyG gate toggle, HUD reports, notifications and terminal results', () => {
    const { host: hostLink, guest: guestLink } = createLinkedSessions()
    const commandFrom = vi.fn(() => true)
    const placeFrom = vi.fn(() => true)
    const toggleGate = vi.fn()
    let attackUnlocked = false
    let activeFormation: { kind: 'testudo'; mode: 'hold' } | null = null
    let currentHud: GameRelayHud = {
      kind: 'campaign',
      snapshot: {
        phase: 'deployment',
        activePhase: 'deployment',
        deploymentRemainingSeconds: 45,
        assaultElapsedSeconds: 0,
        reinforcementRemainingSeconds: 120,
        reinforcementTriggered: false,
        battleFinished: false,
      },
      defenderAlive: 90,
      attackerAlive: 0,
      defenderFaction: 'roman',
      reinforcementSpawned: false,
      gateState: 'closed',
      gateUnlocked: false,
      gateCanOperate: true,
    }

    const relayHost = new GameRelayHost({
      commands: () => ({ commandFrom, placeFrom } as unknown as NonNullable<ReturnType<ConstructorParameters<typeof GameRelayHost>[0]['commands']>>),
      formation: () => ({
        battleFormationOf: (target: string) => target === 'roman_heavy_infantry' ? activeFormation : null,
      } as unknown as ReturnType<ConstructorParameters<typeof GameRelayHost>[0]['formation']>),
      formationTargets: () => ['all', 'roman_heavy_infantry'],
      enabled: () => true,
      canAttackCharge: () => attackUnlocked,
      hud: () => currentHud,
      toggleGate,
    }, hostLink)

    const huds: GameRelayHud[] = []
    const notices: Array<{ text: string; durationMs: number }> = []
    const results: GameRelayResult[] = []
    const refused: string[] = []
    const relayGuest = new GameRelayGuest(guestLink, {
      onHud: hud => huds.push(hud),
      onNotify: (text, durationMs) => notices.push({ text, durationMs }),
      onResult: result => results.push(result),
      onRefused: kind => refused.push(kind),
    })

    // Initial sync triggers immediate HUD report with pre-assault gate/attack state.
    relayHost.update(0.016)
    expect(relayGuest.canAttackCharge).toBe(false)
    expect(huds.at(-1)).toMatchObject({ kind: 'campaign', gateState: 'closed', gateUnlocked: false })

    // Page sends KeyG toggleGate, army order, and formation placement.
    attackUnlocked = true
    activeFormation = { kind: 'testudo', mode: 'hold' }
    relayGuest.toggleGate()
    relayGuest.issue('roman_heavy_infantry', 'defend')
    relayGuest.place('roman_heavy_infantry', 'battle', {
      point: new THREE.Vector3(10, 0, -20),
      forward: new THREE.Vector3(0, 0, 1),
    }, 'testudo')
    relayHost.update(0.016)

    expect(toggleGate).toHaveBeenCalledTimes(1)
    expect(commandFrom).toHaveBeenCalledWith('roman_heavy_infantry', 'defend')
    expect(placeFrom).toHaveBeenCalledWith(
      'roman_heavy_infantry',
      'battle',
      new THREE.Vector3(10, 0, -20),
      new THREE.Vector3(0, 0, 1),
    )
    expect(relayGuest.canAttackCharge).toBe(true)
    expect(relayGuest.formationOf('roman_heavy_infantry')).toEqual({ kind: 'testudo', mode: 'hold' })

    // Refused command reports back to page.
    commandFrom.mockReturnValueOnce(false)
    relayGuest.issue('all', 'charge')
    relayHost.update(0.016)
    expect(refused).toEqual(['order'])

    // Notification and victory result with campaign progress JSON travel to page.
    relayHost.sendNotify('🚪 營門已開啟 · G 關門', 2000)
    expect(notices).toEqual([{ text: '🚪 營門已開啟 · G 關門', durationMs: 2000 }])

    const victory: GameRelayResult = {
      kind: 'campaign',
      outcome: 'victory',
      allowObserve: false,
      showSquadStats: false,
      campaignProgressRaw: JSON.stringify({ roman: 8, viking: 1 }),
    }
    relayHost.publishResult(victory)
    expect(results).toEqual([victory])

    relayGuest.dispose()
    relayHost.dispose()
  })
})
