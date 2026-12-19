import { commanderFourGateGroundResidents, commanderFourGateNativeSquadIds, FOUR_GATE_RESERVE_SQUAD, prepareFourGateGroundResident } from '../../src/career/CommanderFourGateDefenseRoster'
import { isCommanderFourGateCurtainArcher, isCommanderFourGateNorthReserveArcher, isCommanderFourGateHallTrooper } from '../../src/town/TownNativeGuardIdentity'
import type { ActiveCareerMission } from '../../src/career/CareerMissionState'
import type { CareerProfile } from '../../src/career/CareerProfile'
import { CommanderFourGateDefenseController } from '../../src/career/CommanderFourGateDefenseController'
import { NavigationGrid } from '../../src/navigation/NavigationGrid'
import { TownLayeredNavigation } from '../../src/navigation/TownLayeredNavigation'
import { TOWN_NAVIGATION_BOUNDS } from '../../src/town/TownBounds'
import { getTownRampartLayout } from '../../src/town/TownRamparts'
import { townAuthoredRoster, type TownRole } from '../../src/town/TownRules'
import { NpcSpawnScheduler } from '../../src/world/NpcSpawnScheduler'
import { Faction } from '../../src/world/NPC'
import { ActorDouble, asNpc, asPlayer, doubleScene, MountDouble, PlayerDouble, recordingActorFactory, residentSpec } from './careerActorDoubles'
import { recordingRampFactory, townSiegeWorld } from './townSiegeDoubles'

const SERVICE_ROLES: Record<string, TownRole> = { commander: 'commander', 'hr-officer': 'hr-officer', 'eagle-trainer': 'eagle-trainer' }

export function fourGateNativeSpecs(mission: ActiveCareerMission) {
  const authored = new Map(townAuthoredRoster().map(spec => [spec.id, spec]))
  // Only Town residents are natives: the mission spawns its garrison and plaza riders itself, as in Town.
  const nativeIds = [...commanderFourGateNativeSquadIds(mission.id, mission.friendlyActorIds),
    ...(mission.fourGateDefense?.autonomousActorIds ?? []).filter(id => !isCommanderFourGateCurtainArcher(id) && !isCommanderFourGateNorthReserveArcher(id) && !isCommanderFourGateHallTrooper(id))]
  const ground = commanderFourGateGroundResidents()
  const reserve = mission.officialSquad!.squads!.find(squad => squad.squadId === FOUR_GATE_RESERVE_SQUAD)!.actorIds
  const civilians = new Set(mission.civilianActorIds)
  return nativeIds.map(id => {
    const column = reserve.indexOf(id)
    const spec = authored.get(id) ?? residentSpec(id, SERVICE_ROLES[id] ?? (civilians.has(id) ? 'civilian' : 'melee_infantry'))
    const company = ground.get(id)
    if (company) return prepareFourGateGroundResident(spec, company)
    if (column >= 0) return { ...spec, x: 32 + column * 2.5, y: 2, z: 30, yaw: 0, mounted: true }
    return spec
  })
}

/**
 * The real home-Town four-gate owner over the real rampart layout and an open Town field. Residents
 * and attackers are plain bodies, vehicles run the real crew controller, and attacker spawning
 * uses a private scheduler. Only the case's own calls move the mission forward.
 */
export function fourGateDefenseRuntime(initial: CareerProfile, options: {
  commit?: (next: CareerProfile) => boolean
  autoSave?: boolean
  /** Build attacker bodies while loading, as Town does for a host. */
  prebuildAttackers?: boolean
} = {}) {
  let profile = initial
  const civilians = new Set(initial.activeMission!.civilianActorIds)
  const residents = fourGateNativeSpecs(initial.activeMission!).map(spec => {
    const actor = new ActorDouble(spec.id, { faction: Faction.TOWN, ...(civilians.has(spec.id) ? { townCategory: 'civilian' } : {}) })
    if (spec.mounted) actor.mountVehicle(new MountDouble('horse', spec.x, spec.z))
    return { spec, actor }
  })
  const layout = getTownRampartLayout(), world = townSiegeWorld(layout)
  // An open, fully connected Town field: the real cell grid and layered Town navigation, no obstacle rebuild.
  const navigation = { grid: new NavigationGrid(TOWN_NAVIGATION_BOUNDS), townNav: new TownLayeredNavigation(layout, () => true),
    areConnected: () => true, sync: () => false }
  const scene = doubleScene(), factory = recordingActorFactory(scene), createRamp = recordingRampFactory(), scheduler = new NpcSpawnScheduler(), player = new PlayerDouble()
  const controller = new CommanderFourGateDefenseController(factory, residents.map(r => ({ spec: r.spec, npc: asNpc(r.actor) })),
    () => asPlayer(player), () => profile, next => {
      if (options.commit?.(next) === false) return false
      profile = next
      return true
    }, navigation, { world, createRamp, registerHit: () => {}, unregisterHit: () => {}, prebuildAttackers: options.prebuildAttackers },
    scheduler, options.autoSave)
  return { controller, player, residents: new Map(residents.map(r => [r.spec.id, r.actor])), profile: () => profile, factory, scheduler, scene }
}
