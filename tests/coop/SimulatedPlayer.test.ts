import * as THREE from 'three'
import { expect, it } from 'vitest'
import type { CoopMessage, CoopSession } from '../../src/coop/CoopLink'
import { SimulatedPlayerHost } from '../../src/coop/SimulatedPlayer'
import type { Player } from '../../src/player/Player'
import type { InventoryManager } from '../../src/rpg/InventoryManager'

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
