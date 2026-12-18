import * as THREE from 'three'
import { expect, it } from 'vitest'
import type { CoopMessage, CoopSession } from '../../src/coop/CoopLink'
import { SimulatedPlayerHost, SimulatedPlayerView } from '../../src/coop/SimulatedPlayer'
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
