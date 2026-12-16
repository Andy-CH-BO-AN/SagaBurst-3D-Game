import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createCareerProfile, type CareerProfile } from '../../src/career/CareerProfile'
import { createCareerTutorialDuelMission } from '../../src/career/CareerDuelState'
import { acceptCommanderMission, COMMANDER_DECAPITATION_ID } from '../../src/career/CommanderMissionCatalog'
import { CommanderTownMissionController } from '../../src/career/CommanderTownMissionController'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import { townDeploymentReady } from '../../src/town/TownDeploymentReady'
import { NpcSpawnScheduler } from '../../src/world/NpcSpawnScheduler'
import { Faction } from '../../src/world/NPC'
import type { NpcSpawnSpec } from '../../src/battle/BattleSpawner'
import { careerRankFixture } from '../helpers/careerRankFixture'
import { commanderFourGateDefenseSlots } from '../../src/career/CommanderFourGateDefenseRoster'
import { createFourGateDefenseProfile } from '../helpers/commanderFourGateDefenseFixture'
import { fourGateDefenseRuntime } from '../helpers/fourGateDefenseRuntime'
import { ActorDouble, asNpc, asPlayer, PlayerDouble, recordingActorFactory, residentSpec } from '../helpers/careerActorDoubles'

/** The real Commander controller with plain actor bodies, and the real Town readiness rule over it. */
function readiness(initial: CareerProfile) {
  let profile = initial, saving = true
  const scheduler = new NpcSpawnScheduler(), player = new PlayerDouble()
  const commander = new ActorDouble('commander', { faction: Faction.ENEMY, characterFaction: 'viking' })
  const defense = new CommanderTownMissionController(recordingActorFactory(), [{ spec: residentSpec('commander', 'commander'), npc: asNpc(commander) }],
    () => asPlayer(player), () => profile, next => { if (!saving) return false; profile = next; return true },
    new NavigationWorld({ minX: -4, maxX: 4, minZ: -4, maxZ: 4 }), scheduler)
  const town = { mission: { ready: true }, personalSquad: { ready: true } }
  const ready = () => townDeploymentReady({ ...town, defense, activeMission: profile.activeMission })
  let frame = 0
  const materialize = () => { while (scheduler.pending > 0) scheduler.tick(++frame) }
  return { defense, town, ready, materialize, setSaving: (value: boolean) => { saving = value }, profile: () => profile }
}

describe('Town gameplay deployment readiness', () => {
  it('runs Town and Captain tutorial travel when the inactive Commander controller has no deployment', () => {
    const profile = createCareerProfile('roman'), h = readiness(profile)
    expect(h.defense.ready).toBe(false)
    expect(h.ready()).toBe(true)
    profile.activeMission = createCareerTutorialDuelMission(profile, 'roman_sword_cavalry', 'captain', 'ranger')!
    expect(profile.activeMission).toBeDefined()
    expect(h.defense.active).toBeUndefined()
    expect(h.ready()).toBe(true)
  })

  it('holds an active Commander mission until its own roster and personal squad are ready', () => {
    const base = createCareerProfile('roman')
    Object.assign(base, careerRankFixture('roman', 'commander'), { totalMerit: 20_000, availableMerit: 20_000 })
    const accepted = acceptCommanderMission(base, COMMANDER_DECAPITATION_ID, 'deployment')!
    // A reloaded deployment: the saved perimeter position is authoritative, so no Town-wide placement is planned.
    accepted.activeMission!.commanderMission!.playerPosition = { x: 0, z: -300, yaw: 0 }
    const h = readiness(accepted)
    expect(h.defense.active?.id).toBe('deployment')
    expect(h.ready()).toBe(false)
    h.setSaving(false)
    expect(h.defense.startActiveMission()).toBe(false) // The roster commit is still pending.
    expect(h.ready()).toBe(false)
    h.setSaving(true)
    expect(h.defense.startActiveMission()).toBe(true)
    expect(h.ready()).toBe(false) // Official actors are still queued.
    h.materialize()
    expect(h.defense.fieldNpcs).toHaveLength(30)
    h.town.personalSquad.ready = false
    expect(h.ready()).toBe(false)
    h.town.personalSquad.ready = true
    expect(h.ready()).toBe(true)
    h.defense.dispose()
    // The home-Town four-gate defense holds for its personal squad the same way.
    const fourGate = { ...h.profile().activeMission!, kind: 'commander-four-gate-defense' as const }
    const held = (personalReady: boolean) => townDeploymentReady({ mission: { ready: true }, defense: { active: fourGate, ready: true },
      personalSquad: { ready: personalReady }, activeMission: fourGate })
    expect([held(false), held(true)]).toEqual([false, true])
  })

  it('builds four-gate attackers behind loading, out of the scene, and arrival places those same bodies', async () => {
    // Attackers with a saved body are restored, never prebuilt: saving all but a few riders and infantry
    // keeps the case to the bodies it checks (prebuilding one attacker or 900 is the same loop).
    const profile = createFourGateDefenseProfile('DEPLOYING'), mission = profile.activeMission!, slots = commanderFourGateDefenseSlots(mission.id)
    const unsaved = [...slots.filter(slot => slot.role === 'heavy-cavalry').slice(0, 2), ...slots.filter(slot => slot.role !== 'heavy-cavalry').slice(0, 2)]
    const unsavedIds = new Set(unsaved.map(slot => slot.actorId))
    const saved = { status: 'deployed' as const, hp: 100, position: { x: 0, y: 0, z: 0, yaw: 0 } }
    for (const slot of slots) if (!unsavedIds.has(slot.actorId)) mission.fourGateDefense!.actors[slot.actorId] = saved
    const h = fourGateDefenseRuntime(profile, { autoSave: false, prebuildAttackers: true })
    let frame = 0
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queueMicrotask(() => cb(frame += 16)); return frame })
    onTestFinished(() => { vi.unstubAllGlobals() })
    expect(h.controller.startActiveMission()).toBe(true)
    const progress = vi.fn()
    await h.controller.waitForPrebuiltAttackers(progress)
    const owner = h.controller as unknown as { roster: { all: NpcSpawnSpec[] }; materializeEnemy(spec: NpcSpawnSpec, crew: boolean): void }
    const specs = owner.roster.all.filter(spec => unsavedIds.has(spec.actorId!)), built = specs.map(spec => h.factory.actors.get(spec.actorId!)!)
    expect(progress).toHaveBeenLastCalledWith(unsaved.length, unsaved.length)
    expect(slots.filter(slot => !unsavedIds.has(slot.actorId) && h.factory.actors.has(slot.actorId))).toEqual([])
    expect(built.every(actor => actor.group.parent === null && actor.relocations === 0)).toBe(true)
    expect(built.some(actor => actor.mount)).toBe(false)
    const riders = specs.filter(spec => spec.loadout?.mountId)
    expect(riders).toHaveLength(2)
    expect(riders.every(spec => h.factory.mounts.get(spec.actorId!)!.group.parent === null)).toBe(true)

    // Arrival moves each spec to its planned point first; the first rider stays unplaced to check cleanup.
    const leftover = riders[0], arriving = specs.filter(spec => spec !== leftover)
    const arrival = h.scheduler.batch()
    for (const spec of arriving) arrival.enqueue(spec.actorId!, () => { spec.x += 5; owner.materializeEnemy(spec, false) })
    arrival.seal()
    while (h.scheduler.pending > 0) h.scheduler.tick(frame += 16)
    const misplaced = arriving.filter(spec => {
      const actor = h.factory.actors.get(spec.actorId!)!
      return actor !== built[specs.indexOf(spec)] || actor.group.parent !== h.scene || actor.relocations !== 1
        || actor.group.position.x !== spec.x || Boolean(spec.loadout?.mountId) && actor.mount?.group.parent !== h.scene
    })
    expect(misplaced).toEqual([])
    h.controller.dispose()
    expect(h.factory.actors.get(leftover.actorId!)!.disposed).toBe(true)
    expect(h.factory.mounts.get(leftover.actorId!)!.disposed).toBe(true)
  })
})
