import { afterEach, describe, expect, it, vi } from 'vitest'
import * as MountModule from '../../src/world/Mount'
import { HorseAssetRegistry } from '../../src/world/HorseAssetRegistry'
import { CareerMountController } from '../../src/career/CareerMountController'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { addCareerItem } from '../../src/career/CareerInventory'
import type { RaceRider } from '../../src/career/CareerRaceState'
import { PLAYER_FOOT_OFFSET } from '../../src/player/PlayerFootBody'
import { Box3, Vector3 } from 'three'
import { getTerrainHeight, getWalkRampHeight, type ObstacleData, type WalkRampSurface } from '../../src/world/Terrain'

// The render constructor is the external boundary: capture arguments only, with data
// needed for HP/heading restoration. No scene, actor, model or visual is constructed.
function captureMountConstruction() {
  return vi.spyOn(MountModule, 'Mount').mockImplementation(function () {
    return { maxHp: 100, currentHp: 100, group: { rotation: { y: 0 } }, onDeathCallbacks: [], restoreArmor: vi.fn(), dispose() {} } as unknown as MountModule.Mount
  })
}
afterEach(() => vi.restoreAllMocks())

describe('Career horse spawn appearance forwarding', () => {
  it('restores race horse and armored-horse with saved appearance, HP, zero armor and heading exactly once', () => {
    for (const id of ['horse', 'armored-horse'] as const) {
      const create = captureMountConstruction()
      const profile = createCareerProfile('roman'); addCareerItem(profile, id, 1); profile.horseAppearanceVariant = 2
      vi.spyOn(HorseAssetRegistry, 'armoredReady', 'get').mockReturnValue(true)
      // Real controller; race restore reads only the profile and forwards its scene to the Mount boundary.
      const scene = {} as never
      const owner = new CareerMountController(scene, () => { throw new Error('race restore reads no Player') }, () => profile, () => true, () => [], () => [])
      const saved: RaceRider = { actorId: 'player', mountId: id, hp: 80, stamina: 50, mountHp: 37, mountArmorImpact: 0,
        mounted: true, dead: false, checkpoint: 1, position: { x: 1, y: 0, z: 2, yaw: .5 },
        mountPosition: { x: 3, y: 4, z: 5, yaw: 1.2 } }
      expect(owner.restoreRaceMount(saved)).toBe(true)
      expect(create).toHaveBeenCalledExactlyOnceWith(scene, id === 'horse' ? MountModule.MountType.HORSE : MountModule.MountType.ARMORED_HORSE, 3, 5, 4, 2)
      expect(owner.activeMount?.currentHp).toBe(37)
      expect(owner.activeMount?.group.rotation.y).toBe(1.2)
      expect(owner.activeMount?.restoreArmor).toHaveBeenCalledExactlyOnceWith(0)
      expect(owner.restoreRaceMount(saved)).toBe(false)
      expect(create).toHaveBeenCalledTimes(1)
      create.mockRestore()
    }
  })
})

describe('Career horse summon placement on raised and indoor floors', () => {
  // Real activate() caller; only the Player and Mount render constructor are numeric doubles.
  // `feet` is where the rider stands; an on-foot Player reports its position PLAYER_FOOT_OFFSET higher.
  function summonAt(feet: Vector3, obstacles: ObstacleData[], companions: Vector3[] = []) {
    const rider = feet.clone().setY(feet.y + PLAYER_FOOT_OFFSET)
    const create = captureMountConstruction()
    const profile = createCareerProfile('roman'); addCareerItem(profile, 'horse', 1)
    const player = { isFalling: false, isMounted: false, currentMount: null as unknown, facingYaw: 0, get combatPosition() { return rider.clone() },
      mountVehicle(mount: unknown) { player.currentMount = mount; player.isMounted = true } }
    const owner = new CareerMountController({} as never, () => player as never, () => profile, () => true, () => obstacles, () => companions)
    return { ok: owner.activate('horse'), create, player, status: owner.statusText }
  }

  it('summons beneath a rider crowded by companions on an elevated deck under a roof, never dropping to the ground', () => {
    const x = 40, z = -30, deckY = getTerrainHeight(x, z) + 6
    const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): ObstacleData =>
      ({ box: new Box3(new Vector3(x0, y0, z0), new Vector3(x1, y1, z1)), isBarricade: false })
    const obstacles = [
      box(x - 1.8, deckY - 6, z - 20, x + 1.8, deckY, z + 20), // rampart deck / tower platform
      box(x - 2.4, deckY, z - 20, x - 1.8, deckY + 1.2, z + 20), box(x + 1.8, deckY, z - 20, x + 2.4, deckY + 1.2, z + 20), // parapets
      { ...box(x - 3, deckY + 4.3, z - 20, x + 3, deckY + 7, z + 20), navigationPassable: true }, // roof overhead
    ]
    // Squad members fill every same-level spot along the narrow deck, so only the rider's own spot remains.
    const companions = [-5.3, -3.3, -1.3, 1.3, 3.3, 5.3].map(dz => new Vector3(x, deckY, z + dz))
    const result = summonAt(new Vector3(x, deckY, z), obstacles, companions)
    expect(result.ok, result.status).toBe(true)
    expect(result.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), MountModule.MountType.HORSE, x, z, deckY, 0)
    expect(result.player.isMounted).toBe(true)
  })

  it('summons on a mounted ramp at the rider height instead of rejecting the ramp volume', () => {
    const x = -25, z = 35, startY = getTerrainHeight(x, z) + 3
    const ramp: WalkRampSurface = { startX: x, startZ: z - 8, startY, topY: startY + 4, dirX: 0, dirZ: 1, length: 16, landing: 0, halfWidth: 1.6, mounted: true }
    const riderY = getWalkRampHeight(ramp, x, z)!
    const obstacles: ObstacleData[] = [{ box: new Box3(new Vector3(x - 1.6, startY - 3, z - 8), new Vector3(x + 1.6, startY + 4, z + 8)),
      isBarricade: false, walkSurface: ramp }]
    const result = summonAt(new Vector3(x, riderY, z), obstacles)
    expect(result.ok, result.status).toBe(true)
    expect(result.create).toHaveBeenCalledExactlyOnceWith(expect.anything(), MountModule.MountType.HORSE, x, z, riderY, 0)
  })
})
