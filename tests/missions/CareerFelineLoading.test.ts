import { careerRankFixture } from '../helpers/careerRankFixture'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Vector3 } from 'three'
import { BlackCatVisual, type FelineMountVariant } from '../../src/world/BlackCatVisual'
import { CareerMountController } from '../../src/career/CareerMountController'
import { CareerRaceController } from '../../src/career/CareerRaceController'
import { createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { addCareerItem } from '../../src/career/CareerInventory'
import { applyTownEquipmentRuntime, getTownEquipmentRuntimeStatus, resetTownEquipmentRuntimeState } from '../../src/town/TownEquipmentRuntime'
import type { TownCombatResident } from '../../src/town/TownMissionCombat'
import { mountTypeFromId, type Mount } from '../../src/world/Mount'
import { RACE_STORY_ID, type RaceRider } from '../../src/career/CareerRaceState'
import { gameplayNpcSpawns } from '../../src/world/NpcSpawnScheduler'
import type { HpBar } from '../../src/ui/HpBar'
import { ActorDouble, asNpc, asPlayer, PlayerDouble, recordingActorFactory } from '../helpers/careerActorDoubles'

// The Mount constructor needs rendered assets; this suite owns only the request lifecycle.
vi.mock('../../src/world/Mount', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/world/Mount')>()
  class StubMount {
    armorImpactRemaining = 0; armorImpactMax = 0; restoreArmor(value?: number) { this.armorImpactRemaining = value ?? this.armorImpactMax }
    currentHp = 100; maxHp = 100; onDeathCallbacks: Array<() => void> = []
    group = { position: new Vector3(), rotation: { y: 0 } }; isAirborne = false; dead = false
    constructor(public scene: unknown, public type: string, x = 0, z = 0, y = 0) {
      this.group.position.set(x, y, z)
      if (type === original.MountType.ARMORED_HORSE) { this.maxHp = 600; this.armorImpactMax = 50 }
    }
    setCameraDistance() {}
    update() {}
    dispose() {}
  }
  return { ...original, Mount: StubMount }
})

// The refit lifecycle reads Town actors only for identity, squad and default loadout;
// each resident fixture owns its own spec. townRoster() adds garrison stations and
// civilian home placement over the same authored actors, and its uncached first call
// took over half of the 100ms leaf budget. Roster placement has its own owner suites.
vi.mock('../../src/town/TownRules', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/town/TownRules')>()
  return { ...original, townRoster: original.townAuthoredRoster }
})

const loaded = new Set<FelineMountVariant>()
const gates = new Map<FelineMountVariant, { resolve(): void; reject(error: Error): void }>()
let preloadCalls: FelineMountVariant[] = []

beforeEach(() => {
  loaded.clear(); gates.clear(); preloadCalls = []
  resetTownEquipmentRuntimeState()
  vi.spyOn(BlackCatVisual, 'isPreloaded').mockImplementation((variant = 'black-cat') => loaded.has(variant))
  vi.spyOn(BlackCatVisual, 'preload').mockImplementation((variant = 'black-cat') => {
    preloadCalls.push(variant)
    return new Promise<void>((resolve, reject) => gates.set(variant, { resolve: () => { loaded.add(variant); resolve() }, reject }))
  })
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals() })

// The mocked asset preload is an already-controlled Promise. Production
// continuations only enqueue microtasks (preloadVariants/Promise.all/then),
// so drain those directly instead of scheduling a real zero-delay timer.
// A timer injects runner-load latency into the strict <=100ms leaf budget.
async function flush() {
  for (let turn = 0; turn < 6; turn++) await Promise.resolve()
}

/** Real controller over a saved profile; `prepare` writes the save it starts from. */
function mountOwner(prepare?: (profile: CareerProfile) => void) {
  let current = createCareerProfile('roman')
  for (const id of ['serval', 'orange-cat', 'white-cat', 'armored-horse'] as const) addCareerItem(current, id, 1)
  prepare?.(current)
  const player = { isFalling: false, currentMount: null as Mount | null, mountVehicle: vi.fn(), dismountFromMount: vi.fn(), isMounted: false,
    combatPosition: new Vector3(), position: new Vector3(), facingYaw: 0 }
  player.mountVehicle.mockImplementation((mount: Mount) => { player.currentMount = mount; player.isMounted = true })
  const owner = new CareerMountController({} as never, () => player as never, () => current, next => { current = next; return true }, () => [], () => [])
  return { owner, player, profile: () => current }
}

describe('feline mount activation under asynchronous asset loading', () => {
  it('reports loading as not-yet-activated, coalesces repeated clicks and ignores a superseded load', async () => {
    const { owner, profile } = mountOwner()
    expect(owner.activate('serval')).toBe(false)
    expect(owner.activate('serval')).toBe(false)
    expect(preloadCalls).toEqual(['serval'])
    // A newer choice supersedes the in-flight Serval request.
    expect(owner.activate('orange-cat')).toBe(false)
    gates.get('serval')!.resolve(); await flush()
    expect(owner.activeMountId).toBeNull()
    expect(profile().selectedMountId).toBeUndefined()
    gates.get('orange-cat')!.resolve(); await flush()
    expect(owner.activeMountId).toBe('orange-cat')
    expect(profile().selectedMountId).toBe('orange-cat')
  })

  it('cancellation methods (dismiss, release, dispose) invalidate pending loads', async () => {
    for (const action of ['dismiss', 'release', 'dispose', 'restInTown', 'syncOwnership'] as const) {
      loaded.delete('serval'); gates.delete('serval')
      const { owner } = mountOwner()
      expect(owner.activate('serval')).toBe(false)
      owner[action]('serval' as never)
      gates.get('serval')!.resolve(); await flush()
      expect(owner.activeMountId).toBeNull()
    }
  })
})

describe('Race opponent feline load failure recovery', () => {
  /** A saved, already running race whose opponent rides a caracal; the real controller restores it. */
  function raceOwner(story = false) {
    const point = { x: -3, y: 0, z: 100, yaw: 0 }
    const rider = (actorId: string): RaceRider => ({ actorId, mountId: 'caracal', position: { ...point }, mountPosition: { ...point },
      hp: 100, mountHp: 100, stamina: 100, mounted: true, dead: false, checkpoint: 1 })
    let profile = createCareerProfile('roman')
    profile.activeRace = { version: 1, deployed: true, id: 'race-session', raceId: 'race-6', scheduleVersion: 3, phase: 'racing',
      countdownSeconds: 0, elapsedSeconds: 30, gameSeconds: 40, phaseSeconds: 30, waypoint: 1, ...(story ? { story: RACE_STORY_ID } : {}),
      player: { ...rider('player'), mountId: 'horse' }, opponent: rider('commander'),
      opponentHome: { position: { ...point }, hp: 100, mounted: false } }
    const factory = recordingActorFactory()
    const owner = new CareerRaceController(factory, { sync: () => false, areConnected: () => true }, [],
      [{ spec: { id: 'commander', x: -3, z: 100 }, npc: asNpc(new ActorDouble('commander', { x: -3, z: 100 })) }],
      () => asPlayer(new PlayerDouble()), {} as unknown as HpBar, { activeMountId: null, activeMount: null, restoreRaceMount: () => true },
      () => profile, next => { profile = next; return true })
    onTestFinished(() => owner.dispose())
    return { owner, factory }
  }
  let frame = performance.now() + 1e9

  it('retries deployment after delay when load fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(0)
    const { owner, factory } = raceOwner()
    owner.restore()
    gates.get('caracal')!.reject(new Error('transient')); await flush()
    expect(owner.deploymentRetryPending).toBe(true)
    expect(owner.error).toContain('重試')
    expect(owner.session!.opponent.mountId).toBe('caracal')

    owner.prepare(); expect(preloadCalls).toEqual(['caracal'])
    vi.setSystemTime(3001); owner.prepare()
    expect(preloadCalls).toEqual(['caracal', 'caracal'])
    gates.get('caracal')!.resolve(); await flush()
    expect(owner.deploymentRetryPending).toBe(false)
    gameplayNpcSpawns.tick(++frame)
    expect(owner.ready).toBe(true)
    expect([...factory.mounts.values()].map(mount => mount.type)).toEqual([mountTypeFromId('caracal')])
  })
})

describe('Town feline equipment asynchronous refit', () => {
  function townResidentFixture(actorId = 'cavalry-training:melee_cavalry:0') {
    const mount = {
      group: { position: new Vector3(10, 0, 10), rotation: { y: 0 } },
      isAirborne: false,
      dead: false,
      riderPlayer: null,
      riderNpc: null as unknown,
      dispose: vi.fn(),
    }
    const npc = {
      dead: false,
      inCombat: false,
      mount: mount as unknown as Mount,
      combatPosition: { x: 10, z: 10 },
      group: { position: new Vector3(10, 0, 10), rotation: { y: 0 } },
      canApplyCareerEquipment: vi.fn(() => true),
      applyCareerEquipment: vi.fn(() => true),
      dismountFromMount: vi.fn(function (this: { mount: unknown }) { this.mount = null }),
      mountVehicle: vi.fn(function (this: { mount: unknown }, m: unknown) { this.mount = m }),
      setTownPeaceful: vi.fn(),
    }
    mount.riderNpc = npc
    const resident: TownCombatResident = {
      spec: { id: actorId, role: 'cavalry', x: 10, z: 10 } as any,
      npc: npc as any,
      homeMount: mount as unknown as Mount,
      cycle: 0,
      walkTime: 0,
    }
    const mounts: Mount[] = [mount as unknown as Mount]
    const scene = { disposed: false }
    return { resident, npc, mount, mounts, scene }
  }

  function profilesFixture(actorId = 'cavalry-training:melee_cavalry:0') {
    const previous = createCareerProfile('roman')
    Object.assign(previous, careerRankFixture(previous.faction, 'commander'));
    addCareerItem(previous, 'horse', 2)
    addCareerItem(previous, 'paladin_sword_t4', 1)
    previous.townEquipment = {
      roman: {
        version: 2,
        nativeReserve: [],
        actors: {
          [actorId]: { melee: { itemId: 'paladin_sword_t4', source: 'inventory' }, ranged: null, shield: null, mount: { itemId: 'horse', source: 'inventory' } },
        },
      },
    }

    const current = createCareerProfile('roman')
    Object.assign(current, careerRankFixture(current.faction, 'commander'));
    addCareerItem(current, 'horse', 1)
    addCareerItem(current, 'serval', 1)
    addCareerItem(current, 'paladin_sword_t4', 1)
    current.townEquipment = {
      roman: {
        version: 2,
        nativeReserve: [],
        actors: {
          [actorId]: { melee: { itemId: 'paladin_sword_t4', source: 'inventory' }, ranged: null, shield: null, mount: { itemId: 'serval', source: 'inventory' } },
        },
      },
    }
    return { previous, current }
  }

  it('delays physical application until feline preload completes, then re-applies without requiring town reload', async () => {
    const actorId = 'cavalry-training:melee_cavalry:0'
    const { resident, mount, mounts, scene, npc } = townResidentFixture(actorId)
    const { previous, current } = profilesFixture(actorId)

    const pending = applyTownEquipmentRuntime(scene as any, [resident], mounts, previous, current, [actorId])
    expect(pending).toBe(1)
    expect(preloadCalls).toEqual(['serval'])
    expect(resident.homeMount).toBe(mount)
    expect(npc.dismountFromMount).not.toHaveBeenCalled()

    gates.get('serval')!.resolve(); await flush()
    expect(npc.dismountFromMount).toHaveBeenCalled()
    expect(mount.dispose).toHaveBeenCalled()
    expect(resident.homeMount).not.toBe(mount)
    expect(resident.npc.mount).toBe(resident.homeMount)
    expect(getTownEquipmentRuntimeStatus()).toBe('配置已套用。')
  })

  it('preserves existing physical equipment intact and surfaces retryable status when feline preload fails', async () => {
    const actorId = 'cavalry-training:melee_cavalry:0'
    const { resident, mount, mounts, scene, npc } = townResidentFixture(actorId)
    const { previous, current } = profilesFixture(actorId)

    const onStatusChange = vi.fn()
    const pending = applyTownEquipmentRuntime(scene as any, [resident], mounts, previous, current, [actorId], {
      onStatusChange,
      isDisposed: () => scene.disposed,
    })
    expect(pending).toBe(1)

    gates.get('serval')!.reject(new Error('Network error')); await flush()
    expect(resident.homeMount).toBe(mount)
    expect(npc.dismountFromMount).not.toHaveBeenCalled()
    expect(mount.dispose).not.toHaveBeenCalled()
    expect(getTownEquipmentRuntimeStatus()).toBe('配置保存成功，坐騎資源載入失敗，可重試套用')
    expect(onStatusChange).toHaveBeenCalledWith('配置保存成功，坐騎資源載入失敗，可重試套用')
  })

  it('drops delayed refit when the town scene is disposed before preload finishes', async () => {
    const actorId = 'cavalry-training:melee_cavalry:0'
    const { resident, mount, mounts, scene, npc } = townResidentFixture(actorId)
    const { previous, current } = profilesFixture(actorId)

    const pending = applyTownEquipmentRuntime(scene as any, [resident], mounts, previous, current, [actorId], {
      isDisposed: () => scene.disposed,
    })
    expect(pending).toBe(1)

    scene.disposed = true
    gates.get('serval')!.resolve(); await flush()
    expect(resident.homeMount).toBe(mount)
    expect(npc.dismountFromMount).not.toHaveBeenCalled()
    expect(mount.dispose).not.toHaveBeenCalled()
  })

  it('does not leak a resident physical mount baseline into a new Town scene with the same actor ID', () => {
    const actorId = 'cavalry-training:melee_cavalry:0'
    loaded.add('serval')
    const { previous, current } = profilesFixture(actorId)
    const first = townResidentFixture(actorId)
    expect(applyTownEquipmentRuntime(first.scene as any, [first.resident], first.mounts, previous, current, [actorId])).toBe(0)
    expect(first.resident.homeMount).not.toBe(first.mount)

    // New scene reuses the actor ID, but this resident is still physically on Horse.
    const second = townResidentFixture(actorId)
    const changedWeapon = structuredClone(previous)
    addCareerItem(changedWeapon, 'sword_t5', 1)
    changedWeapon.townEquipment!.roman!.actors[actorId]!.melee = { itemId: 'sword_t5', source: 'inventory' }
    expect(applyTownEquipmentRuntime(second.scene as any, [second.resident], second.mounts, previous, changedWeapon, [actorId])).toBe(0)
    expect(second.resident.homeMount).toBe(second.mount)
    expect(second.npc.dismountFromMount).not.toHaveBeenCalled()
    expect(second.mount.dispose).not.toHaveBeenCalled()
  })
})
