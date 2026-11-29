import { Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { NavigationWorld } from '../../src/navigation/NavigationWorld'
import { TownCavalryPatrolController, type PatrolResident } from '../../src/town/TownCavalryPatrolController'
import { townRoster } from '../../src/town/TownRules'
import type { NPC } from '../../src/world/NPC'
import { MountType, type Mount } from '../../src/world/Mount'
import { MountArmor } from '../../src/combat/MountArmor'
import { Faction } from '../../src/combat/CombatFaction'
import { createCareerProfile } from '../../src/career/CareerProfile'
import { CareerProfileStore } from '../../src/career/CareerProfileStore'
import { MemoryStorage } from '../helpers/memoryStorage'

/** Position/ownership data and recorded commands only: no locomotion or render objects. */
function patrol(count = 2, patrolId: 'A' | 'B' = 'A') {
  const specs = townRoster().filter(spec => spec.patrolId === patrolId)
  const selected = [specs.find(spec => spec.patrolLeader)!, ...specs.filter(spec => !spec.patrolLeader)].slice(0, count)
  const actors = selected.map(spec => {
    const position = new Vector3(spec.x, 0, spec.z)
    const actor = {
      combatantId: spec.id, combatPosition: position, group: { position, rotation: { y: 0 } },
      dead: false, faction: Faction.TOWN, combatOwnership: undefined as NPC['combatOwnership'],
      hp: 100, get hpRatio() { return this.hp / 100 },
      takeDamage(amount: number) { if (this.dead) return false; this.hp = Math.max(0, this.hp - amount); this.dead = this.hp === 0; return true },
      combatAmmo: 20, shield: { shieldImpactRemaining: 100, shieldImpactMax: 100 },
      tacticalOrder: 'attack' as NPC['tacticalOrder'], isMounted: true,
      mount: null as Mount | null, formationCommandId: null as number | null,
      clearEncounter: vi.fn(), setTownPeaceful() {}, setTacticalOrder() {},
      configureBanditEncounter() {}, triggerEncounterAlert() {},
      assignFormationTarget: vi.fn(), updateTownTravel: vi.fn(),
      updateTownPeace() {}, setMissionCombatTarget() {},
      restoreCombatAmmo() {}, releaseOutpostRampartGarrison() {},
      restoreCombatHealth(hp: number) { this.hp = hp; this.dead = hp === 0 },
      dismountFromMount() { this.mount = null },
      mountVehicle(mount: Mount) { this.mount = mount; mount.riderNpc = this as unknown as NPC },
      restoreForTown: vi.fn(function (this: { dead: boolean; hp: number; combatPosition: Vector3 }, p: { x: number; z: number }) {
        this.dead = false; this.hp = 100; this.combatPosition.set(p.x, 0, p.z)
      }),
    }
    const armor = new MountArmor(MountType.HORSE)
    actor.mount = { dead: false, currentHp: 100, maxHp: 100, group: { position, rotation: { y: 0 } }, riderNpc: actor,
      armor,
      get armorImpactMax() { return armor.max },
      get armorImpactRemaining() { return armor.remaining },
      restoreArmor(value?: number) { armor.restore(value) },
      restoreForTown: vi.fn() } as unknown as Mount
    return actor
  })
  // The production interface also has rendering/combat methods this decision never reads.
  const residents: PatrolResident[] = selected.map((spec, i) => ({ spec, npc: actors[i] as unknown as NPC, homeMount: actors[i].mount! }))
  return { actors, residents, controller: new TownCavalryPatrolController(residents) }
}

describe('Town patrol travel and ownership decisions', () => {
  it('advances route waypoints on arrival and elects living mounted deputy on leader death', () => {
    const { actors, residents, controller } = patrol()
    const squad = controller.squads[0]
    squad.state = 'PATROLLING'; squad.waypoint = controller.route.length - 1
    actors[0].combatPosition.copy(controller.route[squad.waypoint])
    controller.beginFrame(new Set())
    controller.updateResident(residents[0], 0, new Vector3(), [], {} as NavigationWorld)
    expect(squad.waypoint).toBe(0)
    expect(actors[0].assignFormationTarget).toHaveBeenCalledWith(-3, controller.route[0], expect.any(Vector3), expect.any(Number))

    // Elect living deputy when active leader dies
    expect(squad.activeLeaderActorId).toBe(actors[0].combatantId)
    actors[0].dead = true; controller.beginFrame(new Set())
    expect(squad.activeLeaderActorId).toBe(actors[1].combatantId)
  })
  it('rejects incomplete takeovers and keeps borrowed roster under mission ownership until explicit return', () => {
    const { actors, controller } = patrol(20), ids = actors.map(actor => actor.combatantId)
    expect(controller.relinquishSquad(ids.slice(0, 19))).toBe(false)
    expect(actors.every(actor => controller.owns(actor as unknown as NPC))).toBe(true)
    for (const actor of actors) expect(actor.clearEncounter).not.toHaveBeenCalled()

    expect(controller.selectAvailableSquad()?.actorIds).toEqual(ids)
    expect(controller.relinquishSquad(ids)).toBe(true)
    expect(controller.selectAvailableSquad()).toBeNull()
    expect(actors.every(actor => !controller.owns(actor as unknown as NPC))).toBe(true)
    for (const actor of actors) expect(actor.clearEncounter).toHaveBeenCalledOnce()
    for (const actor of actors) { actor.dead = true; actor.hp = 0 }
    controller.beginFrame(new Set(), 60)
    expect(controller.squads[0].respawnRemaining).toBeUndefined()
    expect(controller.returnSquad(ids)).toBe(true)
    for (const actor of actors) expect(actor.restoreForTown).toHaveBeenCalledOnce()
  })

  it('resumes patrol travel at its saved authored waypoint after profile reload', () => {
    const source = patrol(1), squad = source.controller.squads[0]
    squad.state = 'PATROLLING'; squad.waypoint = 6
    squad.departureIndex = squad.departure.waypoints.length
    const destination = source.controller.route[6]
    source.actors[0].combatPosition.copy(destination).add(new Vector3(0, 0, -4))
    source.controller.beginFrame(new Set())
    const profile = createCareerProfile('roman')
    profile.townPatrols = { roman: source.controller.checkpoint() }
    const store = new CareerProfileStore(new MemoryStorage())
    expect(store.save(profile)).toBe(true)
    const reload = patrol(1)
    reload.controller.restoreCheckpoint(store.load()!.townPatrols!.roman)
    reload.controller.beginFrame(new Set())
    reload.controller.updateResident(reload.residents[0], 0, new Vector3(), [], {} as NavigationWorld)
    expect(reload.controller.squads[0].state).toBe('PATROLLING')
    expect(reload.controller.squads[0].waypoint).toBe(6)
    expect(reload.controller.squads[0].departureIndex).toBe(squad.departureIndex)
    expect(reload.actors[0].assignFormationTarget).toHaveBeenCalledWith(-3, destination, expect.any(Vector3), expect.any(Number))
  })

})
