import * as THREE from 'three'
import { expect, it } from 'vitest'
import type { CoopMessage, CoopSession } from '../../src/coop/CoopLink'
import { PlayerFeedbackRelay, showPlayerFeedback, SimulatedPlayerHost, SimulatedPlayerView } from '../../src/coop/SimulatedPlayer'
import type { SoundManager } from '../../src/audio/SoundManager'
import type { CombatEvent } from '../../src/combat/CombatAttribution'
import { Faction } from '../../src/combat/CombatFaction'
import type { DamageNumbers } from '../../src/ui/DamageNumbers'
import type { Player } from '../../src/player/Player'
import type { PlayerInput } from '../../src/player/PlayerInput'
import type { HandState, InventoryManager } from '../../src/rpg/InventoryManager'

it('a click that came and went between two Worker steps swings once, and a held key keeps walking', () => {
  const listeners = new Map<string, (message: CoopMessage) => void>()
  const link = {
    on: (type: string, fn: (message: CoopMessage) => void) => { listeners.set(type, fn); return () => {} },
    send: () => {},
  } as unknown as CoopSession
  const player = { position: new THREE.Vector3(), facingYaw: 0, dead: false, currentMount: null } as unknown as Player
  const host = new SimulatedPlayerHost({
    player: () => player, inventory: () => ({}) as InventoryManager, mountId: () => 0, setView: () => {}, interact: () => {},
  }, link)
  const press = (left: boolean, click: boolean, release: boolean): void => listeners.get('playerControls')!({
    t: 'playerControls',
    c: { actions: { held: ['KeyW'], left, right: false, click, release, bash: false }, yaw: 0, pitch: 0, aim: [0, 0, 1], active: true },
  } as unknown as CoopMessage)
  press(true, true, false)
  press(false, false, true)
  press(false, false, false)

  const first = host.begin(.05, true)
  expect([first.input.consumeLeftClick(), first.input.consumeLeftClickRelease(), first.input.keys.KeyW]).toEqual([true, true, true])
  const second = host.begin(.05, true)
  expect([second.input.consumeLeftClick(), second.input.consumeLeftClickRelease(), second.input.keys.KeyW]).toEqual([false, false, true])
})

it('the page enters with the hands the Worker drew for the mission, not its own sheathed copy', () => {
  const bus = new Map<string, Array<(message: CoopMessage) => void>>()
  const link = {
    on: (type: string, fn: (message: CoopMessage) => void) => { bus.set(type, [...bus.get(type) ?? [], fn]); return () => {} },
    send: (message: CoopMessage) => { for (const fn of bus.get(message.t) ?? []) fn(message) },
  } as unknown as CoopSession
  const sent: CoopMessage[] = []
  bus.set('playerStep', [message => { sent.push(message) }])
  const hands = (out: boolean): HandState => ({ melee: 'sword', ranged: null, shield: 'round-shield', meleeOut: out, rangedOut: false, shieldOut: out })
  const copy = (state: HandState) => {
    const inventory = { handState: state, adoptHandState: (next: HandState) => { inventory.handState = { ...next } } }
    return inventory as unknown as InventoryManager & { handState: HandState }
  }
  const worker = copy(hands(true)), page = copy(hands(false))
  const player = {
    position: new THREE.Vector3(), facingYaw: 0, dead: false, currentMount: null, isMounted: false, isFalling: false, flightAim: { riderYaw: null },
    shield: { captureDurability: () => ({}) },
  } as unknown as Player
  const host = new SimulatedPlayerHost({ player: () => player, inventory: () => worker, mountId: () => 0, setView: () => {}, interact: () => {} }, link)
  const view = new SimulatedPlayerView({ player: () => player, inventory: () => page, mirrorMount: () => null, update: () => {},
    hpBar: {} as never, staminaBar: { setFill: () => {} }, onArrows: () => {} }, link)
  const input = { takeActions: () => ({ held: [], left: false, right: false, click: false, release: false, bash: false }) } as unknown as PlayerInput
  const frame = (): void => view.send(input, { cameraYaw: 0, cameraPitch: 0 }, new THREE.Vector3(), true)

  frame()
  host.begin(.05, true); host.end()
  frame()
  host.begin(.05, true); host.end()
  expect([worker.handState, page.handState]).toEqual([hands(true), hands(true)])
  expect((sent.at(-1) as unknown as { s: { hands?: HandState } }).s.hands).toBeUndefined()
})

it("soldiers' blows on each other reach the page once per Worker step, as presentation only", async () => {
  const sent: CoopMessage[] = []
  const worker = { send: (message: CoopMessage) => sent.push(message) } as unknown as CoopSession
  const sounds: unknown[] = []
  const playSwordHit = (lod?: number, priority?: boolean, at?: { x: number; z: number }) => { sounds.push([lod, priority, at]) }
  const workerSound = { playSwordHit, playProjectileImpact() {}, playLanceImpact() {}, playHorseImpact() {} } as unknown as SoundManager
  const relay = new PlayerFeedbackRelay(worker)
  relay.capture(workerSound, {} as DamageNumbers)
  const soldier = (id: string) => ({ actorId: id, actorType: 'npc' as const, allegiance: Faction.ENEMY, characterFaction: 'viking' as const })
  const blow = (source: CombatEvent['source'], targetId: string, targetType: 'npc' | 'player'): CombatEvent => ({
    type: 'damage_applied', source, target: { targetId, targetType, name: targetId }, method: 'melee', requestedDamage: 20, appliedDamage: 20,
  })
  relay.event(blow(soldier('npc-1'), 'npc-2', 'npc'))
  relay.event(blow(soldier('npc-3'), 'player', 'player'))
  workerSound.playSwordHit(1, false, { x: 4, z: 5 })
  workerSound.playSwordHit(2, false, { x: 90, z: 90 })
  // The player's own wound leaves at once; the rest wait for the step to end, then leave together.
  expect(sent.map(message => (message.f as { kind: string }).kind)).toEqual(['event'])
  await Promise.resolve()
  expect(sent.map(message => (message.f as { kind: string }).kind)).toEqual(['event', 'world'])

  let deliver: (message: CoopMessage) => void = () => {}
  const page = { on: (_type: string, fn: (message: CoopMessage) => void) => { deliver = fn; return () => {} } } as unknown as CoopSession
  const counted: CombatEvent[] = [], shown: CombatEvent[] = []
  sounds.length = 0
  showPlayerFeedback(page, { playSwordHit } as unknown as SoundManager, {} as DamageNumbers, () => ({}) as Player,
    { event: event => counted.push(event), world: event => shown.push(event), target() {}, shieldBash() {} })
  deliver(sent[1])
  // Never on the page's stats stream; heard where it landed at the Worker's LOD, the LOD 2 one dropped.
  expect([counted, shown.map(event => event.source.actorId), sounds]).toEqual([[], ['npc-1'], [[1, false, { x: 4, z: 5 }]]])
})
