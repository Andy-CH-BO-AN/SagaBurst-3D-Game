import { Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { personalSquadFixture } from '../helpers/personalSquadFixture'
import { standbyHarness } from '../helpers/personalSquadRuntimeHarness'
import { createActiveCareerMission } from '../../src/career/CareerMissionState'
import { returnPersonalMissionToHR } from '../../src/career/CareerPersonalSquadMission'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { recruitPersonalSquadMember } from '../../src/career/CareerPersonalSquad'
import { PersonalSquadRuntime } from '../../src/career/PersonalSquadRuntime'
import { emptyPersonalContribution } from '../../src/combat/CommandMerit'

import * as HighTierEquipment from '../../src/world/HighTierEquipment'
import { HumanoidAssetRegistry } from '../../src/world/HumanoidAssetRegistry'
import { NpcSpawnScheduler } from '../../src/world/NpcSpawnScheduler'
import * as PaladinEquipment from '../../src/world/PaladinEquipment'

it('keeps a newly recruited hero pending until assets load and propagates asset failure without materialization', async () => {
    let rejectAsset!: (error: Error) => void
    const assetLoad = new Promise<void>((_, reject) => { rejectAsset = reject })
    const spies = [vi.spyOn(HumanoidAssetRegistry, 'preload').mockResolvedValue(),
      vi.spyOn(HumanoidAssetRegistry, 'preloadAsset').mockReturnValue(assetLoad),
      vi.spyOn(HighTierEquipment, 'preloadHighTierEquipment').mockResolvedValue(),
      vi.spyOn(PaladinEquipment, 'preloadPaladinEquipment').mockResolvedValue()]
    const profile = createCareerProfile('roman')
    profile.personalSquad = personalSquadFixture(profile, [{ id: 'personal:new-hero', type: 'commander', characterTier: 5, heroArchetype: 'commander',
      equipment: { melee: 'gladius_standard', ranged: null, shield: 'scutum_t2', mount: 'horse' } }])
    const scheduler = new NpcSpawnScheduler()
    const player = { dead: false, combatPosition: new Vector3(), group: { rotation: { y: 0 } } }
    // The built-in factory preloads assets before scheduling; a rejected load never reaches the scene.
    const runtime = new PersonalSquadRuntime({} as never, [{ x: 0, z: 0, yaw: 0 }], () => profile, () => player as never, undefined, { scheduler })
    try {
      expect(runtime.follow()).toBe(true)
      expect(runtime.hudPendingIds).toEqual(['personal:new-hero'])
      expect(scheduler.pending).toBe(0)
      const error = new Error('Commander asset unavailable')
      rejectAsset(error)
      await Promise.allSettled([assetLoad])
      await Promise.resolve()
      await expect(runtime.waitForSpawns()).rejects.toBe(error)
      // A formal deployment failure stays a deployment error; it is not an HR standby failure.
      expect([runtime.error, runtime.standbyError]).toEqual([error, undefined])
      expect(runtime.ready).toBe(false)
      expect(runtime.actors).toHaveLength(0)
      expect(scheduler.pending).toBe(0)
    } finally {
      runtime.cancelPendingSpawns()
      for (const spy of spies) spy.mockRestore()
    }
  })

it('restores a formal HR return without actors and queues the full equipped reserve only once on Follow', () => {
    const saved = returnPersonalMissionToHR({ squadId: 'personal', sceneKey: 'battle', state: 'ACTIVE',
      memberIds: ['personal:foot', 'personal:cat', 'personal:eagle'], contribution: emptyPersonalContribution(),
      members: { 'personal:foot': { status: 'dead', hp: 0 }, 'personal:cat': { status: 'deployed', hp: 7, ammo: 0 },
        'personal:eagle': { status: 'deployed', hp: 9, eaglePadId: 'private-eagle-pad:1' } } })!
    const h = standbyHarness([{ id: 'personal:foot' }, { id: 'personal:cat', mount: 'black-cat' }, { id: 'personal:eagle', mount: 'xongkoro' }], { saved })
    const equipment = structuredClone(h.profile.personalSquad)
    try {
      h.runtime.restoreMission(saved)
      expect(h.runtime.checkpoint()).toMatchObject({ state: 'RESERVE', members: {
        'personal:foot': { status: 'reserve' }, 'personal:cat': { status: 'reserve' },
        'personal:eagle': { status: 'reserve', eaglePadId: 'private-eagle-pad:1' },
      } })
      expect(h.scheduler.pending).toBe(0)
      expect(h.runtime.actors).toHaveLength(0)
      expect(h.runtime.mounts).toHaveLength(0)
      expect(h.runtime.follow()).toBe(true)
      expect(h.runtime.follow()).toBe(true)
      expect(h.runtime.hudPendingIds).toEqual(['personal:foot', 'personal:cat', 'personal:eagle'])
      expect(h.scheduler.pending).toBe(3)
      expect(h.runtime.checkpoint()?.state).toBe('DEPLOYING')
      expect(h.profile.personalSquad).toEqual(equipment)
    } finally { h.runtime.cancelPendingSpawns() }
  })

/* ───────── HR standby: hire → standby → Follow → Dismiss → standby ───────── */

it('spawns every living personal member at an HR muster slot when the four-gate defense is active', () => {
  const h = standbyHarness([{ id: 'personal:a' }, { id: 'personal:b' }])
  h.profile.activeMission = { kind: 'commander-four-gate-defense' } as typeof h.profile.activeMission
  h.runtime.materializeStandby(); h.flush()
  expect(h.actors.map(actor => actor.combatantId).sort()).toEqual(['personal:a', 'personal:b'])
  for (const actor of h.actors) {
    expect(actor.assignFollowTarget).not.toHaveBeenCalled()
    expect(h.spawned.some(spawn => spawn.id === actor.combatantId && spawn.slot.x === actor.formationTarget?.x && spawn.slot.z === actor.formationTarget?.z)).toBe(true)
  }
  const other = standbyHarness([{ id: 'personal:c' }])
  other.profile.activeMission = createActiveCareerMission('recruit-bandits-01', 0, 0, 0, 'other-mission')
  other.runtime.materializeStandby()
  expect(other.scheduler.pending).toBe(0)
  expect(other.actors).toHaveLength(0)
})

it('lets materialized four-gate personal soldiers take field orders, including follow', () => {
  const h = standbyHarness([{ id: 'personal:a' }])
  h.profile.activeMission = { kind: 'commander-four-gate-defense' } as typeof h.profile.activeMission
  h.runtime.materializeStandby(); h.flush()
  const actor = h.actors[0]
  expect(h.runtime.acceptsCommand(actor as never)).toBe(true)
  expect(h.runtime.dismiss()).toBe(true)
  expect(h.runtime.state).toBe('RESERVE')
  expect(h.runtime.follow()).toBe(true)
  expect(actor.assignFollowTarget).toHaveBeenCalled()
  expect(h.runtime.state).not.toBe('RESERVE')
  expect(h.runtime.dismiss()).toBe(true)
  expect(h.runtime.state).toBe('RETURNING')
  const charged = standbyHarness([{ id: 'personal:b' }])
  charged.profile.activeMission = h.profile.activeMission
  charged.runtime.materializeStandby(); charged.flush()
  charged.runtime.resumeCommand('charge')
  expect(charged.runtime.state).toBe('ACTIVE')
  expect(charged.actors[0].tacticalOrder).toBe('charge')
})

it('materializes only saved hires at distinct HR muster slots as standby, parks eagles on their pads and never duplicates', () => {
  const h = standbyHarness(Array.from({ length: 29 }, (_, i) => ({ id: `personal:m${i}`, ...(i === 3 ? { mount: 'xongkoro' as const } : {}) })))
  // A rejected save leaves the profile, so nothing materializes for that attempt.
  const before = h.profile
  expect(recruitPersonalSquadMember(before, 'soldier', () => false, () => 'personal:late')).toMatchObject({ recruited: false, reason: 'save-failed' })
  h.runtime.materializeStandby(); h.runtime.materializeStandby()
  expect(h.scheduler.pending).toBe(29)
  // The 30th hire is saved, so the next standby pass queues exactly that member.
  const saved = recruitPersonalSquadMember(before, 'soldier', () => true, () => 'personal:late')
  expect(saved.recruited).toBe(true)
  h.profile = saved.profile
  h.runtime.materializeStandby()
  expect(h.scheduler.pending).toBe(30)
  h.flush()
  h.runtime.materializeStandby(); h.runtime.updateLifecycle()
  expect(h.scheduler.pending).toBe(0)
  expect(h.actors).toHaveLength(30)
  expect(new Set(h.spawned.map(s => `${s.slot.x},${s.slot.z}`)).size).toBe(30)
  expect(h.runtime.state).toBe('RESERVE')
  // Standby holds its own slot on the floor; nobody received a Follow order.
  for (const actor of h.actors) {
    expect(actor.assignFollowTarget).not.toHaveBeenCalled()
    const target = actor.formationTarget!
    expect(h.spawned.some(s => s.id === actor.combatantId && s.slot.x === target.x && s.slot.z === target.z)).toBe(true)
    expect(target.y).toBe(2.1)
  }
  // The eagle rider stands at HR; its eagle is parked on the reserved pad instead of being boarded.
  expect(h.spawned.find(s => s.id === 'personal:m3')).toMatchObject({ pad: { x: h.pad.x, z: h.pad.z } })
  expect(h.runtime.checkpoint()).toMatchObject({ state: 'RESERVE', members: { 'personal:m3': { status: 'deployed', eaglePadId: h.pad.id } } })
  expect(recruitPersonalSquadMember(h.profile, 'soldier', () => true, () => 'personal:over').reason).toBe('squad-full')
})

it('keeps the same wounded actors through Follow, Dismiss and HR arrival without reviving casualties or spawning again', () => {
  const h = standbyHarness([{ id: 'personal:a' }, { id: 'personal:b' }, { id: 'personal:c' }])
  h.runtime.materializeStandby(); h.flush()
  const [a, b, c] = h.actors
  expect(h.runtime.follow()).toBe(true)
  expect(h.scheduler.pending).toBe(0)
  expect(h.runtime.state).toBe('DEPLOYING')
  expect(a.assignFollowTarget).toHaveBeenCalledOnce()
  a.hp = 40; b.dead = true; b.hp = 0
  h.runtime.updateLifecycle()
  expect(h.runtime.dismiss()).toBe(true)
  expect(h.runtime.state).toBe('RETURNING')
  // A ground member walks back to its own HR slot at the HR floor height, not the terrain below it.
  const home = h.spawned.find(spawn => spawn.id === 'personal:a')!.slot
  expect([a.tacticalOrder, a.missionMovement, a.formationTarget?.toArray()]).toEqual(['formation', true, [home.x, 2.1, home.z]])
  h.runtime.updateLifecycle()
  expect(h.runtime.state).toBe('RETURNING')
  a.arrived = c.arrived = true
  h.runtime.updateLifecycle()
  expect(h.runtime.state).toBe('RESERVE')
  expect(h.actors.map(actor => actor.disposed)).toEqual([false, false, false])
  expect(a.hp).toBe(40)
  // The casualty stays dead in HR until a refit; standby never respawns it.
  h.runtime.updateLifecycle(); h.runtime.materializeStandby()
  expect(h.scheduler.pending).toBe(0)
  expect(h.runtime.checkpoint()?.members).toMatchObject({ 'personal:a': { status: 'deployed', hp: 40 }, 'personal:b': { status: 'dead', hp: 0 } })
  expect(h.runtime.follow()).toBe(true)
  expect(h.scheduler.pending).toBe(0)
  expect(h.actors).toHaveLength(3)
  expect(a.assignFollowTarget).toHaveBeenCalledTimes(2)
})

it('pauses only a failed HR standby ID: the Town stays usable, a later hire still stands at HR, and retry adds the same ID once', () => {
  const h = standbyHarness([{ id: 'personal:ok' }, { id: 'personal:a' }], { failOnce: ['personal:a'] })
  h.runtime.materializeStandby(); h.flush()
  expect(h.actors.map(actor => actor.combatantId)).toEqual(['personal:ok'])
  // A standby failure is not a deployment failure: no lock, Follow/refit readiness intact.
  expect(h.runtime.standbyError).toBeInstanceOf(Error)
  expect(h.runtime.error).toBeUndefined()
  expect(h.runtime.ready).toBe(true)
  expect(h.runtime.hudPendingIds).toEqual([])
  // No automatic retry loop for A.
  h.runtime.updateLifecycle(); h.runtime.materializeStandby()
  expect(h.scheduler.pending).toBe(0)
  // Without retrying A, a later hire B still materializes at HR.
  expect(recruitPersonalSquadMember(h.profile, 'soldier', next => { h.profile = next; return true }, () => 'personal:b').recruited).toBe(true)
  const merit = h.profile.availableMerit, roster = structuredClone(h.profile.personalSquad)
  h.runtime.materializeStandby(); h.flush()
  expect(h.actors.map(actor => actor.combatantId)).toEqual(['personal:ok', 'personal:b'])
  // Retry queues A's saved identity; a cancelled batch frees it for the next retry.
  h.runtime.retryStandby()
  expect(h.scheduler.pending).toBe(1)
  h.runtime.cancelPendingSpawns()
  h.runtime.retryStandby(); h.flush()
  expect(h.actors.map(actor => actor.combatantId)).toEqual(['personal:ok', 'personal:b', 'personal:a'])
  expect(h.runtime.standbyError).toBeUndefined()
  h.runtime.retryStandby(); h.runtime.updateLifecycle()
  expect(h.scheduler.pending).toBe(0)
  expect(new Set(h.spawned.map(spawn => `${spawn.slot.x},${spawn.slot.z}`)).size).toBe(3)
  expect(h.profile.availableMerit).toBe(merit)
  expect(h.profile.personalSquad).toEqual(roster)
})
